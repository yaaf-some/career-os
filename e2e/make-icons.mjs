// Draws the PNG app icons from web/public/icon.svg with Google Chrome (puppeteer-core).
// Run after changing the SVG: `node e2e/make-icons.mjs` (needs `npm ci` in e2e/).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const dir = new URL('../web/public/', import.meta.url);
const svg = readFileSync(new URL('icon.svg', dir), 'utf8');

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  ].filter(Boolean);
  for (const p of candidates) {
    if (p && existsSync(p)) return p;
  }
  throw new Error('Google Chrome binary not found; set CHROME_PATH');
}

// iOS and Android cut their own shapes, so those icons need square corners.
// A maskable icon also keeps its mark inside the middle 80% circle.
const ICONS = [
  { file: 'icon-192.png', size: 192, square: false, scale: 1 },
  { file: 'icon-512.png', size: 512, square: false, scale: 1 },
  { file: 'apple-touch-icon.png', size: 180, square: true, scale: 1 },
  { file: 'icon-maskable-512.png', size: 512, square: true, scale: 0.84 },
];

const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--no-first-run', '--no-default-browser-check'],
});
try {
  const page = await browser.newPage();
  for (const { file, size, square, scale } of ICONS) {
    let art = square ? svg.replace('rx="15"', 'rx="0"') : svg;
    art = art.replace(
      '<g id="mark">',
      `<g id="mark" transform="translate(32 32) scale(${scale}) translate(-32 -32)">`,
    );
    await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${art}`,
    );
    writeFileSync(new URL(file, dir), await page.screenshot({ omitBackground: true }));
  }
} finally {
  await browser.close();
}
