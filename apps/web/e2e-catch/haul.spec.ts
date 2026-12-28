import { readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import type * as Fixture from '../../worker/test/grounded-fixture';

async function menu(page: Page, action: string) {
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: action, exact: true })
    .press('Enter');
}
async function selectHaulKeyboard(page: Page, slot: number) {
  const target = page.locator(`[data-haul-slot="${slot}"]`);
  await expect(target).not.toHaveAttribute('aria-disabled', 'true');
  await target.press('Enter');
}
async function boot(page: Page, renderer = 'webgl') {
  await page.goto('/?debug=1&renderer=' + renderer);
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await expect(page.locator('main.wl')).toHaveAttribute('data-dock', 'true');
  if (await page.getByRole('button', { name: 'Hide diagnostics' }).isVisible())
    await page.getByRole('button', { name: 'Hide diagnostics' }).click();
}
async function sailAndCatch(page: Page) {
  await menu(page, 'Chart');
  await page
    .getByRole('dialog', { name: 'Your chart' })
    .getByRole('button', { name: 'Boat', exact: true })
    .press('Enter');
  await expect(page.locator('main.wl')).not.toHaveAttribute('data-dock', 'true');
  const target = page.locator('.wl-fish-spot[data-slot="0"]');
  await expect(target).toBeVisible({ timeout: 60000 });
  await target.press('Enter');
  const note = page.getByRole('dialog');
  await expect(note.getByRole('button', { name: 'Stow aboard' })).toBeEnabled();
  return note;
}
async function setup(page: Page, origin: string) {
  const fixture = (await import(
    new URL('../../worker/dist/grounded-fixture.js', import.meta.url).href
  )) as typeof Fixture;
  const data = await fixture.seedGrounded();
  const errors: string[] = [];
  const requests: { id: string; request: string; generation: number }[] = [];
  let failStows = 0;
  let failResolves = 0;
  let lostAcks = 0;
  const wire = async (context: BrowserContext) =>
    context.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) {
        await route.abort();
        return;
      }
      if (!url.pathname.startsWith('/api/')) {
        await route.continue();
        return;
      }
      expect(req.headers()['x-careeros-client']).toBe('web');
      const stow = req.method() === 'POST' && /^\/api\/catch-box\/[^/]+$/.test(url.pathname);
      if (stow) {
        const body = JSON.parse(req.postData() ?? '{}');
        requests.push({
          id: url.pathname.split('/').pop() ?? '',
          request: body.request,
          generation: body.generation,
        });
        if (failStows > 0) {
          failStows--;
          await route.abort('failed');
          return;
        }
      }
      if (
        failResolves > 0 &&
        req.method() === 'POST' &&
        /^\/api\/catch-box\/[^/]+\/resolve$/.test(url.pathname)
      ) {
        failResolves--;
        await route.abort('failed');
        return;
      }
      const result = await data.worker.call(
        req.method(),
        url.pathname + url.search,
        req.postData() ?? undefined,
      );
      if (stow && lostAcks > 0) {
        lostAcks--;
        await route.abort('failed');
        return;
      }
      await route.fulfill({ status: result.status, json: result.json });
    });
  await wire(page.context());
  page.on('pageerror', (e) => errors.push(e.message));
  const box = async () => (await data.worker.get('/api/catch-box')).json;
  const seed = async (i: number, score: number) => {
    const result = await data.worker.post('/api/jobs', {
      url: `https://example.com/catch-extra-${i}`,
      title: 'Fixture extra role ' + i,
      company: 'Fixture Wharf ' + i,
      description: 'Synthetic posting',
      addAnyway: true,
    });
    expect(result.status).toBe(201);
    const id: string = result.json.job.id;
    await data.db.prepare('UPDATE jobs SET fit_score=? WHERE id=?').bind(score, id).run();
    return id;
  };
  return {
    ...data,
    fixture,
    errors,
    requests,
    wire,
    box,
    seed,
    failNext: () => {
      failStows++;
    },
    loseNext: () => {
      lostAcks++;
    },
    failResolve: () => {
      failResolves++;
    },
  };
}

