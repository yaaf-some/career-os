#!/usr/bin/env node
/**
 * Builds `dist-demo` only when relevant inputs change (compared against `dist-demo/.build-hash`).
 * Shared by Playwright E2E (`playwright.config.ts`) and `lookdev-snap.mjs` so back-to-back runs
 * reuse the cached demo bundle.
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_DIR = resolve(__dirname, '..');
const REPO_DIR = resolve(WEB_DIR, '../..');
const OUT_DIR = resolve(WEB_DIR, 'dist-demo');
const HASH_FILE = resolve(OUT_DIR, '.build-hash');

const INPUT_PATHS = [
  resolve(WEB_DIR, 'src'),
  resolve(WEB_DIR, 'public'),
  resolve(WEB_DIR, 'index.html'),
  resolve(WEB_DIR, 'vite.config.ts'),
  resolve(WEB_DIR, 'package.json'),
  resolve(REPO_DIR, 'apps/worker/src/csp.ts'),
  resolve(REPO_DIR, 'pnpm-lock.yaml'),
];

function addPathToHash(hash, target) {
  if (!existsSync(target)) return;
  const st = statSync(target);
  if (st.isDirectory()) {
    for (const entry of readdirSync(target).sort()) {
      addPathToHash(hash, join(target, entry));
    }
    return;
  }
  hash.update(target);
  hash.update('\0');
  hash.update(readFileSync(target));
  hash.update('\0');
}

function computeInputHash() {
  const hash = createHash('sha256');
  for (const p of INPUT_PATHS) addPathToHash(hash, p);
  return hash.digest('hex');
}

function runBuild() {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('pnpm', ['exec', 'vite', 'build', '--outDir', 'dist-demo', '--emptyOutDir'], {
      cwd: WEB_DIR,
      env: { ...process.env, VITE_DEMO_MODE: 'true' },
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`vite build exited with code ${code}`));
    });
  });
}

export async function ensureDemoBuild({ force = false } = {}) {
  const digest = computeInputHash();
  const cached =
    existsSync(HASH_FILE) && existsSync(resolve(OUT_DIR, 'index.html'))
      ? readFileSync(HASH_FILE, 'utf8').trim()
      : '';
  if (!force && cached === digest) {
    console.log(`Reusing cached demo bundle (dist-demo, ${digest.slice(0, 8)}).`);
    return false;
  }
  console.log('Building demo bundle (dist-demo)...');
  await runBuild();
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(HASH_FILE, `${digest}\n`, 'utf8');
  return true;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const force = process.argv.includes('--force');
  ensureDemoBuild({ force }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
