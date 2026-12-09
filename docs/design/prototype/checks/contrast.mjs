// Contrast check for every accent: button ink on the fill, and the text tone on the white ground.
import { webkit } from 'playwright';
const browser = await webkit.launch();
const page = await browser.newPage();
await page.goto('http://localhost:8772/index.html');
const res = await page.evaluate(() => {
  const cs = getComputedStyle(document.documentElement);
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = (v) => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const lum = (p) => { const [r, g, b] = p.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((m, n) => n - m); return +((x + 0.05) / (y + 0.05)).toFixed(2); };
  const v = (n) => cs.getPropertyValue('--' + n).trim();
  const resolve = (n) => { const x = v(n); const m = x.match(/^var\(--(.+)\)$/); return m ? v(m[1]) : x; };
  return ['cobalt', 'violet', 'emerald', 'tangerine', 'chartreuse', 'sky', 'red', 'rose', 'teal', 'gold', 'plum', 'graphite'].map((a) => [a, ratio(resolve(a + '-on'), v(a)), ratio(v(a + '-text'), v('ground'))]);
});
for (const r of res) console.log(r.join('\t'), r[1] < 4.5 || r[2] < 4.5 ? 'LOW' : '');
await browser.close();
