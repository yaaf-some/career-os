// WebKit flow test for proto6 on two iPhone sizes.
import { webkit, devices } from 'playwright';
const out = {};
const browser = await webkit.launch();
for (const dev of ['iPhone 15 Pro', 'iPhone 15 Pro Max']) {
  const ctx = await browser.newContext({ ...devices[dev] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const r = {};
  const small = () => page.evaluate(() => [...document.querySelectorAll('button, a, input')].filter((b) => { const x = b.getBoundingClientRect(); return x.width && !b.closest('[hidden]') && (x.height < 44 || x.width < 44) && b.type !== 'checkbox'; }).map((b) => (b.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 30)));
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await page.goto('http://localhost:8772/index.html');
  await page.waitForTimeout(400);
  r.home = await page.textContent('h1');
  r.homeSmall = await small(); r.homeOverflow = await overflow();
  if (dev === 'iPhone 15 Pro') await page.screenshot({ path: 'refs/p6-today.png' });
  // accent switch via the You sheet
  await page.tap('[data-you]'); await page.waitForTimeout(500);
  await page.tap('[data-accent="violet"]'); await page.waitForTimeout(200);
  r.accent = await page.evaluate(() => localStorage.getItem('accent'));
  if (dev === 'iPhone 15 Pro') await page.screenshot({ path: 'refs/p6-you.png' });
  await page.tap('[data-close]'); await page.waitForTimeout(500);
  // session
  await page.tap('[data-start]'); await page.waitForTimeout(500);
  r.card1 = await page.textContent('.card h1');
  r.sessSmall = await small(); r.sessOverflow = await overflow();
  const sb = await (await page.$('.strip.big')).boundingBox();
  await page.mouse.move(sb.x + 5, sb.y + sb.height - 10); await page.mouse.down();
  for (let x = 5; x <= sb.width * 0.65; x += 12) await page.mouse.move(sb.x + x, sb.y + sb.height - 10);
  r.scrubMid = await page.$$eval('[data-req]', (b) => b.findIndex((x) => x.getAttribute('aria-pressed') === 'true'));
  r.scrubClass = await page.$eval('.strip.big', (s) => s.classList.contains('scrub'));
  await page.mouse.up();
  r.scrubKept = await page.$$eval('[data-req]', (b) => b.findIndex((x) => x.getAttribute('aria-pressed') === 'true'));
  await page.waitForTimeout(400);
  if (dev === 'iPhone 15 Pro') await page.screenshot({ path: 'refs/p6-scrub.png' });
  await page.tap('[data-req="6"]'); r.read = (await page.textContent('#read')).slice(0, 40);
  if (dev === 'iPhone 15 Pro') await page.screenshot({ path: 'refs/p6-decide.png' });
  await page.tap('[data-act="pursue"]'); await page.waitForTimeout(900);
  r.card2 = await page.textContent('.card h1');
  await page.tap('[data-undo]'); await page.waitForTimeout(400);
  r.afterUndo = await page.textContent('.card h1');
  await page.tap('[data-act="pursue"]'); await page.waitForTimeout(900);
  await page.tap('[data-act="pass"]'); await page.waitForTimeout(500);
  r.card3 = await page.textContent('.card h1');
  r.holdDisabled = await page.$eval('[data-hold]', (b) => b.disabled);
  for (const t of await page.$$('[data-conf]')) { await t.tap(); await page.waitForTimeout(100); }
  r.holdEnabled = !(await page.$eval('[data-hold]', (b) => b.disabled));
  if (dev === 'iPhone 15 Pro') await page.screenshot({ path: 'refs/p6-send.png' });
  const hb = await page.$('[data-hold]'); const box = await hb.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.waitForTimeout(800); await page.mouse.up();
  await page.waitForTimeout(300);
  r.flood = !!(await page.$('.flood'));
  if (dev === 'iPhone 15 Pro') await page.screenshot({ path: 'refs/p6-sent.png' });
  await page.waitForTimeout(1500);
  r.card4 = await page.textContent('.card h1');
  await page.tap('[data-act="nudge"]'); await page.waitForTimeout(800);
  r.finish = await page.textContent('h1');
  r.stats = await page.$$eval('.stats b', (b) => b.map((x) => x.textContent).join(','));
  if (dev === 'iPhone 15 Pro') await page.screenshot({ path: 'refs/p6-finish.png' });
  await page.tap('[data-leave]'); await page.waitForTimeout(400);
  r.homeAfter = await page.textContent('h1');
  // board and a row sheet, backdrop tap closes
  await page.goto('http://localhost:8772/index.html#search'); await page.waitForTimeout(400);
  r.boardRows = await page.$$eval('.board .row', (x) => x.length);
  r.boardSmall = await small();
  if (dev === 'iPhone 15 Pro') await page.screenshot({ path: 'refs/p6-board.png' });
  await page.tap('.board .row'); await page.waitForTimeout(500);
  r.rowSheet = await page.textContent('#sheet h2');
  await page.mouse.click(20, 20); await page.waitForTimeout(500);
  r.backdropClosed = !(await page.$eval('#sheet', (d) => d.open));
  r.accentKept = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  r.errors = errors;
  out[dev] = r;
  await ctx.close();
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