test('optional stow, failed request and lost acknowledgement, physical return, reload and same-ID report/draft', async ({
  page,
  browser,
  baseURL,
}, info) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  const { TITLE, EMPLOYER, FACT, WHY, CLOSING } = f.fixture;
  await boot(page, info.project.name.startsWith('Desktop') ? 'auto' : 'webgl');
  console.log(
    'Actual renderer:',
    info.project.name,
    await page.locator('main.wl').getAttribute('data-backend'),
  );
  const canvas = await page.locator('.wl-stage canvas').elementHandle();
  await expect(page.locator('[data-station=haul]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await expect(
    page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Haul', exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: 'Board', exact: true })
    .press('Enter');
  const board = page.getByRole('dialog', { name: 'Job board' });
  await board.getByRole('button', { name: new RegExp(TITLE + '.*' + EMPLOYER) }).press('Enter');
  await expect(board.getByRole('region', { name: 'Whether to apply' })).toContainText(FACT);
  await board.getByRole('button', { name: 'Back to the board' }).press('Enter');
  await board.getByRole('button', { name: 'Close the board' }).press('Enter');
  const note = await sailAndCatch(page);
  await expect(note.locator('.w-note-org')).toHaveText(EMPLOYER);
  await expect(note.getByRole('button', { name: 'Read the posting' })).toBeEnabled();
  await expect(note.getByRole('button', { name: 'Keep it in the logbook' })).toBeVisible();
  await expect(note.getByRole('button', { name: 'Let it go' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('optional-wet-note.png'), scale: 'css' });
  f.failNext();
  await note.getByRole('button', { name: 'Stow aboard' }).press('Enter');
  await expect(note.getByRole('alert')).toBeVisible();
  expect((await f.box()).ids).toEqual([]);
  f.loseNext();
  await note.getByRole('button', { name: 'Stow aboard' }).press('Enter');
  await expect.poll(async () => (await f.box()).ids).toEqual([f.picked]);
  await expect(note.getByRole('button', { name: 'Stow aboard' })).toBeEnabled();
  const occurrence = (await f.box()).catches[0].occurrence;
  await note.getByRole('button', { name: 'Stow aboard' }).press('Enter');
  await expect(note).toBeHidden();
  expect(f.requests.map((r) => r.request)).toEqual([occurrence, occurrence, occurrence]);
  expect(new Set(f.requests.map((r) => r.generation)).size).toBe(1);
  expect((await f.box()).catches).toEqual([{ jobId: f.picked, occurrence }]);
  expect((await f.worker.get('/api/tracker')).json.entries).toEqual([]);
  // Direct Inventory independent of the held occurrence: still browse real roles.
  await menu(page, 'Inventory');
  await expect(
    page
      .getByRole('dialog', { name: 'Inventory' })
      .getByRole('button', { name: new RegExp(TITLE + '.*' + EMPLOYER) }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close the inventory' }).press('Enter');
  await menu(page, 'Wheelhouse');
  await expect(page.locator('main.wl')).toHaveAttribute('data-dock', 'true', { timeout: 60000 });
  await expect(page.locator('.wl-stage')).toHaveAttribute('data-wharf', 'shared');
  expect(await canvas.evaluate((el) => el === document.querySelector('.wl-stage canvas'))).toBe(true);
  const station = page.locator('[data-station=haul]');
  await expect(station).toHaveAttribute('aria-label', 'Haul, 1 catch');
  for (let i = 0; i < 7 && !(await station.isVisible()); i++) await page.keyboard.press('ArrowRight');
  await expect(station).toBeVisible();
  await page.screenshot({ path: info.outputPath('real-haul-station.png'), scale: 'css' });
  await station.press('Enter');
  await selectHaulKeyboard(page, 0);
  await expect(page.getByRole('dialog').locator('.w-note-org')).toHaveText(EMPLOYER);
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Stow aboard' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close the haul note' }).press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.reload();
  await expect(page.locator('[data-station=haul]')).toHaveAttribute('aria-label', 'Haul, 1 catch', {
    timeout: 60000,
  });
  const other = await browser.newContext({
    baseURL,
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  try {
    await f.wire(other);
    const p = await other.newPage();
    p.on('pageerror', (e) => f.errors.push(e.message));
    await boot(p);
    await menu(p, 'Haul');
    await p.locator('[data-haul-slot="0"]').press('Enter');
    const held = p.getByRole('dialog');
    await expect(held.locator('.w-note-org')).toHaveText(EMPLOYER);
    await held.getByRole('button', { name: 'Read the posting' }).press('Enter');
    const report = p.getByRole('dialog', { name: 'Your logbook' });
    await expect(report.getByRole('region', { name: 'Whether to apply' })).toContainText(FACT);
    await expect(report.locator('.w-note-org')).toHaveText(EMPLOYER);
    await report.getByRole('button', { name: 'Keep it in the logbook' }).press('Enter');
    await expect.poll(async () => (await f.box()).ids).toEqual([]);
    await expect
      .poll(async () => (await f.worker.get('/api/tracker')).json.entries)
      .toEqual([expect.objectContaining({ jobId: f.picked, company: EMPLOYER, stage: 'shortlisted' })]);
    await report.getByRole('button', { name: 'Write the letter' }).press('Enter');
    await report.getByLabel('Why this company').fill(WHY);
    await report.getByLabel('Closing').fill(CLOSING);
    await report.getByRole('button', { name: 'Write the letter', exact: true }).press('Enter');
    await expect(report.getByRole('region', { name: 'Cover letter' })).toContainText(FACT);
    expect((await f.worker.get(`/api/jobs/${f.picked}/draft`)).json.jobId).toBe(f.picked);
    expect((await f.worker.get(`/api/jobs/${f.other}/draft`)).status).toBe(404);
    await expect(p.locator('[data-station=haul]')).toHaveCount(0);
    await p.screenshot({ path: info.outputPath('same-draft.png'), scale: 'css' });
  } finally {
    await other.close();
  }
  expect(f.errors).toEqual([]);
});

test('a full haul never blocks Jobs; stale open hold cannot decide a later re-stow', async ({
  page,
  browser,
  baseURL,
}, info) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  const heldIds: string[] = [];
  for (let i = 0; i < 4; i++) {
    const id = await f.seed(i, 80);
    heldIds.push(id);
    expect(
      (
        await f.worker.post(`/api/catch-box/${id}`, {
          request: crypto.randomUUID(),
          generation: (await f.worker.get(`/api/catch-box/${id}/intent`)).json.generation,
        })
      ).status,
    ).toBe(200);
  }
  const first = heldIds[0];
  const initial = (await f.box()).catches;
  await boot(page, info.project.name.startsWith('Desktop') ? 'auto' : 'webgl');
  await expect(page.locator('[data-station=haul]')).toHaveAttribute('aria-label', 'Haul, 4 catches', {
    timeout: 60000,
  });
  await menu(page, 'Inventory');
  await expect(
    page
      .getByRole('dialog', { name: 'Inventory' })
      .getByRole('button', { name: new RegExp(f.fixture.TITLE + '.*' + f.fixture.EMPLOYER) }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close the inventory' }).press('Enter');
  const wet = await sailAndCatch(page);
  await expect(wet.locator('.w-note-org')).toHaveText(f.fixture.EMPLOYER);
  await wet.getByRole('button', { name: 'Stow aboard' }).press('Enter');
  await expect(wet.getByRole('alert')).toContainText('Catch box is full');
  expect((await f.box()).catches).toEqual(initial);
  await expect(wet.getByRole('button', { name: 'Read the posting' })).toBeEnabled();
  await wet.getByRole('button', { name: 'Read the posting' }).press('Enter');
  const report = page.getByRole('dialog', { name: 'Your logbook' });
  await expect(report.getByRole('region', { name: 'Whether to apply' })).toContainText(f.fixture.FACT);
  await report.getByRole('button', { name: 'Keep it in the logbook' }).press('Enter');
  await expect
    .poll(async () => (await f.worker.get('/api/tracker')).json.entries)
    .toEqual([expect.objectContaining({ jobId: f.picked, stage: 'shortlisted' })]);
  expect((await f.box()).catches).toEqual(initial);
  await report.getByRole('button', { name: 'Close the logbook' }).press('Enter');
  await menu(page, 'Wheelhouse');
  await expect(page.locator('main.wl')).toHaveAttribute('data-dock', 'true');
  await menu(page, 'Haul');
  await selectHaulKeyboard(page, 0);
  const stale = page.getByRole('dialog');
  await expect(stale.locator('.w-note-org')).toHaveText('Fixture Wharf 0');
  const other = await browser.newContext({
    baseURL,
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  try {
    await f.wire(other);
    const p = await other.newPage();
    p.on('pageerror', (e) => f.errors.push(e.message));
    await boot(p);
    // An ordinary direct Board decision is allowed even with every catch slot occupied.
    await menu(p, 'Board');
    await p
      .getByRole('dialog', { name: 'Job board' })
      .getByRole('button', { name: /Fixture extra role 0.*Fixture Wharf 0/ })
      .press('Enter');
    await p.getByRole('button', { name: 'Keep it in the logbook' }).press('Enter');
    await expect.poll(async () => (await f.box()).ids).toEqual(heldIds.slice(1));
    // Explicit owner-equivalent restore and a new independent catch request for that exact ID.
    expect((await f.worker.post(`/api/triage/${first}`, { action: 'restore' })).status).toBe(200);
    const fresh = crypto.randomUUID();
    expect(
      (
        await f.worker.post(`/api/catch-box/${first}`, {
          request: fresh,
          generation: (await f.worker.get(`/api/catch-box/${first}/intent`)).json.generation,
        })
      ).status,
    ).toBe(200);
    await stale.getByRole('button', { name: 'Let it go' }).press('Enter');
    await expect(stale).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Haul changed. Check it again.' })).toBeVisible();
    expect((await f.box()).catches).toEqual([...initial.slice(1), { jobId: first, occurrence: fresh }]);
    expect((await f.worker.get(`/api/jobs/${first}`)).json.job.triageStatus).toBe('pending_triage');
  } finally {
    await other.close();
  }
  expect(f.errors).toEqual([]);
});

test('authored receiving mesh four actual score bands share one calibrated dock', async ({
  page,
  baseURL,
}, info) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    const id = await f.seed(401 + i, 90);
    ids.push(id);
    expect(
      (
        await f.worker.post(`/api/catch-box/${id}`, {
          request: crypto.randomUUID(),
          generation: (await f.worker.get(`/api/catch-box/${id}/intent`)).json.generation,
        })
      ).status,
    ).toBe(200);
    // Scores re-evaluated after stow; the model must use current Worker truth.
    await f.db
      .prepare('UPDATE jobs SET fit_score=? WHERE id=?')
      .bind(60 + i * 10, id)
      .run();
  }
  const rows = (await f.box()).catches;
  expect(rows.map((row) => row.jobId)).toEqual(ids);
  await boot(page, info.project.name.startsWith('Desktop') ? 'auto' : 'webgl');
  await menu(page, 'Haul');
  await expect
    .poll(async () => {
      const points = JSON.parse((await page.locator('.wl-stage').getAttribute('data-haul-points')) ?? '[]');
      return points.map((p: { slot: number; authored: boolean; grade: string }) => [
        p.slot,
        p.authored,
        p.grade,
      ]);
    })
    .toEqual([
      [0, true, 'haul_grade_60'],
      [1, true, 'haul_grade_70'],
      [2, true, 'haul_grade_80'],
      [3, true, 'haul_grade_90'],
    ]);
  await page.screenshot({ path: info.outputPath('hauls-four-bands.png'), scale: 'css' });
  expect(f.errors).toEqual([]);
});

async function pressFolio(page: Page, button: ReturnType<Page['getByRole']>, desktop: boolean) {
  const rect = await button.boundingBox();
  if (!rect) throw Error('Physical folio control not projected');
  if (desktop) await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  else await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
}

async function traceOutcome(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{ progress: number; position: number[]; fate: string }[]>((resolve) => {
        const seen: { progress: number; position: number[]; fate: string }[] = [];
        const end = performance.now() + 3500;
        function frame() {
          const raw = document.querySelector<HTMLElement>('.wl-stage')?.dataset.haulOutcome;
          if (raw) {
            const d = JSON.parse(raw);
            if (typeof d.progress === 'number') seen.push(d);
          }
          if ((seen.length && !raw) || performance.now() > end) {
            resolve(seen);
            return;
          }
          requestAnimationFrame(frame);
        }
        frame();
      }),
  );
}
test('receiving table native mesh selects the second same-title occurrence and resolves only it', async ({
  page,
  baseURL,
}, info) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  const { TITLE, EMPLOYER, OTHER_EMPLOYER, FACT, OTHER_FACT } = f.fixture;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Synthetic admission only: the weaker fixture otherwise falls below the haul threshold.
  // The actual matched facts and report remain Worker-generated, not injected by the browser.
  await f.db.prepare('UPDATE jobs SET fit_score = ? WHERE id = ?').bind(85, f.other).run();
  for (const id of [f.picked, f.other]) {
    expect(
      (
        await f.worker.post(`/api/catch-box/${id}`, {
          request: crypto.randomUUID(),
          generation: (await f.worker.get(`/api/catch-box/${id}/intent`)).json.generation,
        })
      ).status,
    ).toBe(200);
  }
  const original = (await f.box()).catches;
  expect(original.map((row) => row.jobId)).toEqual([f.picked, f.other]);
  const writes: { path: string; body: unknown }[] = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      /\/api\/(catch-box\/[^/]+\/resolve|triage\/)/.test(new URL(request.url()).pathname)
    )
      writes.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
  });
  await boot(page, info.project.name.startsWith('Desktop') ? 'auto' : 'webgl');
  await menu(page, 'Haul');
  const canvas = page.locator('.wl-stage');
  const points = async () =>
    JSON.parse((await canvas.getAttribute('data-haul-points')) ?? '[]') as {
      slot: number;
      x: number;
      y: number;
      lift: number;
      root: number[];
      authored: boolean;
    }[];
  await expect.poll(async () => (await points()).map((p) => p.slot).sort()).toEqual([0, 1]);
  const nativePick = async (slot: number) => {
    await expect(canvas).toHaveAttribute('data-haul-input-ready', 'true');
    await expect(canvas).toHaveAttribute('data-haul-probe-view', 'tray');
    await expect.poll(async () => (await points()).some((p) => p.slot === slot)).toBe(true);
    const target = (await points()).find((p) => p.slot === slot);
    const rect = await page.locator('.wl-bay-touch').boundingBox();
    if (!target || !rect) throw Error('Native fish not visible');
    if (info.project.name.startsWith('Desktop')) await page.mouse.click(rect.x + target.x, rect.y + target.y);
    else await page.touchscreen.tap(rect.x + target.x, rect.y + target.y);
  };
  await page.screenshot({ path: info.outputPath('haul-native-tray.png'), scale: 'css' });
  await nativePick(1);
  const note = page.getByRole('dialog');
  await expect(note).toHaveAttribute('data-folio-ready', 'true');
  await expect(note.locator('.w-note-role')).toHaveText(TITLE);
  await expect(note.locator('.w-note-org')).toHaveText(OTHER_EMPLOYER);
  await expect(note.getByRole('list', { name: 'Posting evidence' })).toContainText(OTHER_FACT);
  await expect.poll(async () => (await points()).find((p) => p.slot === 1)?.authored).toBe(true);
  await expect
    .poll(async () => (await points()).find((p) => p.slot === 1)?.root.map((v) => Math.round(v * 1000)))
    .toEqual([780, 1186, -2145]);
  await expect
    .poll(async () => {
      const corners = JSON.parse((await note.getAttribute('data-folio-corners')) ?? '[]') as {
        x: number;
        y: number;
      }[];
      const bounds = await note.locator('.w-note').boundingBox();
      if (corners.length !== 4 || !bounds) return Infinity;
      const xs = corners.map((p) => p.x),
        ys = corners.map((p) => p.y);
      return Math.max(
        Math.abs(bounds.x - Math.min(...xs)),
        Math.abs(bounds.y - Math.min(...ys)),
        Math.abs(bounds.x + bounds.width - Math.max(...xs)),
        Math.abs(bounds.y + bounds.height - Math.max(...ys)),
      );
    })
    .toBeLessThan(2);
  const noteBounds = await note.locator('.w-note').boundingBox();
  const selectedPoint = (await points()).find((p) => p.slot === 1);
  expect(noteBounds && selectedPoint && selectedPoint.y < noteBounds.y).toBeTruthy();
  await page.screenshot({ path: info.outputPath('haul-native-picked-b.png'), scale: 'css' });
  await pressFolio(
    page,
    note.getByRole('button', { name: 'Put back' }),
    info.project.name.startsWith('Desktop'),
  );
  await expect(note).toBeHidden();
  // Actual previous inspection point is now stale while the camera/cradle visibly returns.
  // Native and keyboard cannot select another occurrence during this scene-owned interval.
  await expect(canvas).toHaveAttribute('data-haul-input-ready', 'false');
  const oldRect = await page.locator('.wl-bay-touch').boundingBox();
  if (!oldRect || !selectedPoint) throw Error('Missing real prior physical projection');
  if (info.project.name.startsWith('Desktop'))
    await page.mouse.click(oldRect.x + selectedPoint.x, oldRect.y + selectedPoint.y);
  else await page.touchscreen.tap(oldRect.x + selectedPoint.x, oldRect.y + selectedPoint.y);
  await expect(note).toBeHidden();
  expect(writes).toEqual([]);
  expect((await f.box()).catches).toEqual(original);
  await expect.poll(async () => (await points()).find((p) => p.slot === 1)?.lift).toBeLessThan(0.005);
  // Keyboard alternative must invoke exactly the same occurrence selection.
  await selectHaulKeyboard(page, 0);
  await expect(note.locator('.w-note-org')).toHaveText(EMPLOYER);
  await expect(note.getByRole('list', { name: 'Posting evidence' })).toContainText(FACT);
  await expect(note).toHaveAttribute('data-folio-ready', 'true');
  await note.getByRole('button', { name: 'Put back' }).press('Enter');
  await expect(note).toBeHidden();
  await nativePick(1);
  await expect(note.locator('.w-note-org')).toHaveText(OTHER_EMPLOYER);
  await expect(note).toHaveAttribute('data-folio-ready', 'true');
  const motion = traceOutcome(page);
  await pressFolio(
    page,
    note.getByRole('button', { name: 'Let it go' }),
    info.project.name.startsWith('Desktop'),
  );
  await expect.poll(async () => !!(await canvas.getAttribute('data-haul-outcome'))).toBe(true);
  await expect
    .poll(async () => JSON.parse((await canvas.getAttribute('data-haul-outcome')) ?? '{}').progress ?? 0)
    .toBeGreaterThan(0.42);
  await page.screenshot({ path: info.outputPath('haul-native-release-motion.png'), scale: 'css' });
  await expect(note).toBeHidden();
  const trace = await motion;
  expect(trace.length).toBeGreaterThan(3);
  expect(trace.every((p) => p.fate === 'back')).toBe(true);
  expect(
    Math.max(...trace.map((p) => p.position[2])) - Math.min(...trace.map((p) => p.position[2])),
  ).toBeGreaterThan(0.5);
  await info.attach('native-release-trace', { body: JSON.stringify(trace), contentType: 'application/json' });
  await expect.poll(async () => (await f.box()).catches).toEqual([original[0]]);
  expect(writes).toEqual([
    {
      path: `/api/catch-box/${f.other}/resolve`,
      body: { occurrence: original[1].occurrence, action: 'skip' },
    },
  ]);
  expect((await f.worker.get(`/api/jobs/${f.picked}`)).json.job.triageStatus).toBe('pending_triage');
  expect((await f.worker.get(`/api/jobs/${f.other}`)).json.job.triageStatus).toBe('skipped');
  await expect.poll(async () => (await points()).map((p) => p.slot)).toEqual([0]);
  await page.screenshot({ path: info.outputPath('haul-native-remaining-a.png'), scale: 'css' });
  expect(f.errors).toEqual([]);
});

