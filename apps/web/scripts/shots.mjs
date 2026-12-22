#!/usr/bin/env node
/**
 * The standard WaterLine shot set on a real GPU (run it on a Mac; docs/runbooks/shots.md).
 *
 * Every preset at three sizes: iPhone portrait in WebKit, desktop 1440 and 1920 in Chromium,
 * plus one contact sheet. Each step has a time limit and the whole run has a deadline.
 *
 *   node apps/web/scripts/shots.mjs                              this checkout
 *   node apps/web/scripts/shots.mjs --ref claude/my-branch       a pushed branch, built in its own worktree
 *   node apps/web/scripts/shots.mjs --presets harbour,storm --sizes iphone
 *
 * Exits 1 on a failed shot, a console or page error, sideways scroll on the iPhone, or a software
 * renderer (which skips shadows and postprocessing, so it is not the full look). On a machine
 * without a GPU, --allow-software takes the pictures anyway.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { platform, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, webkit } from '@playwright/test';

const HERE_WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PRESETS = [
  'cove-day',
  'cove-dusk',
  'cove-night',
  'harbour',
  'bellwatch-dusk',
  'millhaven-day',
  'storm',
  'boat-closeup',
];
const SIZES = {
  iphone: {
    engine: 'webkit',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  },
  'desktop-1440': { engine: 'chromium', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  'desktop-1920': { engine: 'chromium', viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
};
const SOFTWARE = /swiftshader|llvmpipe|softpipe/i;
const SHOT_MS = 45_000;

const { values: args } = parseArgs({
  // pnpm passes a `--` separator through.
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    ref: { type: 'string' },
    out: { type: 'string' },
    presets: { type: 'string' },
    sizes: { type: 'string' },
    renderer: { type: 'string', default: 'auto' },
    deadline: { type: 'string', default: '600' },
    'allow-software': { type: 'boolean', default: false },
  },
});

const list = (raw, all) => (raw ? raw.split(',').filter(Boolean) : all);
const presets = list(args.presets, PRESETS);
const sizes = list(args.sizes, Object.keys(SIZES));
const unknown = sizes.filter((s) => !SIZES[s]);
if (unknown.length) throw new Error(`unknown size ${unknown}; use ${Object.keys(SIZES)}`);

const started = Date.now();
const seconds = () => Math.round((Date.now() - started) / 1000);
const cleanups = [];
const cleanup = () => {
  while (cleanups.length) cleanups.pop()();
};
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    cleanup();
    process.exit(130);
  });
}
setTimeout(() => {
  console.error(`Gave up after ${args.deadline} s.`);
  cleanup();
  process.exit(1);
}, Number(args.deadline) * 1000).unref();

function run(cmd, argv, cwd, timeout) {
  const r = spawnSync(cmd, argv, { cwd, timeout, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${argv.join(' ')} failed (${r.signal ?? r.status})\n${r.stdout}${r.stderr}`);
  }
  return r.stdout.trim();
}

/** A pushed branch in a throwaway worktree inside the main checkout, so local work is left alone. */
function checkoutRef(ref) {
  const gitDir = run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], HERE_WEB, 10_000);
  const repo = dirname(gitDir);
  const tree = join(repo, '.claude/worktrees', `shots-${ref.replace(/[^a-z0-9]+/gi, '-')}-${process.pid}`);
  run('git', ['fetch', '--quiet', 'origin', ref], repo, 60_000);
  run('git', ['worktree', 'add', '--quiet', '--detach', tree, 'FETCH_HEAD'], repo, 60_000);
  cleanups.push(() => spawnSync('git', ['worktree', 'remove', '--force', tree], { cwd: repo }));
  run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], tree, 180_000);
  return join(tree, 'apps/web');
}

