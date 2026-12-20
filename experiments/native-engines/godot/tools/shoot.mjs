// Loads the web export in headless Chromium (SwiftShader WebGL 2) and WebKit, waits for
// the scene to render a number of frames, saves a JPEG of each and prints the scene's own
// window.wlStats plus any console errors. CI only: software rendering says whether the
// build runs and how it looks, not how fast it is on a phone.
// Usage: node shoot.mjs <url> <out-dir> <frames>
import { chromium, webkit } from '@playwright/test';

const [, , url, outDir, framesArg] = process.argv;
const frames = Number(framesArg || 300);

const runs = [
  {
    name: 'chromium-portrait',
    type: chromium,
    size: { width: 393, height: 852 },
    launch: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  {
    name: 'chromium-landscape',
    type: chromium,
    size: { width: 1280, height: 720 },
    launch: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  { name: 'webkit-portrait', type: webkit, size: { width: 393, height: 852 }, launch: {} },
];

let failed = false;
for (const run of runs) {
  const browser = await run.type.launch(run.launch);
  const ctx = await browser.newContext({ viewport: run.size, deviceScaleFactor: 1, hasTouch: true });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'load' });
  try {
    await page.waitForFunction((n) => window.wlStats && window.wlStats.frames >= n, frames, {
      timeout: 240000,
      polling: 1000,
    });
  } catch (e) {
    logs.push(`timeout: no ${frames} frames within 240 s`);
    failed = true;
  }
  const stats = await page.evaluate(() => window.wlStats || null);
  await page.screenshot({ path: `${outDir}/${run.name}.jpg`, type: 'jpeg', quality: 80 });
  console.log(`WL_WEB ${run.name} wall_ms=${Date.now() - t0} stats=${JSON.stringify(stats)}`);
  for (const l of logs.slice(0, 60)) console.log(`WL_CONSOLE ${run.name} ${l}`);
  await browser.close();
}
process.exit(failed ? 1 : 0);
