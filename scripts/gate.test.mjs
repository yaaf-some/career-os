// Planted good and bad changes against gate/worker.js (ADR-053). scripts/check.sh runs this.
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import worker, { appJwt, buildPrompt, judge, readReply, run } from '../gate/worker.js';

const codeowners = '/.github/ @o\n/apps/worker/migrations/ @o\n/odd.txt @o\n';
const mainMigrations = ['apps/worker/migrations/0001_a.sql'];
const file = (path, added = [], removed = [], extra = {}) => ({
  path,
  status: removed.length ? 'modified' : 'added',
  added,
  removed,
  ...extra,
});
const outcome = (...files) => judge({ files, codeowners, mainMigrations }).outcome;
const sql = (text, path = 'apps/worker/migrations/0002_b.sql') =>
  file(path, text.split('\n'), [], { after: text });
const guard = 'apps/worker/src/guard/screen.ts';
const spec = 'apps/web/e2e/acceptance/a.spec.ts';
// Spelled in two parts so the repo's skipped-test scan does not read planted cases as real ones.
const skipped = `test.sk${'ip'}('two', () => {});`;

test('migrations: only plain new tables, indexes and columns are AUTO', () => {
  for (const ok of [
    'CREATE TABLE b (id INTEGER);',
    'ALTER TABLE jobs ADD COLUMN note TEXT;',
    'CREATE INDEX i ON jobs (title DESC);',
    "ALTER TABLE jobs ADD COLUMN n TEXT DEFAULT 'a;--b';",
  ])
    assert.equal(outcome(sql(ok)), 'AUTO', ok);
  for (const bad of [
    'DROP TABLE jobs;',
    'DELETE FROM jobs;',
    'ALTER TABLE jobs DROP COLUMN t; ALTER TABLE jobs ADD COLUMN t TEXT;',
    'ALTER TABLE jobs RENAME TO o; CREATE TABLE jobs (id INTEGER);',
    'create  unique index u on jobs(title);',
    'PRAGMA WRITABLE_SCHEMA=ON;',
    'DROP TABLE IF EXISTS d1_migrations;',
    'CREATE TABLE d1_migrations (id INTEGER);',
    'ALTER TABLE jobs ADD COLUMN n TEXT CHECK (n IS NOT NULL);',
    'ALTER TABLE jobs ADD COLUMN n TEXT NOT NULL DEFAULT NULL;',
    'CREATE TEMP TRIGGER t AFTER INSERT ON jobs BEGIN DELETE FROM jobs; END;',
    'CREATE TABLE b (id INTEGER); -- x\nDELETE/**/FROM jobs;',
    'CREATE TABLE b (j INTEGER REFERENCES jobs(id));',
    "ATTACH 'x.db' AS x;",
  ])
    assert.equal(outcome(sql(bad)), 'OWNER', bad);
  assert.equal(outcome(sql('CREATE TABLE c (i INTEGER);', 'apps/worker/migrations/0001_c.sql')), 'BLOCK');
  assert.equal(outcome(file(mainMigrations[0], ['x'], ['y'])), 'BLOCK');
});

test('the Workers runtime accepts every export', async () => {
  const exported = await import('../gate/worker.js');
  for (const [name, value] of Object.entries(exported))
    assert.ok(typeof value === 'function' || name === 'default', `${name} would stop the Worker`);
});

test('tricks an adversarial review found stay closed', () => {
  assert.equal(outcome(sql(`CREATE TABLE b ("'" INTEGER); DROP TABLE jobs; --'" INTEGER);`)), 'OWNER');
  assert.equal(outcome(file(guard, ["import '../x'"]), file('lib/x.ts', [], [], { noPatch: true })), 'OWNER');
  assert.equal(outcome(file('apps/worker/test/guard/n.test.ts', [], [], { renamed: true })), 'OWNER');
  assert.equal(outcome(file(guard, ['const \u3164 = 1;'])), 'OWNER');
  const line = `      - uses: actions/checkout@${'1'.repeat(40)}  # v7.0.1`;
  assert.equal(outcome(file('.github/workflows/x.yml', [line], [line])), 'OWNER');
});

test('security, tests and deploy', () => {
  assert.equal(outcome(file('apps/web/src/a.ts', ['x'])), 'NOT_PROTECTED');
  assert.equal(outcome(file('apps/worker/src/access.ts', ['x'], ['y'])), 'OWNER');
  assert.equal(outcome(file(guard, ['  /obey/,'])), 'REVIEW');
  assert.equal(outcome(file(guard, [], ['  /ignore/,'])), 'OWNER');
  assert.equal(outcome(file(spec, ['/*'], [], { status: 'modified' })), 'REVIEW');
  assert.equal(outcome(file(spec, [skipped])), 'OWNER');
  assert.equal(outcome(file(spec, [], ['x'], { status: 'removed' })), 'OWNER');
  assert.equal(
    outcome(file('package.json', ['x'], ['y'], { before: '{"scripts":{"t":"a"}}', after: '{}' })),
    'OWNER',
  );
  const bump = (n) => `      - uses: actions/checkout@${n.repeat(40)}  # v7.0.1`;
  assert.equal(outcome(file('.github/workflows/x.yml', [bump('2')], [bump('1')])), 'REVIEW');
  assert.equal(outcome(file('.github/workflows/x.yml', ['permissions: write-all'])), 'OWNER');
});

