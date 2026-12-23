// Measures every run of text against the pixels actually behind it (textures and paintings included).
// node contrast.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const here = fileURLToPath(new URL('.', import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
let total = 0;
for (const d of ['a', 'b', 'c']) {
  let worst = [99, ''];
  for (const s of ['report', 'log', 'empty', 'chart', 'catch', 'hud', 'load']) {
    await page.goto(`file://${here}${d}.html?s=${s}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      for (const b of document.querySelectorAll('.first [data-arm]')) b.click();
    });
    // The page is shot with its text hidden, so each box holds only what is behind the words.
    const runs = await page.evaluate(() => {
      const out = [];
      const walk = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const e = n.parentElement;
        if (!n.textContent.trim() || !e.checkVisibility() || e.closest('svg')) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const c of range.getClientRects())
          out.push({
            text: n.textContent.trim().slice(0, 30),
            color: getComputedStyle(e).color,
            x: c.x,
            y: c.y + scrollY,
            w: c.width,
            h: c.height,
          });
      }
      return out;
    });
    await page.addStyleTag({
      content:
        '#app *{color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}',
    });
    const png = (await page.screenshot({ fullPage: true })).toString('base64');
    const found = await page.evaluate(
      async ([png, runs]) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + png;
        await img.decode();
        const c = new OffscreenCanvas(img.width, img.height).getContext('2d', { willReadFrequently: true });
        c.drawImage(img, 0, 0);
        const lum = (r, g, b) =>
          [r, g, b]
            .map((v) => v / 255)
            .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
            .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
        return runs
          .map((t) => {
            const x = Math.max(0, Math.round(t.x)),
              y = Math.max(0, Math.round(t.y));
            const w = Math.min(img.width - x, Math.round(t.w)),
              h = Math.min(img.height - y, Math.round(t.h));
            if (w < 2 || h < 2) return null;
            const px = c.getImageData(x, y, w, h).data,
              ls = [];
            for (let i = 0; i < px.length; i += 4) ls.push(lum(px[i], px[i + 1], px[i + 2]));
            ls.sort((a, b) => a - b);
            const f = lum(
              ...t.color
                .match(/[\d.]+/g)
                .slice(0, 3)
                .map(Number),
            );
            // The 10th or 90th percentile of the background, whichever is nearer the text.
            const bg =
              f < ls[ls.length >> 1] ? ls[Math.floor(ls.length * 0.1)] : ls[Math.floor(ls.length * 0.9)];
            return { text: t.text, ratio: (Math.max(f, bg) + 0.05) / (Math.min(f, bg) + 0.05) };
          })
          .filter(Boolean);
      },
      [png, runs],
    );
    for (const r of found) {
      if (r.ratio < worst[0]) worst = [r.ratio, `${s}: ${r.text}`];
      if (r.ratio < 4.5) {
        total++;
        console.log(d, s, r.ratio.toFixed(2), r.text);
      }
    }
  }
  console.log(d, 'lowest', worst[0].toFixed(2), worst[1]);
}
await browser.close();
console.log(total, 'runs under 4.5:1');
