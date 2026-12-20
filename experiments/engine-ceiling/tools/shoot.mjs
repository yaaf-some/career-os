// CI runner: opens each engine's page in Chromium (WebGPU and WebGL 2, both on SwiftShader) and
// WebKit, takes pictures of the harbour and the deck walk, runs ?bench=1 and writes the JSON.
// Usage: node shoot.mjs <baseUrl> <outDir> [tier] [bench phases]
// Frame times here are SOFTWARE rendering on a CI runner: they compare the engines' CPU and
// shader cost on equal footing, not what an iPhone or a Mac will do.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, webkit } from '@playwright/test';

const [base, outDir, tier = 'mid', phases = 'bay,walk,scale'] = process.argv.slice(2);
if (!base || !outDir) {
  console.error('usage: node shoot.mjs <baseUrl> <outDir> [tier] [phases]');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const baseHost = new URL(base).host;

const COMMON = ['--ignore-gpu-blocklist', '--enable-precise-memory-info'];
const SWIFTSHADER = [...COMMON, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const RUNS = [
  {
    // Full Chromium in new headless mode, Vulkan on SwiftShader, so a WebGPU canvas reaches the
    // screenshot (the headless shell leaves it white).
    name: 'chromium-webgpu',
    type: chromium,
    channel: 'chromium',
    smokeOnly: true,
    args: [
      ...COMMON,
      '--enable-unsafe-webgpu',
      '--enable-unsafe-swiftshader',
      '--enable-features=Vulkan',
      '--use-angle=vulkan',
      '--use-vulkan=swiftshader',
      '--use-webgpu-adapter=swiftshader',
      '--disable-vulkan-surface',
    ],
    query: '',
  },
  { name: 'chromium-webgl2', type: chromium, args: SWIFTSHADER, query: '&webgl=1' },
  { name: 'webkit', type: webkit, args: [], query: '' },
];
const ENGINES = ['three', 'babylon', 'lite'];
const VIEWS = [
  { name: 'phone', width: 393, height: 852, scale: 1 },
  { name: 'desktop', width: 1280, height: 720, scale: 1 },
];

const results = [];
let failed = false;

async function open(browser, url, viewport, log) {
  const ctx = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.scale,
  });
  const page = await ctx.newPage();
  // Software rendering can take seconds per frame, and a screenshot waits for one.
  page.setDefaultTimeout(120_000);
  // Errors with an empty message (GPU validation, rejected promises) still say what they are.
  await page.addInitScript(() => {
    const describe = (x) => {
      if (!x) return String(x);
      const parts = [x.name, x.message, x.constructor?.name, x.stack].filter(Boolean);
      return parts.length ? parts.join(' | ') : JSON.stringify(x);
    };
    addEventListener('error', (e) => console.error('WL_UNCAUGHT', describe(e.error) || e.message));
    addEventListener('unhandledrejection', (e) => console.error('WL_REJECTION', describe(e.reason)));
  });
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || m.type() === 'warning' || t.startsWith('WL_'))
      log.console.push(`[${m.type()}] ${t.slice(0, 600)}`);
  });
  page.on('pageerror', (e) => log.console.push(`[pageerror] ${String(e?.stack ?? e).slice(0, 800)}`));
  page.on('request', (r) => {
    const h = new URL(r.url()).host;
    if (h === baseHost && /\/assets\//.test(r.url()))
      log.fetched.add(r.url().split('/assets/')[1].split('?')[0]);
    if (h && h !== baseHost && !r.url().startsWith('data:') && !r.url().startsWith('blob:'))
      log.external.push(r.url());
  });
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
  await page.waitForFunction(
    () => window.wlLoad || document.getElementById('out')?.textContent?.includes('failed'),
    null,
    { timeout: 180_000 },
  );
  log.readyMs = Date.now() - t0;
  const failText = await page.evaluate(() =>
    window.wlLoad ? null : document.getElementById('out')?.textContent,
  );
  if (failText) throw new Error(failText);
  return { ctx, page };
}

