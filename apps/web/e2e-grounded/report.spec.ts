import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import type * as Fixture from '../../worker/test/grounded-fixture';

async function menu(page: Page, action: string) {
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: action, exact: true })
    .press('Enter');
}

test('real grounded career report, direct and caught identity, durable verified letter', async ({
  page,
  browser,
  baseURL,
}, info) => {
  const fixture = (await import(
    new URL('../../worker/dist/grounded-fixture.js', import.meta.url).href
  )) as typeof Fixture;
  const { worker, picked, other } = await fixture.seedGrounded();
  const { TITLE, EMPLOYER, OTHER_EMPLOYER, FACT, OTHER_FACT, SOURCE, WHY, CLOSING } = fixture;
  const first = await worker.get(`/api/jobs/${picked}/fit`);
  expect(first.json.brief.findings).toMatchObject({
    jobId: picked,
    evidenceState: 'ready',
    scoreState: 'matching_inputs',
    strength: { fact: { statement: FACT, versionId: 'fixture-linux-v1' } },
    gap: { posting: { quote: 'Python experience is a plus' } },
  });
  expect(first.json.fit.score).toBeGreaterThanOrEqual(65);
  const secondReport = await worker.get(`/api/jobs/${other}/fit`);
  expect(secondReport.json.brief.findings.strength.fact.statement).toBe(OTHER_FACT);
  expect(first.json.fit.score).toBeGreaterThan(secondReport.json.fit.score);
  const origin = new URL(baseURL ?? '').origin;
  const calls: { method: string; path: string; status: number }[] = [];
  const errors: string[] = [];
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
      const path = url.pathname + url.search;
      const result = await worker.call(req.method(), path, req.postData() ?? undefined);
      calls.push({ method: req.method(), path, status: result.status });
      await route.fulfill({ status: result.status, json: result.json });
    });
  await wire(page.context());
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name: string) => {
    const img = await page.screenshot({ path: info.outputPath(`${name}.png`), scale: 'css' });
    await info.attach(name, { body: img, contentType: 'image/png' });
  };
  const report = async (company: string, fact: string) => {
    const modal = page.getByRole('dialog');
    await expect(modal.getByRole('heading', { name: TITLE, exact: true })).toBeVisible();
    await expect(modal.locator('.w-note-org')).toContainText(company);
    const evidence = modal.getByRole('region', { name: 'Whether to apply' });
    await expect(evidence.getByText(fact, { exact: true })).toBeVisible();
    await expect(
      evidence.getByText(
        company === EMPLOYER ? 'They ask: “Maintain Linux servers”' : 'They ask: “Run Kubernetes clusters”',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(evidence.getByText(company === EMPLOYER ? OTHER_FACT : FACT, { exact: true })).toHaveCount(
      0,
    );
    return modal;
  };
  await page.goto('/?renderer=webgl&debug=1&stats=1');
  const stage = page.locator('main.wl');
  await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await expect(stage).toHaveAttribute('data-dock', 'true');
  const canvas = await page.locator('.wl-stage canvas').elementHandle();
  await page.getByRole('button', { name: 'Hide diagnostics' }).click();
  // Direct Board, no catch, select each same-title employer separately.
  await menu(page, 'Board');
  await page.getByRole('button', { name: new RegExp(TITLE + '.*' + OTHER_EMPLOYER) }).press('Enter');
  const otherPage = await report(OTHER_EMPLOYER, OTHER_FACT);
  await otherPage.getByRole('button', { name: 'Back to the board' }).press('Enter');
  await page.getByRole('button', { name: new RegExp(TITLE + '.*' + EMPLOYER) }).press('Enter');
  const direct = await report(EMPLOYER, FACT);
  await expect(direct.getByText(SOURCE, { exact: true })).toBeVisible();
  await expect(direct.getByText('They ask: “Python experience is a plus”', { exact: true })).toBeVisible();
  await expect(direct.getByText(/1 of 3/)).toBeVisible();
  await expect(
    direct.getByText('covered by your facts; 1 with skill evidence, years unchecked', { exact: true }),
  ).toBeVisible();
  await direct.getByText('Each ask, one by one').click();
  await direct.getByRole('button', { name: 'Terraform: skill evidence, years unchecked' }).press('Enter');
  await expect(direct.getByText(/requested duration not checked/)).toBeVisible();
  await direct.getByText('Each ask, one by one').click();
  await shot('board-report');
  expect((await worker.get('/api/tracker')).json.entries).toEqual([]);
  await direct.getByRole('button', { name: 'Back to the board' }).press('Enter');
  await direct.getByRole('button', { name: 'Close the board' }).press('Enter');
  await menu(page, 'Inventory');
  await page.getByRole('button', { name: new RegExp(TITLE + '.*' + EMPLOYER) }).press('Enter');
  const inventory = await report(EMPLOYER, FACT);
  await inventory.getByRole('button', { name: 'Back to the inventory' }).press('Enter');
  await inventory.getByRole('button', { name: 'Close the inventory' }).press('Enter');
  // Actual reduced-motion physical route to the currently visible fairway.
  await menu(page, 'Chart');
  await page
    .getByRole('dialog', { name: 'Your chart' })
    .getByRole('button', { name: 'Boat', exact: true })
    .press('Enter');
  await expect(stage).not.toHaveAttribute('data-dock', 'true');
  await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  const float = page.locator('.wl-fish-spot[data-slot="0"]');
  await expect(float).toBeVisible({ timeout: 60000 });
  await float.press('Enter');
  const wet = page.getByRole('dialog');
  await expect(wet.locator('.w-note-org')).toHaveText(EMPLOYER);
  await expect(wet.getByRole('list', { name: 'Posting evidence' })).toContainText(FACT);
  await expect(wet.getByRole('list', { name: 'Posting evidence' })).toContainText('Maintain Linux servers');
  await shot('wet-note');
  await wet.getByRole('button', { name: 'Read the posting' }).press('Enter');
  const caught = await report(EMPLOYER, FACT);
  await caught.getByRole('button', { name: 'Keep it in the logbook' }).press('Enter');
  await expect
    .poll(async () => (await worker.get('/api/tracker')).json.entries)
    .toEqual([expect.objectContaining({ jobId: picked, stage: 'shortlisted', company: EMPLOYER })]);
  await caught.getByRole('button', { name: 'Write the letter' }).press('Enter');
  await expect(caught.getByRole('heading', { name: 'The letter' })).toBeVisible();
  await expect(caught.getByText(FACT, { exact: true })).toBeVisible();
  await caught.getByLabel('Why this company').fill(WHY);
  await caught.getByLabel('Closing').fill(CLOSING);
  await caught.getByRole('button', { name: 'Write the letter', exact: true }).press('Enter');
  await expect(caught.getByRole('region', { name: 'Cover letter' })).toContainText(FACT);
  const saved = (await worker.get(`/api/jobs/${picked}/draft`)).json;
  expect(saved).toMatchObject({ jobId: picked, text: expect.stringContaining(FACT) });
  expect(saved.text).toContain(EMPLOYER);
  expect(saved.bullets[0]).toMatchObject({ factId: 'fixture-linux', versionId: 'fixture-linux-v1' });
  expect((await worker.get(`/api/jobs/${other}/draft`)).status).toBe(404);
  await shot('draft');
  await caught.getByRole('button', { name: 'Back to the page' }).press('Enter');
  await caught.getByRole('button', { name: 'Close the logbook' }).press('Enter');
  await menu(page, 'Wheelhouse');
  await expect(stage).toHaveAttribute('data-dock', 'true', { timeout: 60000 });
  // The frame-pose debug attribute is deliberately demo-only. The stateful UI must
  // keep the same live world canvas, shared wharf and actual projected desk.
  expect(await canvas.evaluate((el) => el === document.querySelector('.wl-stage canvas'))).toBe(true);
  await expect(stage).toHaveAttribute('data-shown', 'live');
  await expect(page.locator('.wl-stage')).toHaveAttribute('data-wharf', 'shared');
  const desk = page.locator('button[data-station="desk"]');
  await expect(desk).toBeVisible();
  await desk.press('Enter');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(TITLE + '.*' + EMPLOYER) })
    .press('Enter');
  await report(EMPLOYER, FACT);
  // Actual supported edit retains every old quote but appends a new requirement.
  // Until a genuinely fresh extraction, none of the prior findings are current.
  expect(
    (await worker.put(`/api/jobs/${picked}/description`, { text: SOURCE + ' Must operate Go services.' }))
      .status,
  ).toBe(200);
  const fresh = await browser.newContext({
    baseURL,
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  try {
    await wire(fresh);
    const p = await fresh.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto('/?renderer=webgl');
    await expect(p.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
    await menu(p, 'Board');
    await p.getByRole('button', { name: new RegExp(TITLE + '.*' + EMPLOYER) }).press('Enter');
    const evidence = p.getByRole('region', { name: 'Whether to apply' });
    await expect(evidence).toContainText('The posting changed.');
    await expect(evidence).not.toContainText(FACT);
    await expect(evidence).not.toContainText('Python experience is a plus');
    const img = await p.screenshot({ path: info.outputPath('stale-report.png'), scale: 'css' });
    await info.attach('stale-report', { body: img, contentType: 'image/png' });
    await p.getByRole('button', { name: 'Write the letter' }).press('Enter');
    await expect(p.getByRole('region', { name: 'Cover letter' })).toContainText(FACT);
    await expect(p.getByText('Your saved letter is unchanged.')).toBeVisible();
    await expect(
      p.getByText('No verified opening to suggest from your facts.', { exact: true }),
    ).toBeVisible();
    await p.getByLabel('Why this company').fill(WHY);
    await p.getByLabel('Closing').fill(CLOSING);
    await p.getByRole('button', { name: 'Write the letter again', exact: true }).press('Enter');
    await expect(p.getByRole('alert')).toBeVisible();
    expect((await worker.get(`/api/jobs/${picked}/draft`)).json.id).toBe(saved.id);
  } finally {
    await fresh.close();
  }
  expect(
    calls.some((c) => c.method === 'POST' && c.path === `/api/triage/${picked}` && c.status === 200),
  ).toBe(true);
  expect(calls.some((c) => c.method === 'POST' && c.path === `/api/jobs/${other}/draft`)).toBe(false);
  expect(errors).toEqual([]);
});
