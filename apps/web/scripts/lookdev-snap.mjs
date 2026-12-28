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
 *   pnpm lookdev:snap --landmarks --viewport 1440x900@1 --presets bellwatch-dusk,millhaven-day
 *
 * --format jpeg writes smaller JPEGs (quality 80). The painted towns load in every preset, so the snap always waits until they are in; --landmarks is accepted and ignored.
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
const VIEWPORT = { width: 393, height: 852, dpr: 2 };

/** `390x844@3` -> { width: 390, height: 844, dpr: 3 } (dpr defaults to 1). */
function parseViewport(raw) {
  const m = /^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?$/.exec(raw);
  if (!m) throw new Error(`--viewport wants WxH or WxH@dpr, got "${raw}"`);
  return { width: Number(m[1]), height: Number(m[2]), dpr: m[3] ? Number(m[3]) : 1 };
}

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
    landmarks: true,
    viewport: VIEWPORT,
    format: 'png',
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
    else if (arg === '--landmarks') opts.landmarks = true;
    else if (arg === '--format' && argv[i + 1]) opts.format = argv[++i] === 'jpeg' ? 'jpeg' : 'png';
    else if (arg === '--viewport' && argv[i + 1]) opts.viewport = parseViewport(argv[++i]);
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

/** DOM visibility, not a guessed transition duration. data-shown=live means the scene drew. */
function entryCoversClear() {
  return [...document.querySelectorAll('.waterline-entry, #waterline-entry-backdrop')].every((el) => {
    const style = getComputedStyle(el);
    return style.display === 'none' || style.visibility === 'hidden' || el.getClientRects().length === 0;
  });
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
      viewport: { width: opts.viewport.width, height: opts.viewport.height },
      deviceScaleFactor: opts.viewport.dpr,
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
      if (opts.landmarks) {
        await page.waitForFunction(
          () => document.documentElement.dataset.landmarks && document.documentElement.dataset.pois,
          null,
          {
            timeout: 20_000,
          },
        );
        const state = await page.evaluate(() => ({
          landmarks: document.documentElement.dataset.landmarks,
          pois: document.documentElement.dataset.pois,
        }));
        if (state.landmarks !== 'ready') errors.push(`landmarks ${state.landmarks}`);
        if (state.pois !== 'ready') errors.push(`pois ${state.pois}`);
      }
      await page.waitForFunction(entryCoversClear, null, { timeout: 20_000 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

      const backend = await page.getAttribute('main.wl', 'data-backend');
      const { drawCalls, triangles, landmarkTris } = await page.evaluate(() => ({
        drawCalls: Number(document.documentElement.dataset.drawCalls ?? 0),
        triangles: Number(document.documentElement.dataset.triangles ?? 0),
        landmarkTris: Number(document.documentElement.dataset.landmarksTris ?? 0),
      }));
      const jpeg = opts.format === 'jpeg';
      const outPath = resolve(opts.outDir, `${preset}.${jpeg ? 'jpg' : 'png'}`);
      const entryOverlayHidden = await page.evaluate(entryCoversClear);
      if (!entryOverlayHidden) throw new Error(`Loading cover still visible before ${preset} capture`);
      await page.screenshot(jpeg ? { path: outPath, type: 'jpeg', quality: 80 } : { path: outPath });
      await page.close();

      results.push({
        preset,
        backend,
        drawCalls,
        triangles,
        landmarkTris,
        entryOverlayHidden,
        file: outPath,
        errors,
      });
      console.log(
        `Captured ${preset} (${backend}, ${drawCalls} draws) -> ${outPath}${errors.length ? ` [${errors.length} errors]` : ''}`,
      );
    }

    await browser.close();

    const manifest = {
      capturedAt: new Date().toISOString(),
      platform: platform(),
      viewport: opts.viewport,
      landmarks: opts.landmarks,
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
