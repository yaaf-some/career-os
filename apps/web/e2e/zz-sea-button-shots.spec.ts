import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

// TEMPORARY: prints comparison pictures of the sea-button takes to the job log. Remove before merge.
test('sea button takes are pictured in iPhone WebKit', async ({ browser }, testInfo) => {
  if (testInfo.project.name !== 'iPhone 17 Pro') return;
  const page0 = pathToFileURL(resolve(process.cwd(), '../../docs/design/notes-menus/b-sea.html')).href;
  const takes = [
    ['now', 'Now'],
    ['iron', 'A · Iron and brass'],
    ['planks', 'B · Wheelhouse planks'],
    ['scraps', 'C · Torn scraps'],
  ] as const;
  const problems: string[] = [];
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
  });
  const phone = await context.newPage();
  const data = (b: Buffer) => `data:image/png;base64,${b.toString('base64')}`;
  const full: string[] = [];
  const rows: string[] = [];
  for (const [take, name] of takes) {
    const near: string[] = [];
    for (const down of [0, 1]) {
      await phone.goto(`${page0}?take=${take}&down=${down}`);
      await phone.evaluate(() => document.fonts.ready);
      await phone.waitForTimeout(700);
      problems.push(
        ...(await phone.evaluate((tag) => {
          const out: string[] = [];
          const boxes = [...document.querySelectorAll('.hud button')].map(
            (b) => [b.textContent ?? '', b.getBoundingClientRect()] as const,
          );
          for (const [i, [n, a]] of boxes.entries()) {
            if (a.width < 44 || a.height < 44) out.push(`${tag} small target ${n}`);
            if (a.left < 0 || a.right > innerWidth) out.push(`${tag} offscreen ${n}`);
            for (const [m, b] of boxes.slice(i + 1))
              if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
                out.push(`${tag} overlap ${n}/${m}`);
          }
          return out;
        }, `${take} down=${down}`)),
      );
      if (!down) {
        // Contrast of each label against the pixels behind it, with the label hidden for the shot.
        const runs = await phone.evaluate(() =>
          [...document.querySelectorAll('.hud button')].map((b) => {
            const range = document.createRange();
            range.selectNodeContents(b);
            const r = range.getBoundingClientRect();
            const el = b.querySelector('span') ?? b;
            return {
              text: b.textContent ?? '',
              color: getComputedStyle(el).color,
              x: r.x,
              y: r.y,
              w: r.width,
              h: r.height,
            };
          }),
        );
        const hide = await phone.addStyleTag({
          content: '.hud button,.hud button span{color:transparent!important;text-shadow:none!important}',
        });
        const bare = (await phone.screenshot({ scale: 'css' })).toString('base64');
        const ratios = await phone.evaluate(
          async ([png, list]) => {
            const img = new Image();
            img.src = `data:image/png;base64,${png}`;
            await img.decode();
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const c = canvas.getContext('2d') as CanvasRenderingContext2D;
            c.drawImage(img, 0, 0);
            const lum = (rgb: number[]) =>
              rgb
                .map((v) => v / 255)
                .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
                .reduce((a, v, i) => a + v * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
            return list.map((t) => {
              const px = c.getImageData(
                Math.round(t.x),
                Math.round(t.y),
                Math.round(t.w),
                Math.round(t.h),
              ).data;
              const ls: number[] = [];
              for (let i = 0; i < px.length; i += 4)
                ls.push(lum([px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0]));
              ls.sort((a, b) => a - b);
              const f = lum((t.color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number));
              const median = ls[ls.length >> 1] ?? 0;
              const bg = ls[Math.floor(ls.length * (f < median ? 0.1 : 0.9))] ?? 0;
              return `${t.text} ${((Math.max(f, bg) + 0.05) / (Math.min(f, bg) + 0.05)).toFixed(2)}`;
            });
          },
          [bare, runs] as const,
        );
        console.log(`WL_CONTRAST ${take} ${ratios.join(' | ')}`);
        await hide.evaluate((node) => (node as HTMLElement).remove());
      }
      if (!down)
        full.push(
          `<figure><img src="${data(await phone.screenshot())}"><figcaption>${name}</figcaption></figure>`,
        );
      if (!down) {
        const shot = await phone.screenshot({ type: 'jpeg', quality: 80 });
        console.log(
          `WL_B64_BEGIN sea-buttons-${take}.jpg\n${shot.toString('base64')}\nWL_B64_END sea-buttons-${take}.jpg`,
        );
      }
      const bottom = await phone.screenshot({ clip: { x: 0, y: 650, width: 390, height: 194 } });
      const top = await phone.screenshot({ clip: { x: 0, y: 0, width: 390, height: 92 } });
      near.push(
        `<figure><img src="${data(top)}"><img src="${data(bottom)}"><figcaption>${name} · ${down ? 'pressed' : 'resting'}</figcaption></figure>`,
      );
    }
    rows.push(`<div class="row">${near.join('')}</div>`);
  }
  const sheet = await context.newPage();
  const save = async (name: string, width: number, body: string) => {
    await sheet.setViewportSize({ width, height: 800 });
    await sheet.setContent(
      `<style>body{margin:0;padding:20px;background:#111;color:#eee;font:19px/1.4 system-ui,sans-serif}
      .row{display:flex;gap:18px;margin-bottom:18px}figure{margin:0;width:390px}img{width:390px;display:block}figcaption{margin-top:8px}</style>${body}`,
    );
    await sheet.waitForTimeout(400);
    const jpg = await sheet.screenshot({
      type: 'jpeg',
      quality: 82,
      fullPage: true,
      scale: width > 1000 ? 'css' : 'device',
    });
    console.log(`WL_B64_BEGIN ${name}\n${jpg.toString('base64')}\nWL_B64_END ${name}`);
  };
  await save('sea-buttons-compare.jpg', 1654, `<div class="row">${full.join('')}</div>`);
  await save('sea-buttons-pressed.jpg', 838, rows.join(''));
  console.log(`WL_PROBLEMS ${JSON.stringify(problems)}`);
  await context.close();
  expect(problems).toEqual([]);
});
