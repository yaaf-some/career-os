// The sheets the owner picks from. node sheets.mjs <outdir>

import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const out = process.argv[2],
  here = fileURLToPath(new URL('.', import.meta.url));
mkdirSync(out, { recursive: true });
const DESIGNS = {
  a: [
    'A · The Harbour Ledger',
    'The harbour master writes down every boat and cargo. This is the book on the Wheelhouse desk.',
  ],
  b: [
    'B · The Skipper’s Scraps',
    'The last skipper typed and pencilled on whatever was dry, and pinned it up. Bound books rot out here.',
  ],
  c: [
    'C · Slate and Brass',
    'The signal keeper chalks and engraves the harbour board, because paper does not last in salt air.',
  ],
};
const browser = await chromium.launch();
const phone = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  reducedMotion: 'reduce',
});
const shot = async (d, s, after) => {
  await phone.goto(`file://${here}${d}.html?s=${s}`);
  await phone.evaluate(() => document.fonts.ready);
  if (after) await phone.evaluate(after);
  await phone.waitForTimeout(400);
  return (
    'data:image/jpeg;base64,' + (await phone.screenshot({ type: 'jpeg', quality: 92 })).toString('base64')
  );
};
const armed = () => {
  document.querySelector('[data-arm]').click();
  scrollTo(0, document.body.scrollHeight);
};
const sheet = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2 });
const save = async (name, body) => {
  await sheet.setContent(`<style>body{margin:0;padding:24px;background:#111;color:#eee;font:20px/1.4 system-ui,sans-serif;width:max-content}
  h1{font-size:34px;margin:0 0 6px}h2{font-size:26px;margin:0}p{margin:6px 0 0;color:#c9c9c9}.row{display:flex;gap:20px;margin-top:20px}
  figure{margin:0;width:390px}img{width:390px;display:block;border-radius:10px;border:1px solid #444}figcaption{margin-top:8px;color:#ddd}</style>${body}`);
  await sheet.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 88, fullPage: true });
};
const fig = (src, cap) => `<figure><img src="${src}"><figcaption>${cap}</figcaption></figure>`;
const row = async (items) => `<div class="row">${items.join('')}</div>`;

const report = [],
  load = [];
for (const [d, [name]] of Object.entries(DESIGNS)) {
  report.push(fig(await shot(d, 'report'), name));
  load.push(fig(await shot(d, 'load'), name));
}
await save(
  '1-compare',
  `<h1>Three designs for the notes and loading screen</h1><p>Top: a job report as it opens. Bottom: loading. Made-up jobs. Zoom to read.</p>${await row(report)}${await row(load)}`,
);

for (const [d, [name, who]] of Object.entries(DESIGNS)) {
  const first = [
    fig(await shot(d, 'report'), 'Job report'),
    fig(await shot(d, 'report', () => scrollTo(0, innerHeight * 0.9)), 'Scrolled'),
    fig(await shot(d, 'report', armed), 'Delete, after the first tap'),
  ];
  const second = [
    fig(await shot(d, 'log'), 'Logbook with ten jobs'),
    fig(await shot(d, 'empty'), 'Logbook with none'),
    fig(await shot(d, 'chart'), 'Chart'),
  ];
  const third = [
    fig(await shot(d, 'catch'), 'Catch seen at sea'),
    fig(await shot(d, 'hud'), 'Buttons at sea'),
    fig(await shot(d, 'load'), 'Loading'),
  ];
  await save(
    `${{ a: 2, b: 3, c: 4 }[d]}-design-${d}`,
    `<h1>${name}</h1><p style="max-width:1200px">${who}</p>${await row(first)}${await row(second)}${await row(third)}`,
  );
}
await browser.close();
