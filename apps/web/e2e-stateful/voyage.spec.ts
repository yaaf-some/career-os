import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { EXTRACT_ENGINE_VERSION } from '../../worker/src/extract/signals';

const TITLE = 'Platform Engineer';
const EMPLOYER = 'Fixture Harbour';
const OTHER_EMPLOYER = 'Fixture Lighthouse';
const SOURCE = 'Run Linux servers in staging.';
const FACT = 'Ran Linux servers for a staging stack';
const TEMPLATE =
  'Dear {{company}} team,\n{{why_company}}\n- {{bullets}}\n{{closing}}\nApplying for {{title}}.';
const WHY = 'I enjoy platform engineering and reliable delivery.';
const CLOSING = 'Happy to discuss the staging work.';

async function setup(page: Page, origin: string) {
  // Bundle the real Worker fixture first: Playwright's TS loader cannot load the
  // production Worker's imported JSON (Vite handles it, as in the normal build).
  const { makeClient } = (await import(
    new URL('../../worker/dist/api-helpers.js', import.meta.url).href
  )) as typeof import('../../worker/test/api-helpers');
  const worker = await makeClient();
  const calls: { method: string; path: string; status: number }[] = [];
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // The browser executes its real API client. Every same-origin API request goes to the
  // actual Hono app with an isolated SQLite-backed FakeD1 and synthetic signed Access JWT.
  // No route is fulfilled by made-up responses, and no external request can escape.
  const attach = async (context: BrowserContext) =>
    context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) {
        await route.abort();
        return;
      }
      if (!url.pathname.startsWith('/api/')) {
        await route.continue();
        return;
      }
      expect(request.headers()['x-careeros-client']).toBe('web');
      const body = request.postData();
      const path = url.pathname + url.search;
      const result = await worker.call(request.method(), path, body ?? undefined);
      calls.push({ method: request.method(), path, status: result.status });
      await route.fulfill({ status: result.status, json: result.json });
    });
  await attach(page.context());

  const makeJob = async (company: string, score: number) => {
    const result = await worker.post('/api/jobs', {
      url: `https://example.com/jobs/${score}`,
      company,
      title: TITLE,
      description: SOURCE,
      addAnyway: true,
    });
    expect(result.status).toBe(201);
    const id: string = result.json.job.id;
    await worker.db.prepare('UPDATE jobs SET fit_score = ? WHERE id = ?').bind(score, id).run();
    await worker.db
      .prepare(
        'INSERT INTO job_requirements (id, job_id, engine_version, level, skill, years, quote, char_offset) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
      )
      .bind(`${id}-r1`, id, EXTRACT_ENGINE_VERSION, 'must', 'Linux', 'Run Linux servers', 0)
      .run();
    return id;
  };
  const picked = await makeJob(EMPLOYER, 91);
  const other = await makeJob(OTHER_EMPLOYER, 80);
  await worker.db.prepare('INSERT INTO facts (id) VALUES (?)').bind('fixture-linux').run();
  await worker.db
    .prepare(
      "INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json) VALUES (?, ?, 1, ?, ?, ?, 'verified', ?)",
    )
    .bind('fixture-linux-v1', 'fixture-linux', FACT, '["linux"]', 'production', '["scoring","cover"]')
    .run();
  expect((await worker.put('/api/tailor/templates', { family: 'default', text: TEMPLATE })).status).toBe(200);

  return { worker, calls, errors, picked, other, attach };
}

async function cast(page: Page) {
  await page.goto('/?wheelhouse=sea&renderer=webgl');
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Cast at ripples with fish' }).first().press('Enter');
  const note = page.getByRole('dialog');
  await expect(note.getByRole('heading', { name: TITLE, exact: true })).toBeVisible();
  await expect(note.locator('.w-note-org')).toHaveText(EMPLOYER);
  await note.getByRole('button', { name: 'Read the posting' }).press('Enter');
  const report = page.getByRole('dialog', { name: 'Your logbook' });
  await expect(report.getByRole('heading', { name: TITLE, exact: true })).toBeVisible();
  await expect(report.locator('.w-note-org')).toContainText(EMPLOYER);
  await expect(report.getByText(SOURCE, { exact: true })).toBeVisible();
  return report;
}

async function openLogbook(page: Page) {
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: /^Logbook/ })
    .press('Enter');
  const logbook = page.getByRole('dialog', { name: 'Your logbook' });
  await logbook.getByRole('button', { name: new RegExp(TITLE) }).press('Enter');
  await expect(logbook.locator('.w-note-org')).toContainText(EMPLOYER);
  await logbook.getByRole('button', { name: 'Write the letter' }).press('Enter');
  await expect(logbook.getByRole('heading', { name: 'The letter' })).toBeVisible();
  return logbook;
}

