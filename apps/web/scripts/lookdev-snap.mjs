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
 *   pnpm lookdev:snap --query props=sea --size 1920x1080 --dpr 1 --suffix -desktop
 */

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { platform } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { ensureDemoBuild } from './ensure-demo-build.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_DIR = resolve(__dirname, '..');
const DEFAULT_PRESETS = ['cove-night', 'cove-day', 'cove-dusk', 'harbour', 'storm', 'boat-closeup'];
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
    query: '',
    viewport: VIEWPORT,
    dpr: 2,
    suffix: '',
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
    else if (arg === '--query' && argv[i + 1]) opts.query = argv[++i];
    else if (arg === '--size' && argv[i + 1]) {
      const [w, h] = argv[++i].split('x').map(Number);
      if (w > 0 && h > 0) opts.viewport = { width: w, height: h };
    } else if (arg === '--dpr' && argv[i + 1]) opts.dpr = Number(argv[++i]) || 2;
    else if (arg === '--suffix' && argv[i + 1]) opts.suffix = argv[++i];
  }
  return opts;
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
        await ensureDemoBuild();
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
      viewport: opts.viewport,
      deviceScaleFactor: opts.dpr,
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
      for (const [k, v] of new URLSearchParams(opts.query)) qs.set(k, v);

      const targetUrl = `${baseUrl}/?${qs.toString()}`;
      await page.goto(targetUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('main.wl[data-shown="live"]', { timeout: 20_000 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

      const backend = await page.getAttribute('main.wl', 'data-backend');
      const outPath = resolve(opts.outDir, `${preset}${opts.suffix}.png`);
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
      viewport: opts.viewport,
      query: opts.query,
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