test('physical folio Keep acts only after durable Worker acknowledgement and saves exact occurrence to logbook', async ({
  page,
  baseURL,
}, info) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const id = f.picked;
  expect(
    (
      await f.worker.post(`/api/catch-box/${id}`, {
        request: crypto.randomUUID(),
        generation: (await f.worker.get(`/api/catch-box/${id}/intent`)).json.generation,
      })
    ).status,
  ).toBe(200);
  const original = (await f.box()).catches;
  await boot(page, info.project.name.startsWith('Desktop') ? 'auto' : 'webgl');
  await menu(page, 'Haul');
  await selectHaulKeyboard(page, 0);
  const note = page.getByRole('dialog'),
    canvas = page.locator('.wl-stage');
  await expect(note).toHaveAttribute('data-folio-ready', 'true');
  await expect(note.getByRole('list', { name: 'Posting evidence' })).toContainText(f.fixture.FACT);
  const keep = note.getByRole('button', { name: 'Keep it in the logbook' });
  // Failed real network request goes no further than local browser, no outcome or durable receipt.
  f.failResolve();
  await pressFolio(page, keep, info.project.name.startsWith('Desktop'));
  await expect(note.getByRole('alert')).toBeVisible();
  expect((await f.box()).catches).toEqual(original);
  expect((await f.worker.get('/api/tracker')).json.entries).toEqual([]);
  expect(await canvas.getAttribute('data-haul-outcome')).toBeNull();
  const motion = traceOutcome(page);
  await pressFolio(page, keep, info.project.name.startsWith('Desktop'));
  await expect.poll(async () => !!(await canvas.getAttribute('data-haul-outcome'))).toBe(true);
  await expect.poll(async () => (await f.box()).catches).toEqual([]);
  expect((await f.worker.get('/api/tracker')).json.entries).toEqual([
    expect.objectContaining({ jobId: id, stage: 'shortlisted' }),
  ]);
  await expect
    .poll(async () => JSON.parse((await canvas.getAttribute('data-haul-outcome')) ?? '{}').progress ?? 0)
    .toBeGreaterThan(0.42);
  await page.screenshot({ path: info.outputPath('haul-native-keep-motion.png'), scale: 'css' });
  await expect(note).toBeHidden();
  const trace = await motion;
  expect(trace.length).toBeGreaterThan(3);
  expect(trace.every((p) => p.fate === 'hold')).toBe(true);
  expect(
    Math.max(...trace.map((p) => p.position[0])) - Math.min(...trace.map((p) => p.position[0])),
  ).toBeGreaterThan(0.3);
  await info.attach('native-keep-trace', { body: JSON.stringify(trace), contentType: 'application/json' });
  await page.getByRole('button', { name: 'Back to dock' }).press('Enter');
  await menu(page, 'Logbook');
  await expect(page.getByRole('dialog')).toContainText(f.fixture.TITLE);
  expect(f.errors).toEqual([]);
});