test('existing stateful flow: cast, keep the same job ID, draft, reload', async ({
  page,
  browser,
  baseURL,
}) => {
  const { worker, calls, errors, picked, other, attach } = await setup(page, new URL(baseURL ?? '').origin);
  const report = await cast(page);
  await report.getByRole('button', { name: 'Keep it in the logbook' }).press('Enter');
  await expect
    .poll(async () => (await worker.get('/api/tracker')).json.entries)
    .toEqual([expect.objectContaining({ jobId: picked, stage: 'shortlisted', company: EMPLOYER })]);
  await expect(report.getByRole('button', { name: 'Write the letter' })).toBeVisible();
  await report.getByRole('button', { name: 'Write the letter' }).press('Enter');
  await expect(report.locator('.w-note-org')).toHaveText(`${TITLE} · ${EMPLOYER}`);
  await report.getByLabel('Why this company').fill(WHY);
  await report.getByLabel('Closing').fill(CLOSING);
  await report.getByRole('button', { name: 'Write the letter', exact: true }).press('Enter');
  await expect(report.getByRole('region', { name: 'Cover letter' })).toContainText(FACT);
  expect((await worker.get(`/api/jobs/${picked}/draft`)).json).toMatchObject({
    jobId: picked,
    text: expect.stringContaining(`Dear ${EMPLOYER} team`),
  });
  expect((await worker.get(`/api/jobs/${other}/draft`)).status).toBe(404);
  expect((await worker.get(`/api/jobs/${other}`)).json.application).toBeNull();
  expect(calls).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ method: 'POST', path: `/api/triage/${picked}`, status: 200 }),
      expect.objectContaining({ method: 'POST', path: `/api/jobs/${picked}/draft`, status: 200 }),
    ]),
  );

  await page.reload();
  const logbook = await openLogbook(page);
  await expect(logbook.locator('.w-note-org')).toHaveText(`${TITLE} · ${EMPLOYER}`);
  await expect(logbook.getByRole('region', { name: 'Cover letter' })).toContainText(FACT);
  await expect(logbook.getByRole('region', { name: 'Cover letter' })).toContainText(WHY);

  // Independent browser context: no earlier localStorage, QueryClient or session state.
  // It is a second emulated device against the very same isolated Worker DB.
  const second = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    isMobile: true,
    hasTouch: true,
    baseURL,
  });
  try {
    await attach(second);
    const fresh = await second.newPage();
    fresh.on('pageerror', (e) => errors.push(e.message));
    await fresh.goto('/?wheelhouse=sea&renderer=webgl');
    const freshLogbook = await openLogbook(fresh);
    await expect(freshLogbook.locator('.w-note-org')).toHaveText(`${TITLE} · ${EMPLOYER}`);
    await expect(freshLogbook.getByRole('region', { name: 'Cover letter' })).toContainText(WHY);
  } finally {
    await second.close();
  }

  // A first visit can legitimately have no draft/CV yet. All other API failures are unexpected.
  expect(
    calls.filter(
      ({ method, path, status }) =>
        status >= 400 &&
        !(
          method === 'GET' &&
          status === 404 &&
          [`/api/jobs/${picked}/draft`, `/api/jobs/${picked}/cv`].includes(path)
        ),
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});

/** Deliberately red on b67e04d9: there is no stow/catch endpoint or durable haul yet. */
test('missing S9-24/25 contract: an unkept catch survives returning and reload', async ({
  page,
  baseURL,
}) => {
  const { worker, picked, errors } = await setup(page, new URL(baseURL ?? '').origin);
  const report = await cast(page);
  // Current app has no stow button. The nearest non-triage exit is to read and close the report.
  await report.getByRole('button', { name: 'Close the logbook' }).press('Enter');
  await expect(report).toBeHidden();
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: /^Wheelhouse/ })
    .press('Enter');
  await expect(page.locator('main.wl')).toHaveAttribute('data-dock', 'true');
  expect((await worker.get(`/api/jobs/${picked}`)).json.application).toBeNull();
  await page.reload();
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
  const haul = page.locator('button[data-station="haul"]');
  await expect(haul).toBeVisible({ timeout: 60_000 });
  await haul.press('Enter');
  await expect(haul).toHaveAttribute('data-active', 'true');
  expect(errors).toEqual([]);
  // Fails because the current haul is a station only, not a persisted catch list.
  await expect(page.getByRole('dialog')).toContainText(EMPLOYER);
});
