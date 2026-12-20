#!/usr/bin/env node
/**
 * Old vs new trawler (S2-02, #554): the demo build with and without `?trawler=v2`, at the sizes
 * the owner checks. Phone 390x844 portrait in WebKit (iPhone Safari is the primary target),
 * desktop 1440x900 and 1920x1080 in Chromium. Both draw with software WebGL 2 here, so the
 * pictures show the look, and frame times mean nothing. Draw calls come from the `?stats` panel.
 *
 *   node scripts/trawler-shots.mjs [--out /tmp/trawler-shots] [--presets boat-closeup,cove-dusk]
 *
 * Writes PNGs and results.json. With --log-jpeg it also prints each shot as base64 JPEG lines
 * (`SHOT <file> <part> <data>`), so a session that can read job logs but not artifact storage
 * can rebuild the pictures. Evaluation only; removed once the owner picks the model.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from '@playwright/test';
import { ensureDemoBuild } from './ensure-demo-build.mjs';

const WEB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4176;
const BASE = `http://127.0.0.1:${PORT}`;

const SIZES = [
  {
    name: 'phone-390',
    engine: webkit,
    ctx: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  },
  {
    name: 'desktop-1440',
    engine: chromium,
    ctx: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  },
  {
    name: 'desktop-1920',
    engine: chromium,
    ctx: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
  },
];

function parseArgs(argv) {
  const opts = {
    out: '/tmp/trawler-shots',
    presets: ['boat-closeup', 'cove-dusk', 'cove-night'],
    logJpeg: false,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) opts.out = resolve(argv[++i]);
    else if (argv[i] === '--presets' && argv[i + 1]) opts.presets = argv[++i].split(',').filter(Boolean);
    else if (argv[i] === '--log-jpeg') opts.logJpeg = true;
  }
  return opts;
}

async function waitForServer(url, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`no server at ${url}`);
}

async function open(page, qs, variant) {
  await page.goto(`${BASE}/?${qs}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('main.wl[data-shown="live"]', { timeout: 60_000 });
  if (variant === 'new') await page.waitForSelector('[data-trawler="v2"]', { timeout: 60_000 });
  // Let a few frames land (software GL is slow) so the boat and smoke are drawn.
  await page.waitForTimeout(4000);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  mkdirSync(opts.out, { recursive: true });
  await ensureDemoBuild();
  const server = spawn(
    'pnpm',
    [
      'exec',
      'vite',
      'preview',
      '--outDir',
      'dist-demo',
      '--host',
      '127.0.0.1',
      '--port',
      String(PORT),
      '--strictPort',
    ],
    { cwd: WEB_DIR, env: { ...process.env, VITE_DEMO_MODE: 'true' }, stdio: 'ignore' },
  );
  const results = [];
  try {
    await waitForServer(BASE);
    for (const size of SIZES) {
      const args =
        size.engine === chromium
          ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
          : [];
      const browser = await size.engine.launch({ headless: true, args });
      const context = await browser.newContext({ ...size.ctx, reducedMotion: 'no-preference' });
      for (const preset of opts.presets) {
        for (const variant of ['old', 'new']) {
          const page = await context.newPage();
          const errors = [];
          // Playwright's WebKit screenshot injects a <style> that the app's CSP refuses; that console
          // error belongs to the harness, so errors are only counted outside the screenshot calls.
          let shooting = false;
          page.on('pageerror', (e) => errors.push(e.message));
          page.on('console', (m) => {
            if (shooting) return;
            if (m.type() === 'error' || (m.type() === 'warning' && /trawler/i.test(m.text())))
              errors.push(m.text());
          });
          const qs = new URLSearchParams({ lookdev: preset, t: '12', renderer: 'webgl' });
          if (variant === 'new') qs.set('trawler', 'v2');

          // The `?debug` inspector shows the renderer's draw calls.
          qs.set('debug', '1');
          await open(page, qs, variant);
          const draws = await page
            .evaluate(() => {
              for (const dt of document.querySelectorAll('dt')) {
                if (dt.textContent?.trim() === 'Draws')
                  return Number.parseInt(dt.nextElementSibling?.textContent ?? '', 10);
              }
              return null;
            })
            .catch(() => null);
          qs.delete('debug');
          await open(page, qs, variant);
          const file = join(opts.out, `${size.name}-${preset}-${variant}.png`);
          shooting = true;
          await page.screenshot({ path: file });
          shooting = false;
          if (opts.logJpeg) {
            shooting = true;
            const jpeg = (await page.screenshot({ type: 'jpeg', quality: 72 })).toString('base64');
            shooting = false;
            const name = `${size.name}-${preset}-${variant}.jpg`;
            for (let at = 0, part = 0; at < jpeg.length; at += 8000, part++)
              console.log(`SHOT ${name} ${part} ${jpeg.slice(at, at + 8000)}`);
          }
          const trawler = await page
            .$eval('[data-trawler]', (el) => el.getAttribute('data-trawler'))
            .catch(() => null);
          results.push({ size: size.name, preset, variant, draws, trawler, file, errors });
          console.log(
            `${size.name} ${preset} ${variant}: draws ${draws}, trawler ${trawler ?? 'procedural'}${errors.length ? `, ${errors.length} errors` : ''}`,
          );
          for (const e of errors) console.log(`  error: ${e.slice(0, 300)}`);
          await page.close();
        }
      }
      await browser.close();
    }
  } finally {
    server.kill('SIGTERM');
  }
  writeFileSync(join(opts.out, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  if (results.some((r) => r.errors.length > 0 || (r.variant === 'new' && r.trawler !== 'v2')))
    process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