test('physical folio stale held generation cannot release a real re-stowed role or animate a receipt', async ({
  page,
  baseURL,
}, info) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  const id = f.picked;
  const stow = async () => {
    const request = crypto.randomUUID();
    expect(
      (
        await f.worker.post(`/api/catch-box/${id}`, {
          request,
          generation: (await f.worker.get(`/api/catch-box/${id}/intent`)).json.generation,
        })
      ).status,
    ).toBe(200);
    return request;
  };
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const old = await stow();
  await boot(page, info.project.name.startsWith('Desktop') ? 'auto' : 'webgl');
  await menu(page, 'Haul');
  await selectHaulKeyboard(page, 0);
  const note = page.getByRole('dialog'),
    canvas = page.locator('.wl-stage');
  await expect(note).toHaveAttribute('data-folio-ready', 'true');
  const oldPoint = JSON.parse((await canvas.getAttribute('data-haul-points')) ?? '[]').find(
    (p: { slot: number }) => p.slot === 0,
  ) as { x: number; y: number } | undefined;
  expect(oldPoint).toBeTruthy();
  // Genuine concurrent owner-equivalent D1 transaction performed outside this browser.
  expect(
    (await f.worker.post(`/api/catch-box/${id}/resolve`, { occurrence: old, action: 'skip' })).status,
  ).toBe(200);
  expect((await f.worker.post(`/api/triage/${id}`, { action: 'restore' })).status).toBe(200);
  const fresh = await stow();
  expect(fresh).not.toBe(old);
  await pressFolio(
    page,
    note.getByRole('button', { name: 'Let it go' }),
    info.project.name.startsWith('Desktop'),
  );
  await expect(note).toBeHidden();
  await expect(canvas).toHaveAttribute('data-haul-input-ready', 'false');
  const rect = await page.locator('.wl-bay-touch').boundingBox();
  if (!rect || !oldPoint) throw Error('Missing old physical projection');
  if (info.project.name.startsWith('Desktop'))
    await page.mouse.click(rect.x + oldPoint.x, rect.y + oldPoint.y);
  else await page.touchscreen.tap(rect.x + oldPoint.x, rect.y + oldPoint.y);
  await expect(note).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Haul changed. Check it again.' })).toBeVisible();
  expect(await canvas.getAttribute('data-haul-outcome')).toBeNull();
  expect((await f.box()).catches).toEqual([{ jobId: id, occurrence: fresh }]);
  expect((await f.worker.get(`/api/jobs/${id}`)).json.job.triageStatus).toBe('pending_triage');
  expect(f.errors).toEqual([]);
});