for (const run of RUNS) {
  let browser;
  try {
    browser = await run.type.launch(
      run.channel ? { channel: run.channel, args: run.args } : { args: run.args },
    );
  } catch (e) {
    console.log(`WL_SKIP ${run.name}: ${e.message.split('\n')[0]}`);
    continue;
  }
  for (const engine of ENGINES) {
    const log = {
      run: run.name,
      engine,
      console: [],
      external: [],
      fetched: new Set(),
      shots: [],
      bench: null,
      error: null,
    };
    try {
      if (engine === 'lite') {
        // Size probe only: one picture, no bench, and only where WebGPU exists.
        if (run.name !== 'chromium-webgpu') continue;
        const { ctx, page } = await open(browser, `${base}/lite.html`, VIEWS[1], log);
        await page.waitForTimeout(4000);
        const file = join(outDir, `${run.name}-lite-desktop-orbit.jpg`);
        await page.screenshot({ path: file, type: 'jpeg', quality: 78 });
        log.shots.push(file);
        log.load = await page.evaluate(() => window.wlLoad);
        await ctx.close();
        results.push({ ...log, fetched: [...log.fetched].sort() });
        console.log(`WL_RESULT ${run.name} lite backend=${log.load?.backend} ready=${log.readyMs}ms`);
        for (const line of log.console.slice(0, 40)) console.log(`  ${line}`);
        continue;
      }
      for (const view of VIEWS) {
        for (const start of ['orbit', 'walk']) {
          const url = `${base}/${engine}.html?tier=${tier}&adaptive=0&start=${start}${run.query}`;
          const { ctx, page } = await open(browser, url, view, log);
          await page.waitForTimeout(start === 'walk' ? 3000 : 5000);
          const file = join(outDir, `${run.name}-${engine}-${view.name}-${start}.jpg`);
          await page.screenshot({ path: file, type: 'jpeg', quality: 78 });
          log.shots.push(file);
          log.load = await page.evaluate(() => window.wlLoad);
          await ctx.close();
        }
      }
      const { ctx, page } = await open(
        browser,
        `${base}/${engine}.html?tier=${tier}&bench=1&phases=${phases}${run.query}`,
        VIEWS[1],
        log,
      );
      await page.waitForFunction(() => window.wlBench, null, { timeout: 600_000, polling: 1000 });
      log.bench = await page.evaluate(() => window.wlBench);
      // The bench numbers are in hand; the closing picture is a courtesy. On the software renderer
      // the end of the scale flight can take several seconds a frame, so a timeout here is logged
      // as a warning instead of failing the run.
      try {
        await page.screenshot({
          path: join(outDir, `${run.name}-${engine}-bench-end.jpg`),
          type: 'jpeg',
          quality: 70,
        });
      } catch (e) {
        console.log(
          `WL_WARN ${run.name} ${engine}: no bench-end picture (${String(e?.message ?? e).split('\n')[0]})`,
        );
      }
      await ctx.close();
    } catch (e) {
      log.error = String(e?.message ?? e).slice(0, 1200);
      // SwiftShader's WebGPU drops its device on hosted runners, so that run is a smoke check only;
      // WebGPU numbers come from real hardware (Mac Safari, iPhone).
      if (!run.smokeOnly) failed = true;
    }
    const cdn = log.external.filter((u) => /babylonjs\.com|unpkg|jsdelivr|cdnjs/.test(u));
    console.log(
      `WL_RESULT ${run.name} ${engine} backend=${log.bench?.backend ?? log.load?.backend ?? '?'} ready=${log.readyMs}ms external=${log.external.length} cdn=${cdn.length} error=${log.error ? 'yes' : 'no'}`,
    );
    for (const line of log.console.slice(0, 40)) console.log(`  ${line}`);
    if (log.error) console.log(`  ERROR ${log.error}`);
    if (cdn.length) console.log(`  CDN ${cdn.join(' ')}`);
    if (log.bench) console.log(`WL_BENCH_JSON ${JSON.stringify({ run: run.name, ...log.bench })}`);
    results.push({ ...log, fetched: [...log.fetched].sort() });
  }
  await browser.close();
}

writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2));
console.log(`WL_DONE runs=${results.length} failed=${failed}`);
process.exit(failed ? 1 : 0);
