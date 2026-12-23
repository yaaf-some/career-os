// Shoots every screen of every design and checks text size, targets and sideways overflow.
// node shot.mjs <outdir>

import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const out = process.argv[2],
  here = fileURLToPath(new URL('.', import.meta.url));
const designs = (process.argv[3] || 'a,b,c').split(',');
const screens = ['report', 'log', 'empty', 'chart', 'catch', 'hud', 'load'];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const problems = [];
for (const [w, h, t, tag] of [
  [390, 844, 1, 'phone'],
  [390, 844, 2, 'double'],
  [1440, 900, 1, 'w1440'],
  [1920, 1080, 1, 'w1920'],
]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('requestfailed', (r) => problems.push('failed ' + r.url()));
  for (const d of designs)
    for (const s of screens) {
      await page.goto(`file://${here}${d}.html?s=${s}&t=${t}`);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);
      const bad = await page.evaluate(() => {
        const r = [];
        if (document.documentElement.scrollWidth > innerWidth + 1)
          r.push('overflow ' + document.documentElement.scrollWidth);
        for (const e of document.querySelectorAll('#app *')) {
          const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
          if (own && e.checkVisibility() && parseFloat(getComputedStyle(e).fontSize) < 16)
            r.push('small ' + e.textContent.slice(0, 30));
        }
        for (const b of document.querySelectorAll('button')) {
          if (!b.checkVisibility()) continue;
          const c = b.getBoundingClientRect();
          if (c.width < 44 || c.height < 44) r.push(`target ${b.textContent.trim()} ${c.width}x${c.height}`);
          if (c.left < -1 || c.right > innerWidth + 1)
            r.push('offscreen ' + b.textContent.trim().slice(0, 30));
        }
        const hud = [...document.querySelectorAll('.hud button')].map((b) => [
          b.textContent,
          b.getBoundingClientRect(),
        ]);
        for (const [i, [n, x]] of hud.entries())
          for (const [m, y] of hud.slice(i + 1))
            if (x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom)
              r.push(`overlap ${n}/${m}`);
        return r;
      });
      problems.push(...bad.map((b) => `${d} ${s} ${tag}: ${b}`));
      await page.screenshot({ path: `${out}/${d}-${s}-${tag}.png` });
      if (tag === 'phone' && s === 'report')
        await page.screenshot({ path: `${out}/${d}-${s}-full.png`, fullPage: true });
    }
  await page.close();
}
await browser.close();
writeFileSync(`${out}/problems.txt`, problems.join('\n'));
console.log(problems.length, 'problems\n' + problems.slice(0, 40).join('\n'));