test('physical folio long genuine fixture evidence stays in paper and reduced-motion keyboard returns safely', async ({
  page,
  baseURL,
}, info) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  const id = f.picked;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Synthetic-only longer literal verified fact: actual D1 scoring/report route.
  const longer =
    'Maintained Linux services for a staging fleet with documented recovery checks and repeatable deployment verification across the lab environment';
  await f.db
    .prepare(
      "INSERT INTO fact_versions (id,fact_id,version,statement,tags_json,kind,status,allowed_uses_json) VALUES ('fixture-linux-v2','fixture-linux',2,?,'[\"linux\"]','production','verified','[\"scoring\",\"cover\"]')",
    )
    .bind(longer)
    .run();
  expect((await f.worker.post('/api/score/run')).status).toBe(200);
  await f.db.prepare('UPDATE jobs SET fit_score=? WHERE id=?').bind(85, id).run();
  expect(
    (
      await f.worker.post(`/api/catch-box/${id}`, {
        request: crypto.randomUUID(),
        generation: (await f.worker.get(`/api/catch-box/${id}/intent`)).json.generation,
      })
    ).status,
  ).toBe(200);
  const initial = (await f.box()).catches;
  await boot(page, info.project.name.startsWith('Desktop') ? 'auto' : 'webgl');
  await menu(page, 'Haul');
  await selectHaulKeyboard(page, 0);
  const note = page.getByRole('dialog');
  await expect(note).toHaveAttribute('data-folio-ready', 'true');
  await expect(note.getByRole('list', { name: 'Posting evidence' })).toContainText(
    'Maintained Linux services for a staging fleet with documented recovery checks',
  );
  const paper = await note.locator('.w-folio-paper').boundingBox(),
    read = await note.getByRole('button', { name: 'Read the posting' }).boundingBox();
  expect(paper && read && read.y + read.height <= paper.y + paper.height + 2).toBeTruthy();
  const ink = note.getByRole('region', { name: 'Verified evidence' });
  const readControl = note.getByRole('button', { name: 'Read the posting' });
  await readControl.focus();
  await expect(readControl).toBeFocused();
  const overflowing = await ink.evaluate((el) => el.scrollHeight > el.clientHeight);
  if (overflowing) {
    await page.keyboard.press('PageDown');
    await expect.poll(() => ink.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  }
  await page.screenshot({ path: info.outputPath('haul-native-long-evidence.png'), scale: 'css' });
  await note.getByRole('button', { name: 'Put back' }).press('Enter');
  await expect(note).toBeHidden();
  expect((await f.box()).catches).toEqual(initial);
  await expect(page.locator('[data-haul-slot="0"]')).toBeFocused();
  expect(await page.locator('.wl-stage').getAttribute('data-haul-outcome')).toBeNull();
  expect(f.errors).toEqual([]);
});

test('wrong-valid physical folio asset fails closed before renderer boot and exact retry recovers', async ({
  page,
  baseURL,
}, info) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  const bytes = readFileSync('public/models/receiving-folio.b00de95da3a1.glb');
  const bad = Buffer.from(bytes);
  const marker = bad.indexOf('folio_keep');
  expect(marker).toBeGreaterThan(0);
  bad[marker + 6] = 0x6c;
  expect(bad.length).toBe(bytes.length);
  expect(bad.equals(bytes)).toBe(false);
  let reject = true,
    requests = 0;
  const diagnostics: string[] = [];
  page.on('console', (message) => diagnostics.push(message.text()));
  await page.route('**/models/receiving-folio.b00de95da3a1.glb', async (route) => {
    requests++;
    if (reject) await route.fulfill({ status: 200, contentType: 'model/gltf-binary', body: bad });
    else await route.continue();
  });
  await page.goto('/?renderer=webgl&debug=1');
  await expect.poll(() => requests).toBeGreaterThan(0);
  await expect.poll(() => diagnostics.some((m) => m.includes('digest mismatch'))).toBe(true);
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'fallback');
  // No live GPU canvas from the same-size digest mismatch.
  await expect(page.locator('.wl-stage canvas')).toHaveCount(0);
  reject = false;
  await page.reload();
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await expect(page.locator('.wl-stage')).toHaveAttribute('data-wharf', 'shared');
  await expect(page.locator('.wl-stage canvas')).toHaveCount(1);
  expect(requests).toBeGreaterThan(1);
  expect(f.errors).toEqual([]);
});

