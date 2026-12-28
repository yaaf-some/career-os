import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { servePortable, sourceCsp } from '../apps/web/scripts/portable-static.mjs';

const sha = (value) => createHash('sha256').update(value).digest('hex');

test('portable pack verifier rejects actual corruptions, mismatched source and unsafe archive entries', () => {
  const result = spawnSync('python3', ['-B', 'scripts/cloud/portable-demo.test.py'], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});

test('native static server pins verified manifest and files; same CSP, MIME and strict request scope', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'portable-demo-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true })); // isolated synthetic fixture only
  mkdirSync(join(root, 'dist-demo'));
  const body = '<html>fixture</html>';
  writeFileSync(join(root, 'dist-demo/index.html'), body);
  const manifest = JSON.stringify({
    files: [{ path: 'index.html', size: Buffer.byteLength(body), sha256: sha(body) }],
  });
  writeFileSync(join(root, 'manifest.json'), manifest);
  const csp = sourceCsp(readFileSync(new URL('../apps/worker/src/csp.ts', import.meta.url), 'utf8'));
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval'/);
  assert.match(csp, /worker-src 'none'/);
  await assert.rejects(servePortable(root, csp, '0'.repeat(64)), /manifest changed/);
  writeFileSync(join(root, 'dist-demo/index.html'), 'wrong');
  await assert.rejects(servePortable(root, csp, sha(manifest)), /asset changed/);
  writeFileSync(join(root, 'dist-demo/index.html'), body);
  const server = await servePortable(root, csp, sha(manifest));
  t.after(server.close);
  writeFileSync(join(root, 'dist-demo/index.html'), 'late mutation');
  const response = await fetch(server.url + '/?lookdev=cove-dusk');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), body);
  assert.equal(response.headers.get('content-security-policy'), csp);
  assert.match(response.headers.get('content-type'), /^text\/html/);
  const head = await fetch(server.url + '/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(server.url + '/missing.js')).status, 404);
  assert.equal((await fetch(server.url + '/api/jobs')).status, 404);
  assert.equal((await fetch(server.url + '/', { method: 'POST' })).status, 405);
});
