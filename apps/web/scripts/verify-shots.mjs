#!/usr/bin/env node
/**
 * Screenshots for the verify skill (.agents/skills/verify/SKILL.md): opens the app like a player
 * at the three sizes the owner checks and saves what it saw, so the agent can look before it
 * claims a change works.
 *
 *   phone    390 x 844, portrait only, touch, 3x (iPhone Safari is the primary target)
 *   desktop  1440 x 900 and 1920 x 1080
 *
 * Usage (from the repo root):
 *   pnpm verify                                          demo build, the Boat
 *   pnpm verify -- --paths '/,/?stats' --out /tmp/v
 *   pnpm verify -- --url http://127.0.0.1:8788 --wait body   any running app, e.g. the wheelhouse
 *
 * Writes PNGs and manifest.json to --out. Exits 1 on a console or page error, or when the phone
 * view scrolls sideways.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { ensureDemoBuild } from './ensure-demo-build.mjs';

const WEB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4175;

export const SIZES = [
  { name: 'phone-390', viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true },
  { name: 'desktop-1440', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false },
  { name: 'desktop-1920', viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, isMobile: false },
];

function parseArgs(argv) {
  const opts = { url: '', paths: ['/'], out: '/tmp/career-os-verify', wait: 'main.wl', settleMs: 1500 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (arg === '--url' && value) opts.url = argv[++i];
    else if (arg === '--paths' && value) opts.paths = argv[++i].split(',').filter(Boolean);
    else if (arg === '--out' && value) opts.out = resolve(argv[++i]);
    else if (arg === '--wait' && value) opts.wait = argv[++i];
    else if (arg === '--settle' && value) opts.settleMs = Number(argv[++i]) || opts.settleMs;
  }
  return opts;
}

async function waitForServer(url, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Still starting.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no server at ${url} after ${timeoutMs} ms`);
}

const slug = (path) => path.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home';

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  mkdirSync(opts.out, { recursive: true });
  let preview = null;
  let base = opts.url;
  if (!base) {
    await ensureDemoBuild();
    const args = ['exec', 'vite', 'preview', '--outDir', 'dist-demo', '--host', '127.0.0.1'];
    preview = spawn('pnpm', [...args, '--port', String(PORT), '--strictPort'], {
      cwd: WEB_DIR,
      env: { ...process.env, VITE_DEMO_MODE: 'true' },
      stdio: 'ignore',
    });
    base = `http://127.0.0.1:${PORT}`;
  }
  const mac = platform() === 'darwin';
  const gl = mac ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', ...gl] });
  const shots = [];
  try {
    await waitForServer(base);
    for (const path of opts.paths) {
      for (const size of SIZES) {
        const { name, ...device } = size;
        const context = await browser.newContext({ ...device, hasTouch: device.isMobile });
        const page = await context.newPage();
        const errors = [];
        page.on('console', (msg) => {
          if (msg.type() === 'error') errors.push(msg.text());
        });
        page.on('pageerror', (err) => errors.push(String(err)));
        await page.goto(new URL(path, base).href, { waitUntil: 'load' });
        if (opts.wait) await page.locator(opts.wait).first().waitFor({ timeout: 20_000 });
        await page.waitForTimeout(opts.settleMs);
        const overflowX = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        const file = join(opts.out, `${slug(path)}-${name}.png`);
        await page.screenshot({ path: file });
        shots.push({ path, size: name, file, overflowX, errors });
        await context.close();
      }
    }
  } finally {
    await browser.close();
    preview?.kill();
  }
  writeFileSync(join(opts.out, 'manifest.json'), `${JSON.stringify(shots, null, 2)}\n`);
  let bad = 0;
  for (const s of shots) {
    const problems = [...s.errors];
    if (s.size.startsWith('phone') && s.overflowX > 0) problems.push(`scrolls sideways by ${s.overflowX}px`);
    bad += problems.length ? 1 : 0;
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${s.size} ${s.path} -> ${s.file}`);
    for (const p of problems) console.log(`       ${p}`);
  }
  console.log(`\n${shots.length} screenshots in ${opts.out}. Look at each one before you say it works.`);
  if (bad) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