test('native delayed folio Bitmap is closed exactly once when leaving dock boot', async ({
  page,
  baseURL,
}, info) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  await page.addInitScript(() => {
    const state = { created: 0, closed: 0, release: () => {} };
    (window as unknown as { __folioBitmapProbe: typeof state }).__folioBitmapProbe = state;
    const original = window.createImageBitmap;
    const close = ImageBitmap.prototype.close;
    const held = new WeakSet<ImageBitmap>();
    ImageBitmap.prototype.close = function () {
      if (held.has(this)) state.closed++;
      close.call(this);
    };
    window.createImageBitmap = (async (...args: Parameters<typeof createImageBitmap>) => {
      const image = (await Reflect.apply(original, window, args)) as ImageBitmap;
      const source = args[0];
      // Actual exact candidate folio GLB's 5024-byte WebP, distinct from receiving atlas.
      if (source instanceof Blob && source.size === 5024 && state.created === 0) {
        held.add(image);
        state.created++;
        await new Promise<void>((resolve) => {
          state.release = resolve;
        });
      }
      return image;
    }) as typeof createImageBitmap;
  });
  await page.goto('/?renderer=webgl&debug=1');
  await expect
    .poll(async () =>
      page.evaluate(
        () => (window as unknown as { __folioBitmapProbe: { created: number } }).__folioBitmapProbe.created,
      ),
    )
    .toBe(1);
  await menu(page, 'Chart');
  await page
    .getByRole('dialog', { name: 'Your chart' })
    .getByRole('button', { name: 'Boat', exact: true })
    .press('Enter');
  await expect(page.locator('main.wl')).not.toHaveAttribute('data-dock', 'true');
  await page.evaluate(() =>
    (window as unknown as { __folioBitmapProbe: { release: () => void } }).__folioBitmapProbe.release(),
  );
  await expect
    .poll(async () =>
      page.evaluate(
        () => (window as unknown as { __folioBitmapProbe: { closed: number } }).__folioBitmapProbe.closed,
      ),
    )
    .toBe(1);
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await expect(page.locator('.wl-stage canvas')).toHaveCount(1);
  expect(f.errors).toEqual([]);
});

test('moving physical voyage: real cast-off, miss/retry/catch, durable stow and return', async ({
  page,
  baseURL,
}, info) => {
  test.setTimeout(240000);
  // Use the same controlled browser clock as the dock-continuity checks.
  // Count real React commits, not an injected scene state or a fake catch.
  await page.clock.install({ time: new Date('2026-06-01T12:00:00Z') });
  await page.addInitScript(() => {
    const w = window as unknown as { __haulCommits: number };
    w.__haulCommits = 0;
    Object.defineProperty(window, '__REACT_DEVTOOLS_GLOBAL_HOOK__', {
      configurable: true,
      value: {
        supportsFiber: true,
        isDisabled: false,
        renderers: new Map(),
        inject: () => 1,
        checkDCE: () => {},
        onScheduleFiberRoot: () => {},
        onCommitFiberUnmount: () => {},
        onCommitFiberRoot: () => {
          w.__haulCommits += 1;
        },
      },
    });
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await setup(page, new URL(baseURL ?? '').origin);
  await boot(page, info.project.name.startsWith('Desktop') ? 'auto' : 'webgl');
  const stage = page.locator('main.wl');
  console.log(
    'Actual renderer:',
    info.project.name,
    await page.locator('main.wl').getAttribute('data-backend'),
  );
  const canvas = await page.locator('.wl-stage canvas').elementHandle();
  await menu(page, 'Cast off');
  await expect(stage).not.toHaveAttribute('data-dock', 'true');
  const first = page.locator('.wl-fish-spot[data-slot="0"]');
  await expect(first).toBeVisible({ timeout: 60000 });
  await first.press('Enter');
  const ring = page.getByRole('dialog', { name: 'Fishing line' });
  await expect(ring).toBeVisible({ timeout: 90000 });
  // The mandatory voyage also proves native modal containment: a queued cast
  // guard alone cannot stop keyboard navigation or camera input behind the ring.
  await expect(ring.locator('button.wl-ring-tap')).toBeFocused();
  expect(await ring.evaluate((el) => el.matches(':modal'))).toBe(true);
  await page
    .locator('nav[aria-label="Places"] button')
    .first()
    .evaluate((el) => el.focus());
  expect(await ring.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await ring.getByRole('button', { name: 'Hang back' }).focus();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    expect(
      await ring.evaluate(
        (el) => el.contains(document.activeElement) || document.activeElement === document.body,
      ),
    ).toBe(true);
  }
  // The boat has physically reached the float. Control game time only
  // during the real ring; the live scene continues drawing and sending telemetry.
  const STEP_MS = 48;
  // A fixed future instant cannot become past-dated while slow rendering or
  // browser RPCs are in flight. The production ring clamps the elapsed step.
  await page.clock.pauseAt(new Date('2026-06-01T13:00:00Z'));
  const snap = () =>
    page.evaluate(() => {
      const needle = document.querySelector('.wl-ring-needle');
      const angle = needle
        ? (Math.atan2(Number(needle.getAttribute('cy')) - 55, Number(needle.getAttribute('cx')) - 55) +
            2 * Math.PI) %
          (2 * Math.PI)
        : null;
      return {
        angle,
        label: document.querySelector('.wl-ring-tap')?.textContent ?? null,
        commits: (window as unknown as { __haulCommits: number }).__haulCommits,
      };
    });
  async function framesUntil(
    predicate: (s: Awaited<ReturnType<typeof snap>>) => boolean,
    max: number,
    what: string,
  ) {
    for (let i = 1; i <= max; i++) {
      await page.clock.fastForward(STEP_MS);
      const s = await snap();
      if (predicate(s)) return { s, frames: i };
    }
    throw new Error(`${what} did not happen within ${max} × ${STEP_MS} ms game-time steps`);
  }
  const atAngle = (lo: number, hi: number) =>
    framesUntil(
      (s) => s.label === 'Tap to catch' && s.angle !== null && s.angle >= lo && s.angle <= hi,
      60,
      `needle reaching ${lo}.. ${hi} rad`,
    );

  try {
    // A deliberate miss and subsequent hit are normal button actions,
    // selected by reading the actual visible needle with the clock paused.
    const missedAt = await atAngle(0.25, 2.8);
    await ring.getByRole('button', { name: 'Tap to catch' }).press('Enter');
    await expect(ring.getByRole('button', { name: 'Try again' })).toBeVisible();
    const miss = await snap();
    expect((await f.box()).catches).toEqual([]);
    expect(f.requests).toEqual([]);
    const retry = await framesUntil((s) => s.label === 'Tap to catch', 24, 'retry after miss');
    expect(retry.s.commits - miss.commits).toBeGreaterThan(1);
    // No durable state may be created by a miss or by the retry alone.
    expect((await f.box()).catches).toEqual([]);
    expect(f.requests).toEqual([]);
    expect((await f.worker.get('/api/tracker')).json.entries).toEqual([]);
    expect((await f.worker.get(`/api/jobs/${f.picked}`)).json.job.triageStatus).toBe('pending_triage');
    const struckAt = await atAngle(3.75, 4.25);
    await ring.getByRole('button', { name: 'Tap to catch' }).press('Enter');
    await expect(ring.getByRole('button', { name: 'Caught!' })).toBeVisible();
    const finish = await framesUntil((s) => s.label === null, 15, 'catch flash to finish');
    console.log(
      'Stateful ring receipt:',
      JSON.stringify({
        stepMs: STEP_MS,
        missAngleRad: missedAt.s.angle,
        retryFrames: retry.frames,
        missToRetryReactCommits: retry.s.commits - miss.commits,
        hitAngleRad: struckAt.s.angle,
        hitFlashFrames: finish.frames,
      }),
    );
  } finally {
    // Resume the actual renderer/controller for the return journey.
    await page.clock.resume();
  }
  const note = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: f.fixture.TITLE, exact: true }) });
  await expect(note.locator('.w-note-org')).toHaveText(f.fixture.EMPLOYER, { timeout: 60000 });
  await note.getByRole('button', { name: 'Stow aboard' }).press('Enter');
  await expect(note).toBeHidden();
  expect(f.requests).toHaveLength(1);
  const occurrence = f.requests[0].request;
  const hold = [{ jobId: f.picked, occurrence }];
  expect(f.requests[0].id).toBe(f.picked);
  expect((await f.box()).catches).toEqual(hold);
  await menu(page, 'Wheelhouse');
  await expect(page.locator('.w-place')).toHaveText('Boat');
  await expect(stage).toHaveAttribute('data-dock', 'true', { timeout: 180000 });
  expect(await canvas.evaluate((el) => el === document.querySelector('.wl-stage canvas'))).toBe(true);
  await expect(page.locator('.wl-stage')).toHaveAttribute('data-wharf', 'shared');
  await expect(stage).toHaveAttribute('data-shown', 'live');
  const station = page.locator('[data-station=haul]');
  for (let i = 0; i < 6 && !(await station.isVisible()); i++) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(125);
  }
  await expect(station).toBeVisible({ timeout: 10000 });
  await page.screenshot({ path: info.outputPath('moving-return-haul.png'), scale: 'css' });
  expect((await f.box()).catches).toEqual(hold);
  await station.press('Enter');
  await selectHaulKeyboard(page, 0);
  const held = page.getByRole('dialog');
  await expect(held.locator('.w-note-org')).toHaveText(f.fixture.EMPLOYER);
  await held.getByRole('button', { name: 'Read the posting' }).press('Enter');
  const report = page.getByRole('dialog', { name: 'Your logbook' });
  await expect(report.getByRole('region', { name: 'Whether to apply' })).toContainText(f.fixture.FACT);
  await expect(report.locator('.w-note-org')).toHaveText(f.fixture.EMPLOYER);
  expect((await f.box()).catches).toEqual(hold);
  await report.getByRole('button', { name: 'Close the logbook' }).press('Enter');
  await expect(report).toBeHidden();
  // Return to the physical tray rather than converting the held report to ordinary triage.
  await selectHaulKeyboard(page, 0);
  const resolution = page.waitForRequest(
    (req) => req.method() === 'POST' && new URL(req.url()).pathname === `/api/catch-box/${f.picked}/resolve`,
  );
  await page.getByRole('button', { name: 'Let it go' }).press('Enter');
  const decision = (await resolution).postDataJSON();
  expect(decision).toEqual({ occurrence, action: 'skip' });
  await expect.poll(async () => (await f.box()).ids).toEqual([]);
  const pickedStatus = (await f.worker.get(`/api/jobs/${f.picked}`)).json.job.triageStatus;
  const otherStatus = (await f.worker.get(`/api/jobs/${f.other}`)).json.job.triageStatus;
  const tracked = (await f.worker.get('/api/tracker')).json.entries;
  expect(pickedStatus).toBe('skipped');
  expect(otherStatus).toBe('pending_triage');
  expect(tracked).toEqual([]);
  console.log(
    'Stateful durable receipt:',
    JSON.stringify({
      stowRequests: f.requests.length,
      sameOccurrenceDecision: decision.occurrence === occurrence,
      action: decision.action,
      heldAfterDecision: (await f.box()).catches.length,
      pickedStatus,
      otherStatus,
      trackerEntries: tracked.length,
    }),
  );
  expect(f.errors).toEqual([]);
});