const freePort = () =>
  new Promise((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

async function serve(webDir) {
  run('node', ['scripts/ensure-demo-build.mjs'], webDir, 240_000);
  const port = await freePort();
  const proc = spawn(
    join(webDir, 'node_modules/.bin/vite'),
    ['preview', '--outDir', 'dist-demo', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: webDir, env: { ...process.env, VITE_DEMO_MODE: 'true' }, stdio: 'ignore' },
  );
  cleanups.push(() => proc.kill('SIGKILL'));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return url;
    } catch {
      // Still starting.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no preview server at ${url}`);
}

async function launch(engine) {
  const mac = platform() === 'darwin';
  const browser =
    engine === 'webkit'
      ? await webkit.launch({ timeout: 30_000 })
      : await chromium.launch({
          timeout: 30_000,
          // The full Chromium, not the headless shell, so macOS gives it the GPU.
          channel: 'chromium',
          args: mac ? ['--use-angle=metal', '--enable-unsafe-webgpu'] : [],
        });
  cleanups.push(() => void browser.close().catch(() => {}));
  return browser;
}

async function shoot(context, base, preset, file, isPhone) {
  const page = await context.newPage();
  page.setDefaultTimeout(SHOT_MS);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  try {
    const query = new URLSearchParams({ lookdev: preset, t: '12' });
    if (args.renderer === 'webgl') query.set('renderer', 'webgl');
    await page.goto(`${base}/?${query}`, { waitUntil: 'load' });
    await page.waitForSelector('main.wl[data-shown="live"]');
    await page.waitForFunction(() => {
      const d = document.documentElement.dataset;
      return d.landmarks === 'ready' && d.pois === 'ready' && Number(d.drawCalls) > 0;
    });
    // Let shadows and postprocessing settle for a few frames.
    await page.waitForTimeout(500);
    const info = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const debug = gl?.getExtension('WEBGL_debug_renderer_info');
      const d = document.documentElement;
      return {
        gpu: debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'unknown',
        backend: document.querySelector('main.wl')?.getAttribute('data-backend'),
        drawCalls: Number(d.dataset.drawCalls),
        triangles: Number(d.dataset.triangles),
        overflowX: d.scrollWidth - d.clientWidth,
      };
    });
    // Collected before the screenshot: WebKit's screenshot adds a style the app's CSP refuses.
    const found = [...errors];
    if (isPhone && info.overflowX > 0) found.push(`scrolls sideways by ${info.overflowX}px`);
    if (SOFTWARE.test(info.gpu) && !args['allow-software']) found.push(`software renderer: ${info.gpu}`);
    await page.screenshot({ path: file, timeout: SHOT_MS });
    return { ...info, errors: found };
  } catch (error) {
    return { errors: [...errors, String(error.message ?? error).split('\n')[0]] };
  } finally {
    await page.close().catch(() => {});
  }
}

/** Every shot on one page, small enough to send to a phone. */
async function contactSheet(browser, out, shots) {
  const rows = sizes.map((size) => {
    const cells = shots
      .filter((s) => s.size === size && existsSync(s.file))
      .map((s) => {
        const data = readFileSync(s.file).toString('base64');
        const height = size === 'iphone' ? 420 : 170;
        return `<figure><img height="${height}" src="data:image/png;base64,${data}"><figcaption>${s.preset} · ${size}</figcaption></figure>`;
      });
    return `<div>${cells.join('')}</div>`;
  });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.setContent(
    `<style>body{margin:8px;background:#111;color:#ccc;font:12px system-ui;width:max-content}div{display:flex;gap:6px}figure{margin:0 0 6px}img{display:block}</style>${rows.join('')}`,
  );
  const file = join(out, 'sheet.jpg');
  await page.screenshot({ path: file, fullPage: true, type: 'jpeg', quality: 82, timeout: SHOT_MS });
  await page.close();
  return file;
}

async function main() {
  const webDir = args.ref ? checkoutRef(args.ref) : HERE_WEB;
  const commit = run('git', ['rev-parse', '--short', 'HEAD'], webDir, 10_000);
  const out = resolve(args.out ?? join(tmpdir(), 'career-os-shots', commit));
  mkdirSync(out, { recursive: true });
  const base = await serve(webDir);
  const ready = seconds();

  const shots = [];
  const browsers = {};
  for (const size of sizes) {
    const { engine, ...device } = SIZES[size];
    browsers[engine] ??= await launch(engine);
    const context = await browsers[engine].newContext(device);
    // One size at a time, so two scenes never share the GPU.
    for (const preset of presets) {
      const file = join(out, `${preset}-${size}.png`);
      const result = await shoot(context, base, preset, file, size === 'iphone');
      shots.push({ preset, size, file, ...result });
      console.log(
        `${result.errors.length ? 'FAIL' : 'ok  '} ${seconds()}s ${size} ${preset} ${result.backend ?? ''} ${result.gpu ?? ''}`,
      );
      for (const e of result.errors) console.log(`       ${e}`);
    }
    await context.close();
  }

  browsers.chromium ??= await launch('chromium');
  const sheet = await contactSheet(browsers.chromium, out, shots);
  const failed = shots.filter((s) => s.errors.length).length;
  const manifest = { commit, ref: args.ref ?? null, setupSeconds: ready, totalSeconds: seconds(), shots };
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `\n${shots.length - failed}/${shots.length} shots ok in ${seconds()}s (${ready}s setup). Sheet: ${sheet}\nLook at them before you say anything works.`,
  );
  process.exitCode = failed ? 1 : 0;
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  cleanup();
}
