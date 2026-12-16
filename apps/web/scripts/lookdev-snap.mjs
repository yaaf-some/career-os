#!/usr/bin/env node
/**
 * Deterministic Look-Dev Snapshot Harness (`pnpm --filter @career-os/web lookdev:snap`)
 *
 * Captures fixed-timestamp 3D frames across WaterLine presets for both:
 * - Local Mac sessions (hardware ANGLE/Metal via Chromium)
 * - Cloud agent sessions (headless Chromium WebGL2/SwiftShader self-grading before opening a PR)
 *
 * Usage:
 *   pnpm lookdev:snap
 *   pnpm lookdev:snap --out /tmp/my-shots --presets cove-night,harbour --no-build
 *   pnpm lookdev:snap --port 5173 --no-server
 */

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { platform } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_DIR = resolve(__dirname, '..');
const DEFAULT_PRESETS = ['cove-night', 'cove-day', 'cove-dusk', 'harbour', 'storm'];
const DEFAULT_PORT = 4174;
const VIEWPORT = { width: 393, height: 852 };

function parseArgs(argv) {
  const opts = {
    outDir: '/tmp/career-os-lookdev',
    presets: DEFAULT_PRESETS,
    host: '127.0.0.1',
    port: DEFAULT_PORT,
    noServer: false,
    noBuild: false,
    renderer: 'webgl',
    timeSec: 12,
    hud: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) opts.outDir = resolve(argv[++i]);
    else if (arg === '--presets' && argv[i + 1]) {
      opts.presets = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === '--host' && argv[i + 1]) opts.host = argv[++i];
    else if (arg === '--port' && argv[i + 1]) opts.port = Number(argv[++i]) || DEFAULT_PORT;
    else if (arg === '--no-server') opts.noServer = true;
    else if (arg === '--no-build') opts.noBuild = true;
    else if (arg === '--renderer' && argv[i + 1]) opts.renderer = argv[++i];
    else if (arg === '--t' && argv[i + 1]) opts.timeSec = Number(argv[++i]) || 12;
    else if (arg === '--hud') opts.hud = true;
  }
  return opts;
}

function runCommand(cmd, args, cwd, env) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { cwd, env, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}`));
    });
  });
}

async function waitForServer(url, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still starting.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not respond at ${url} within ${timeoutMs}ms`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  mkdirSync(opts.outDir, { recursive: true });

  let previewProc = null;
  const scheme = 'http:';
  const baseUrl = `${scheme}//${opts.host}:${opts.port}`;

  try {
    if (!opts.noServer) {
      if (!opts.noBuild) {
        console.log('Building demo bundle (dist-demo)...');
        await runCommand(
          'pnpm',
          ['exec', 'vite', 'build', '--outDir', 'dist-demo', '--emptyOutDir'],
          WEB_DIR,
          { ...process.env, VITE_DEMO_MODE: 'true' },
        );
      }
      previewProc = spawn(
        'pnpm',
        [
          'exec',
          'vite',
          'preview',
          '--outDir',
          'dist-demo',
          '--host',
          opts.host,
          '--port',
          String(opts.port),
          '--strictPort',
        ],
        { cwd: WEB_DIR, env: { ...process.env, VITE_DEMO_MODE: 'true' }, stdio: 'ignore' },
      );
      await waitForServer(baseUrl);
    }

    const isMac = platform() === 'darwin';
    const launchArgs = isMac
      ? ['--use-gl=angle', '--use-angle=metal', '--enable-unsafe-webgpu']
      : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

    const browser = await chromium.launch({ headless: true, args: launchArgs });
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 2,
      reducedMotion: 'no-preference',
    });

    const results = [];
    for (const preset of opts.presets) {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
      });

      const qs = new URLSearchParams({
        lookdev: preset,
        t: String(opts.timeSec),
      });
      if (opts.renderer === 'webgl') qs.set('renderer', 'webgl');
      if (opts.hud) qs.set('hud', '1');

      const targetUrl = `${baseUrl}/?${qs.toString()}`;
      await page.goto(targetUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('main.wl[data-shown="live"]', { timeout: 20_000 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

      const backend = await page.getAttribute('main.wl', 'data-backend');
      const outPath = resolve(opts.outDir, `${preset}.png`);
      await page.screenshot({ path: outPath });
      await page.close();

      results.push({ preset, backend, file: outPath, errors });
      console.log(
        `Captured ${preset} (${backend}) -> ${outPath}${errors.length ? ` [${errors.length} errors]` : ''}`,
      );
    }

    await browser.close();

    const manifest = {
      capturedAt: new Date().toISOString(),
      platform: platform(),
      viewport: VIEWPORT,
      renderer: opts.renderer,
      timeSec: opts.timeSec,
      results,
    };
    const manifestPath = resolve(opts.outDir, 'manifest.json');
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`Manifest written -> ${manifestPath}`);

    const failed = results.filter((r) => r.errors.length > 0 || !r.backend || r.backend === 'none');
    if (failed.length > 0) {
      console.error('Look-dev capture failed for presets:', failed);
      process.exitCode = 1;
    }
  } finally {
    if (previewProc) previewProc.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