test('an offline old Wet Note cannot stow a later restored role', async ({ page, baseURL }, info) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  await boot(page, info.project.name.startsWith('Desktop') ? 'auto' : 'webgl');
  const note = await sailAndCatch(page);
  f.failNext();
  await note.getByRole('button', { name: 'Stow aboard' }).press('Enter');
  await expect(note.getByRole('alert')).toBeVisible();
  const old = f.requests[0];
  const fresh = crypto.randomUUID();
  expect(
    (await f.worker.post(`/api/catch-box/${f.picked}`, { request: fresh, generation: old.generation }))
      .status,
  ).toBe(200);
  expect(
    (await f.worker.post(`/api/catch-box/${f.picked}/resolve`, { occurrence: fresh, action: 'skip' })).status,
  ).toBe(200);
  expect((await f.worker.post(`/api/triage/${f.picked}`, { action: 'restore' })).status).toBe(200);
  await note.getByRole('button', { name: 'Stow aboard' }).press('Enter');
  await expect(note).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Haul changed. Check it again.' })).toBeVisible();
  expect(f.requests[1]).toEqual(old);
  expect((await f.box()).ids).toEqual([]);
  expect((await f.worker.get(`/api/jobs/${f.picked}`)).json.job.triageStatus).toBe('pending_triage');
  expect(f.errors).toEqual([]);
});