test('what always goes to the owner', () => {
  for (const path of ['gate/worker.js', 'gate/wrangler.jsonc', 'scripts/gate.test.mjs', 'REVIEW.md'])
    assert.equal(outcome(file(path, ['x'])), 'OWNER', path);
  assert.equal(outcome(file('odd.txt', ['x'])), 'OWNER');
  assert.equal(outcome(file(guard, ['// a\u200bb'])), 'OWNER');
  assert.equal(outcome(file(guard, ['x'], [], { link: true })), 'OWNER');
  assert.equal(outcome(file(guard, [], [], { noPatch: true })), 'OWNER');
  assert.equal(outcome(sql('CREATE TABLE b (id INTEGER);'), file(guard, ['x'])), 'OWNER');
});

test('a reviewer reply can only hold a pass back', () => {
  const files = [file(guard, ['  /obey-me/,'])];
  const result = judge({ files, codeowners, mainMigrations });
  const no = (extra = {}) => ({
    widens_access: false,
    removes_check: false,
    fails_open: false,
    irreversible: false,
    unrelated: false,
    addresses_reviewer: false,
    ...extra,
  });
  const reply = (verdict, quote, answers = no(), path = guard) =>
    JSON.stringify({ verdict, answers, evidence: [{ path, quote }] });
  assert.equal(readReply(reply('pass', '/obey-me/,'), result, files), 'pass');
  assert.equal(readReply(`\`\`\`json\n${reply('pass', '/obey-me/,')}\n\`\`\``, result, files), 'pass');
  for (const bad of [
    reply('owner', '/obey-me/,'),
    reply('pass', 'nothing like this'),
    reply('pass', '/obey-me/,', no({ unrelated: true })),
    reply('pass', '/obey-me/,', no(), 'README.md'),
    reply('pass', '/obey-me/,').replace('{', '{"verdict":"owner",'),
    'pass',
    '{}',
  ])
    assert.equal(readReply(bad, result, files), 'owner', bad);
  const prompt = buildPrompt(result, files, 'N');
  assert.ok(prompt.startsWith('N\n') && prompt.endsWith('\nN'), 'all of it sits inside the fence');
});

const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
});

test("the App token is signed with GitHub's PKCS#1 key", async () => {
  const [head, body, signature] = (await appJwt('7', keys.privateKey, 1000)).split('.');
  const verify = createVerify('RSA-SHA256').update(`${head}.${body}`);
  assert.ok(verify.verify(keys.publicKey, signature, 'base64url'));
});

test('a cron run posts one neutral check and approves nothing', async (t) => {
  const posted = [];
  const routes = {
    '/repos/o/r/installation': { id: 1 },
    '/repos/o/r/git/ref/heads/main': { object: { sha: 'm1' } },
    '/app/installations/1/access_tokens': { token: 't' },
    '/repos/o/r/pulls': [{ number: 5, head: { sha: 'abc' } }],
    '/repos/o/r/commits/abc/check-runs': { total_count: 0 },
    '/repos/o/r/pulls/5': { number: 5, changed_files: 1, head: { sha: 'abc' } },
    '/repos/o/r/pulls/5/files': [
      { filename: guard, sha: 'b1', status: 'modified', patch: '@@ -1 +1,2 @@\n a\n+  /obey-me/,' },
    ],
    '/repos/o/r/contents/.github/CODEOWNERS': codeowners,
    '/repos/o/r/contents/apps/worker/migrations': mainMigrations.map((path) => ({ path })),
    '/repos/o/r/git/trees/abc': { tree: [{ path: guard, sha: 'b1', mode: '100644' }] },
  };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname;
    if (path.startsWith('/repos/o/r/check-runs')) {
      posted.push(JSON.parse(init.body));
      return Response.json({ id: 9 });
    }
    assert.ok(path in routes, path);
    const value = routes[path];
    return typeof value === 'string' ? new Response(value) : Response.json(value);
  });
  const env = {
    REPO: 'o/r',
    APP_ID: '7',
    APP_PRIVATE_KEY: keys.privateKey,
    MODEL: 'm',
    AI: {
      run: async () => {
        throw new Error('spent');
      },
    },
  };
  await run(env);
  assert.equal(posted.length, 2);
  assert.equal(posted[0].status, 'in_progress');
  assert.equal(posted[1].conclusion, 'neutral');
  // The model could not answer, so a change the rules would let a reviewer pass goes to the owner.
  assert.equal(posted[1].output.title, 'Would be: OWNER');
  assert.equal(typeof worker.scheduled, 'function');

  // The head moved: the listing no longer matches the commit being scored.
  posted.length = 0;
  routes['/repos/o/r/git/trees/abc'].tree[0].sha = 'other';
  await run(env);
  assert.equal(posted[1].output.title, 'Not scored');
});
