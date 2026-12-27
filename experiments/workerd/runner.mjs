// Internal launcher only: run.mjs creates a fresh private scratch and sanitized environment.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  copyFileSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compare, readDatabase } from './compare.mjs';
import { readControlPort } from './control-port.mjs';

const [scratch, provided, python] = process.argv.slice(2);
const repo = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
assert.equal(process.env.HOME, join(scratch, 'home'), 'use run.mjs');
assert.equal(process.env.TMPDIR, join(scratch, 'tmp'));
// macOS may inject this harmless platform locale variable when launching a process.
if (process.platform === 'darwin') delete process.env.__CF_USER_TEXT_ENCODING;
assert.deepEqual(
  Object.keys(process.env).sort(),
  ['HOME', 'LANG', 'PATH', 'TMPDIR', 'TZ', 'XDG_CACHE_HOME'].sort(),
  'credential/config environment must be absent',
);
const lock = JSON.parse(readFileSync(new URL('runtime-lock.json', import.meta.url), 'utf8'));
const profile = lock.profiles[`${process.platform}-${process.arch}`];
assert(profile, 'host profile not yet verified; no fallback or automatic download');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const hashFile = (p) => sha(readFileSync(p));
function verifyBinary(path) {
  assert.equal(statSync(path).size, profile.binaryBytes, 'unexpected native binary size');
  assert.equal(hashFile(path), profile.binarySha256, 'unapproved workerd binary');
}
verifyBinary(provided);
const bin = join(scratch, 'workerd');
copyFileSync(provided, bin);
chmodSync(bin, 0o500);
verifyBinary(bin);
const git = (...args) => execFileSync('/usr/bin/git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
const head = git('rev-parse', 'HEAD'),
  trackedDirty = git('diff', '--binary', 'HEAD'),
  untracked = git('ls-files', '--others', '--exclude-standard');
const resolveFrom = (p, name) => createRequire(realpathSync(join(repo, p))).resolve(name);
const mfPath = resolveFrom('apps/web/node_modules/@cloudflare/vite-plugin/package.json', 'miniflare');
const mfReq = createRequire(mfPath),
  native = mfReq('workerd');
assert.equal(native.version, lock.workerdVersion);
verifyBinary(native.default);
const mfPkg = JSON.parse(readFileSync(mfReq.resolve('miniflare/package.json'), 'utf8'));
assert.equal(mfPkg.version, lock.miniflareVersion);
const rollPath = resolveFrom('apps/web/node_modules/vite/package.json', 'rolldown');
const rollReq = createRequire(rollPath);
assert.equal(
  JSON.parse(readFileSync(rollReq.resolve('rolldown/package.json'), 'utf8')).version,
  lock.rolldownVersion,
);
const { rolldown } = await import(pathToFileURL(rollPath).href);
const { Miniflare } = await import(pathToFileURL(mfPath).href);
const { generateKeyPair, exportJWK, SignJWT } = await import(
  pathToFileURL(resolveFrom('apps/worker/package.json', 'jose')).href
);
const pythonVersion = execFileSync(python, ['--version'], { encoding: 'utf8' }).trim();
const migrations = JSON.parse(
  execFileSync(
    python,
    [join(repo, 'experiments/workerd/migrations.py'), join(repo, 'apps/worker/migrations')],
    { maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' },
  ),
);
const write = (name, value) =>
  writeFileSync(join(scratch, name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
const manifest = {
  schema: 1,
  head,
  trackedDirty: trackedDirty.length > 0,
  trackedDiffSha: sha(trackedDirty),
  untrackedCount: untracked ? untracked.split('\n').length : 0,
  lockSha: hashFile(join(repo, 'experiments/workerd/runtime-lock.json')),
  node: process.version,
  python: pythonVersion,
  host: `${process.platform}-${process.arch}`,
  workerd: execFileSync(bin, ['--version'], { encoding: 'utf8' }).trim(),
  workerdSha: profile.binarySha256,
  miniflare: mfPkg.version,
  rolldown: lock.rolldownVersion,
  migrations: migrations.map((m) => ({ file: m.file, sha256: m.sha256, count: m.statements.length })),
};
write('manifest.json', manifest);
const normal = join(scratch, 'worker.mjs'),
  mutant = join(scratch, 'worker-mutant.mjs');
async function compile(file, broken) {
  const anchor = `WHERE \${input.guard.sql} AND NOT EXISTS`;
  let changed = 0;
  const bundle = await rolldown({
    input: join(repo, 'apps/worker/test/workerd-fixture.ts'),
    platform: 'browser',
    plugins: broken
      ? [
          {
            name: 'isolated-stale-write-mutant',
            transform(code, id) {
              if (id.endsWith('/apps/worker/src/routes/tailor.ts')) {
                assert.equal(code.split(anchor).length, 2, 'guard anchor drift');
                changed++;
                return code.replace(anchor, `WHERE (\${input.guard.sql} OR 1=1) AND NOT EXISTS`);
              }
            },
          },
        ]
      : [],
  });
  try {
    await bundle.write({ file, format: 'esm' });
  } finally {
    await bundle.close();
  }
  if (broken) assert.equal(changed, 1, 'mutant must alter exactly one guarded INSERT');
}
await compile(normal, false);
await compile(mutant, true);
assert.notEqual(hashFile(normal), hashFile(mutant));
manifest.workerSha = hashFile(normal);
manifest.mutantSha = hashFile(mutant);
write('manifest.json', manifest);
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'fixture-ephemeral', alg: 'RS256', use: 'sig' };
const token = await new SignJWT({ email: 'you@example.com' })
  .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
  .setIssuer('https://example-team.cloudflareaccess.com')
  .setAudience('test-aud-tag')
  .setIssuedAt()
  .setExpirationTime('10m')
  .sign(privateKey);
const headers = {
  'cf-access-jwt-assertion': token,
  'x-careeros-client': 'web',
  'content-type': 'application/json',
};
const bindings = { LAB_PUBLIC_JWK: JSON.stringify(jwk), LAB_MIGRATIONS: JSON.stringify(migrations) };
const databaseId = '11111111-1111-4111-8111-111111111111';
const input = (method, body, head = headers) => ({
  method,
  headers: head,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
async function decode(r) {
  return { status: r.status, json: await r.json() };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function standalone(label, file, restart = false) {
  const dir = join(scratch, label);
  if (!restart) {
    mkdirSync(dir, { mode: 0o700 });
    copyFileSync(file, join(dir, 'worker.mjs'));
    writeFileSync(
      join(dir, 'wrangler.json'),
      JSON.stringify({
        name: 'synthetic-app-parity',
        main: 'worker.mjs',
        no_bundle: true,
        compatibility_date: lock.compatibilityDate,
        vars: bindings,
        d1_databases: [{ binding: 'DB', database_name: 'synthetic-app-parity', database_id: databaseId }],
      }),
      { mode: 0o600 },
    );
  }
  const log = openSync(join(scratch, `${label}${restart ? '-restart' : ''}.log`), 'w', 0o600);
  const child = spawn(
    bin,
    [
      'serve',
      '--experimental',
      '--socket-addr',
      'http=127.0.0.1:0',
      '--control-fd',
      '3',
      '--data-dir',
      join(dir, 'state'),
      join(dir, 'wrangler.json'),
    ],
    { cwd: dir, env: process.env, stdio: ['ignore', log, log, 'pipe'] },
  );
  closeSync(log);
  const ended = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
    child.once('error', () => resolve({ code: null, signal: null }));
  });
  try {
    const port = await readControlPort(child);
    assert(Number.isInteger(port) && port > 0);
    const listener = execFileSync(
      '/usr/sbin/lsof',
      ['-nP', '-a', '-p', String(child.pid), '-iTCP', '-sTCP:LISTEN'],
      { encoding: 'utf8' },
    );
    assert(listener.includes(`127.0.0.1:${port}`) && !listener.includes(`*:${port}`), 'non-loopback binding');
    return {
      call: async (method, url, body, h = headers) =>
        decode(
          await fetch(`http://127.0.0.1:${port}${url}`, {
            ...input(method, body, h),
            signal: AbortSignal.timeout(20000),
          }),
        ),
      state: join(dir, 'state'),
      async stop(signal = 'SIGTERM') {
        child.kill(signal);
        const result = await Promise.race([ended, sleep(3000).then(() => null)]);
        if (!result) {
          child.kill('SIGKILL');
          await ended;
          throw Error('standalone stop watchdog');
        }
        return result;
      },
    };
  } catch (error) {
    child.kill('SIGKILL');
    await ended;
    throw error;
  }
}
async function mini(label, file) {
  const state = join(scratch, `${label}-state`),
    env = {
      DB: { type: 'd1', id: databaseId, dev: { remote: false } },
      ...Object.fromEntries(Object.entries(bindings).map(([k, value]) => [k, { type: 'text', value }])),
    };
  const mf = new Miniflare({
    host: '127.0.0.1',
    port: 0,
    cf: false,
    telemetry: { enabled: false },
    enableDevRegistry: false,
    resourcePersistencePath: state,
    workers: [
      {
        config: {
          name: 'synthetic-app-parity',
          compatibilityDate: lock.compatibilityDate,
          manifest: {
            mainModule: 'fixture.js',
            modules: { 'fixture.js': { type: 'esm', contents: readFileSync(file, 'utf8') } },
          },
          env,
        },
      },
    ],
  });
  try {
    const ready = await mf.ready;
    assert.equal(ready.hostname, '127.0.0.1');
    assert(Number(ready.port) > 0);
    return {
      state,
      call: async (method, url, body, h = headers) =>
        decode(await mf.dispatchFetch(`http://synthetic.invalid${url}`, input(method, body, h))),
      async stop() {
        await mf.dispose();
        return { disposed: true };
      },
    };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}
const WHY = 'I enjoy platform engineering and reliable delivery.',
  CLOSING = 'Happy to discuss the staging work.',
  FACT = 'Maintained Linux services for a staging fleet';
const equal = assert.deepEqual;
async function scenario(kind, label, file, broken = false) {
  const open = (restart) => (kind === 'standalone' ? standalone(label, file, restart) : mini(label, file));
  let rt = await open(false);
  let stopped = false;
  const receipt = { kind, label, sha: hashFile(file), events: {} };
  const events = receipt.events;
  const call = (...args) => rt.call(...args),
    get = (p) => call('GET', p),
    post = (p, b = {}) => call('POST', p, b);
  const record = (n, v) => {
    events[n] = v;
    return v;
  };
  try {
    equal(record('unauthenticated', await call('GET', '/healthz', undefined, {})).status, 401);
    const parts = token.split('.');
    parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
    equal(
      record(
        'bad-signature',
        await call('GET', '/healthz', undefined, { 'cf-access-jwt-assertion': parts.join('.') }),
      ).status,
      401,
    );
    equal(record('control-unauthenticated', await call('POST', '/_fixture/init', {}, {})).status, 403);
    equal(record('health', await get('/healthz')).status, 200);
    const init = record('migrations', await post('/_fixture/init'));
    equal(init.status, 200);
    equal(
      init.json.applied,
      manifest.migrations.map(({ file, sha256, count }) => ({ file, sha256, statements: count })),
    );
    const seed = record('seed', await post('/_fixture/seed'));
    equal(seed.status, 200);
    const { picked, other } = seed.json;
    assert(picked && other && picked !== other);
    const fit = record('fit', await get(`/api/jobs/${picked}/fit`));
    equal(fit.status, 200);
    const f = fit.json.brief.findings;
    equal(f.scoreState, 'matching_inputs');
    equal(f.evidenceState, 'ready');
    equal(f.strength.fact.versionId, 'fixture-linux-v1');
    equal(f.strength.fact.statement, FACT);
    equal(record('other-fit', await get(`/api/jobs/${other}/fit`)).json.brief.findings.jobId, other);
    equal(record('triage', await post(`/api/triage/${picked}`, { action: 'shortlist' })).status, 200);
    const compose = () => post(`/api/jobs/${picked}/draft`, { whyCompany: WHY, closing: CLOSING });
    const state = () => get('/_fixture/state');
    const beforeDraft = record('saved', await compose());
    equal(beforeDraft.status, 200);
    assert(beforeDraft.json.text.includes(FACT));
    const before = record('before', await state());
    equal(before.status, 200);
    equal(before.json.drafts.length, 1);
    equal(before.json.audit.filter((x) => x.action === 'tailor.compose').length, 1);
    equal((await post('/_fixture/pause')).status, 200);
    const pending = compose();
    let entered = false;
    try {
      for (let i = 0; i < 200; i++) {
        const barrier = await get('/_fixture/barrier');
        if (barrier.json.reached) {
          entered = true;
          break;
        }
        await sleep(10);
      }
      assert(entered, 'compose did not reach actual D1 write boundary');
      equal((await state()).json.drafts, before.json.drafts);
      const retired = record(
        'retired',
        await post('/api/facts/fixture-linux/retire', { reason: 'Synthetic interleaved fact retirement' }),
      );
      equal(retired.status, 200);
      equal(retired.json.version, 2);
      equal(retired.json.retired, true);
    } finally {
      if (entered) equal((await post('/_fixture/release')).status, 200);
    }
    const refused = record('guarded-compose', await pending),
      batch = record('batch', await get('/_fixture/barrier')),
      after = record('after', await state()),
      current = record('current', await get(`/api/jobs/${picked}/draft`));
    equal(after.status, 200);
    equal(after.json.outboundAttempts, 0);
    equal(current.status, 200);
    // Same acceptance invariant must actually fail in the isolated source mutant. Require the
    // intended observable corruption, not any exception or generic nonzero exit.
    function noStaleWrite() {
      equal(refused.status, 409, 'stale-write status');
      equal(refused.json.code, 'POSTING_CHANGED');
      equal(batch.json.batchChanges, [0, 0, 0]);
      equal(after.json.drafts, before.json.drafts);
      equal(
        after.json.audit.filter((x) => x.action === 'tailor.compose'),
        before.json.audit.filter((x) => x.action === 'tailor.compose'),
      );
      equal(current.json, beforeDraft.json);
    }
    if (broken) {
      assert.throws(noStaleWrite, /stale-write status/);
      equal(refused.status, 200);
      equal(batch.json.batchChanges, [1, 1, 1]);
      equal(after.json.drafts.length, 2);
      equal(after.json.audit.filter((x) => x.action === 'tailor.compose').length, 2);
      assert.notEqual(current.json.id, beforeDraft.json.id);
      assert(current.json.text.includes(FACT));
      receipt.negativeControl = 'stale-write invariant rejected actual corruption';
    } else {
      noStaleWrite();
      const fresh = record('fresh', await compose());
      equal(fresh.status, 200);
      assert(!fresh.json.text.includes(FACT));
      equal(
        fresh.json.bullets.map((b) => b.versionId),
        ['fixture-tf-v1'],
      );
      const final = record('final', await state());
      equal(final.status, 200);
      equal(final.json.drafts.length, 2);
      equal(final.json.audit.filter((x) => x.action === 'tailor.compose').length, 2);
      equal(final.json.ai, [{ count: 0 }]);
      equal(final.json.outboundAttempts, 0);
      receipt.shutdown = await rt.stop(kind === 'standalone' ? 'SIGKILL' : undefined);
      stopped = true;
      if (kind === 'standalone') equal(receipt.shutdown, { code: null, signal: 'SIGKILL' });
      rt = await open(true);
      stopped = false;
      equal(record('restart-state', await state()), final);
      equal(record('restart-current', await get(`/api/jobs/${picked}/draft`)), fresh);
    }
    receipt.finalShutdown = await rt.stop();
    stopped = true;
    return { ...receipt, database: readDatabase(rt.state) };
  } catch (error) {
    receipt.failure = String(error);
    throw error;
  } finally {
    if (!stopped) await rt.stop();
    write(`${label}-receipt.json`, receipt);
  }
}
const start = Date.now();
try {
  const native = await scenario('standalone', 'native', normal),
    miniResult = await scenario('miniflare', 'miniflare', normal);
  const nativeMut = await scenario('standalone', 'native-mutant', mutant, true),
    miniMut = await scenario('miniflare', 'miniflare-mutant', mutant, true);
  const end = Date.now();
  const pair = (a, b) => {
    const result = compare(
      { events: a.events, database: a.database },
      { events: b.events, database: b.database },
      { start, end },
    );
    return {
      ...result,
      tables: Object.keys(a.database).length,
      rows: Object.values(a.database).reduce((n, rows) => n + rows.length, 0),
    };
  };
  const summary = {
    schema: 1,
    head,
    normal: pair(native, miniResult),
    negative: pair(nativeMut, miniMut),
    negativeControls: [nativeMut.negativeControl, miniMut.negativeControl],
    postAckStandaloneSigkill: native.shutdown,
    normalStatus: 409,
    mutantStatus: 200,
    passed: true,
  };
  write('summary.json', summary);
  console.log(
    `PASS: ${summary.normal.tables} tables / ${summary.normal.rows} rows, 409 stale write, both 200 corruption mutants rejected, post-ack restart; ${summary.normal.digest}`,
  );
} finally {
  unlinkSync(bin);
}