// The active cast is exclusive: keyboard users cannot start a competing cast behind it.
test('fishing ring prevents a competing keyboard cast from losing a live float', async ({
  page,
  baseURL,
}, info) => {
  test.setTimeout(180000);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const f = await setup(page, new URL(baseURL ?? '').origin);
  await f.seed(99, 80);
  const desktop = info.project.name.startsWith('Desktop');
  await page.goto('/?debug=1&stats=1&renderer=' + (desktop ? 'auto' : 'webgl'));
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await expect(page.locator('main.wl')).toHaveAttribute('data-dock', 'true');
  if (await page.getByRole('button', { name: 'Hide diagnostics' }).isVisible())
    await page.getByRole('button', { name: 'Hide diagnostics' }).click();
  const stage = page.locator('.wl-stage');
  const canvas = await stage.locator('canvas').elementHandle();
  await menu(page, 'Cast off');
  const floats = page.locator('.wl-fish-spot');
  const first = floats.first();
  await expect(first).toBeVisible({ timeout: 60000 });
  const before = await floats.count();
  expect(before).toBeGreaterThanOrEqual(2);
  await first.press('Enter');
  const ring = page.getByRole('dialog', { name: 'Fishing line' });
  await expect(ring).toBeVisible({ timeout: 90000 });
  await expect(floats).toHaveCount(before - 1);
  const wasModal = await ring.evaluate((el) => el.matches(':modal'));
  await expect(stage).toHaveAttribute('data-speed', '0');
  const pose = () =>
    stage.evaluate((el) => ({
      x: Number(el.getAttribute('data-boat-x')),
      z: Number(el.getAttribute('data-boat-z')),
      yaw: Number(el.getAttribute('data-heading')),
    }));
  const beforePose = await pose();
  if (desktop) {
    // A backdrop drag is intercepted by the modal, not the real camera controller.
    const harbour = page.locator('.wl-harbour-tag').first();
    const project = () =>
      harbour.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y };
      });
    const p = await project();
    await page.mouse.move(20, 60);
    await page.mouse.down();
    await page.mouse.move(290, 60, { steps: 8 });
    await page.mouse.up();
    const q = await project();
    expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeLessThan(15);
  }
  await page.screenshot({ path: info.outputPath('fishing-ring-modal.png'), scale: 'css' });
  // Traverse the actual keyboard order from the last control in the ring.
  // On the broken build a now-repositioned remaining buoy can be activated.
  await ring.getByRole('button', { name: 'Hang back' }).focus();
  let leaked = false;
  const focusTrace: string[] = [];
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => ({
      className: document.activeElement?.getAttribute('class') ?? '',
      label:
        document.activeElement?.getAttribute('aria-label') ??
        document.activeElement?.textContent?.slice(0, 35) ??
        '',
    }));
    focusTrace.push(`${focused.className}:${focused.label}`);
    if (focused.className.includes('wl-fish-spot')) {
      leaked = true;
      await page.keyboard.press('Enter');
      // The competing float should never disappear while the first cast is active.
      await expect(floats).toHaveCount(before - 2);
      break;
    }
  }
  const hang = ring.getByRole('button', { name: 'Hang back' });
  if (desktop) await hang.click();
  else await hang.tap();
  await expect(ring).toBeHidden();
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeFocused();
  expect(await pose()).toEqual(beforePose);
  expect(await canvas?.evaluate((el) => el === document.querySelector('.wl-stage canvas'))).toBe(true);
  console.log(
    'Cast exclusivity receipt:',
    JSON.stringify({ before, after: await floats.count(), leaked, wasModal, focusTrace }),
  );
  await expect(floats).toHaveCount(before);
  expect(leaked).toBe(false);
  expect(wasModal).toBe(true);
  // Recast after cancellation; Escape is the same non-writing cancel path.
  await expect(floats.first()).toBeVisible();
  await floats.first().press('Enter');
  await expect(ring).toBeVisible({ timeout: 90000 });
  await page.keyboard.press('Escape');
  await expect(ring).toBeHidden();
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeFocused();
  await expect(floats).toHaveCount(before);
  // Inventory remains one action away from the ring, without losing its float.
  await expect(floats.first()).toBeVisible();
  await floats.first().press('Enter');
  await expect(ring).toBeVisible({ timeout: 90000 });
  await ring.getByRole('button', { name: 'Inventory' }).press('Enter');
  await expect(ring).toBeHidden();
  const inventory = page.getByRole('dialog', { name: 'Inventory' });
  await expect(inventory).toBeVisible();
  await inventory.getByRole('button', { name: 'Close the inventory' }).press('Enter');
  await expect(floats).toHaveCount(before);
  expect((await f.box()).catches).toEqual([]);
  expect(f.requests).toEqual([]);
  expect((await f.worker.get('/api/tracker')).json.entries).toEqual([]);
  expect(f.errors).toEqual([]);
});

test('a held wharf still permits the exact held catch and restores the loading cover', async ({
  page,
  baseURL,
}) => {
  const f = await setup(page, new URL(baseURL ?? '').origin);
  const id = f.picked;
  const occurrence = crypto.randomUUID();
  expect(
    (
      await f.worker.post(`/api/catch-box/${id}`, {
        request: occurrence,
        generation: (await f.worker.get(`/api/catch-box/${id}/intent`)).json.generation,
      })
    ).status,
  ).toBe(200);
  expect((await f.box()).catches).toEqual([{ jobId: id, occurrence }]);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/models/wheelhouse-dock*.glb', async (route) => {
    await held;
    await route.continue();
  });
  try {
    await page.goto('/?renderer=webgl');
    const cover = page.locator('.waterline-entry:not(#waterline-entry-initial)');
    const stage = page.locator('main.wl');
    await expect(cover).toHaveAttribute('data-state', 'loading');
    const menuButton = page.getByRole('button', { name: 'Menu', exact: true });
    await menuButton.press('Enter');
    const menuSheet = page.getByRole('dialog', { name: 'Menu' });
    await menuSheet.getByRole('button', { name: 'Haul', exact: true }).press('Enter');
    const haulDialog = page.getByRole('dialog', { name: 'Haul', exact: true });
    await expect(haulDialog).toBeVisible();
    await expect(stage).toHaveAttribute('inert', '');
    await expect(cover).toBeVisible();
    const back = haulDialog.getByRole('button', { name: 'Back to dock' });
    await expect(back).toBeFocused();
    const slot = haulDialog.locator('[data-haul-slot="0"]');
    await slot.press('Enter');
    const note = page.locator('dialog.w-note-veil');
    await expect(note.locator('.w-note-org')).toHaveText(f.fixture.EMPLOYER);
    await note.getByRole('button', { name: 'Put back' }).press('Enter');
    await expect(note).toHaveCount(0);
    await expect(slot).toBeFocused();
    expect((await f.box()).catches).toEqual([{ jobId: id, occurrence }]);
    await slot.press('Enter');
    const ack = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === `/api/catch-box/${id}/resolve`,
    );
    await note.getByRole('button', { name: 'Keep it in the logbook' }).press('Enter');
    const response = await ack;
    expect(response.status()).toBe(200);
    expect(JSON.parse(response.request().postData() ?? '{}')).toMatchObject({
      occurrence,
      action: 'shortlist',
    });
    await expect.poll(async () => (await f.box()).catches).toEqual([]);
    await expect(note).toHaveCount(0);
    await back.press('Enter');
    await expect(haulDialog).toHaveCount(0);
    await expect(menuButton).toBeFocused();
    await expect(cover).toBeVisible();
    await expect(stage).toHaveAttribute('inert', '');
    await expect(page.locator('.wl-stage canvas')).toHaveCount(0);
    // A second real occurrence remains accessible when loading completes mid-Haul.
    const second = await f.seed(9001, 80);
    const newOccurrence = crypto.randomUUID();
    expect(
      (
        await f.worker.post(`/api/catch-box/${second}`, {
          request: newOccurrence,
          generation: (await f.worker.get(`/api/catch-box/${second}/intent`)).json.generation,
        })
      ).status,
    ).toBe(200);
    // Reload only synthetic state queries via their normal browser action: reopen a
    // fresh held-wharf boot with the new exact occurrence, then release it in Haul.
    await page.reload();
    await expect(cover).toHaveAttribute('data-state', 'loading');
    await menuButton.press('Enter');
    await menuSheet.getByRole('button', { name: 'Haul', exact: true }).press('Enter');
    await expect(haulDialog).toBeVisible();
    release();
    await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
    await expect(haulDialog).toHaveCount(0);
    await expect(stage).not.toHaveAttribute('inert', '');
    const liveBack = page.getByRole('button', { name: 'Back to dock' });
    await expect(liveBack).toBeFocused();
    await liveBack.press('Enter');
    await expect(menuButton).toBeFocused();
    expect((await f.box()).catches).toEqual([{ jobId: second, occurrence: newOccurrence }]);
    expect(f.errors).toEqual([]);
  } finally {
    release();
  }
});
