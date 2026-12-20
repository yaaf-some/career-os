// R2 transfers through the Cloudflare CLI (`cf`, already used by apps/web). No keys live in
// this repo: `cf` uses the machine's own login (`cf login`) or, in a main-only CI
// environment, CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID from that environment.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { contentType } from './manifest.mjs';

function cfBin() {
  const require = createRequire(import.meta.url);
  const pkg = require.resolve('cf/package.json');
  const bin = require(pkg).bin;
  const rel = typeof bin === 'string' ? bin : (bin.cf ?? Object.values(bin)[0]);
  return join(dirname(pkg), rel);
}

function cf(args, { encoding = 'utf8' } = {}) {
  const res = spawnSync(process.execPath, [cfBin(), ...args], {
    encoding,
    maxBuffer: 512 * 1024 * 1024,
    env: process.env,
  });
  if (res.status !== 0) {
    const err = (typeof res.stderr === 'string' ? res.stderr : res.stderr?.toString()) || '';
    throw new Error(`cf ${args.slice(0, 3).join(' ')} failed: ${err.trim() || `exit ${res.status}`}`);
  }
  return res.stdout;
}

export function putObject(bucket, key, file) {
  if (!existsSync(file)) throw new Error(`nothing to upload at ${file}`);
  cf([
    'r2',
    'objects',
    'put',
    key,
    '--bucket-name',
    bucket,
    '--file',
    file,
    '--content-type',
    contentType(key),
  ]);
  // The key must land with literal slashes; confirm it is listed exactly as written.
  const listing = cf(['r2', 'objects', 'list', '--bucket-name', bucket, '--prefix', key]);
  if (!listing.includes(`"${key}"`)) {
    throw new Error(
      `uploaded ${key}, but the bucket does not list that exact key; stop and check the bucket`,
    );
  }
}

export function getObject(bucket, key, file) {
  const bytes = cf(['r2', 'objects', 'get', key, '--bucket-name', bucket], { encoding: 'buffer' });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return bytes;
}
