import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// Unit 8: the sources manager. Nothing here may reach a real job board: adding,
// editing, deleting and saved searches use the real API (which fetches nothing
// for them), while scans and "Add anyway" are answered by route mocks.

const COMPANY = 'Example Boardworks';
const SEARCH = 'Example platform search';

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Leaves the shared database as the other specs expect it. */
async function cleanUp(request: APIRequestContext) {
  const { sources } = await (await request.get('/api/sources')).json();
  for (const source of sources) {
    if (source.company.startsWith('Example Board')) {
      expect((await request.delete(`/api/sources/${source.id}`)).ok()).toBeTruthy();
    }
  }
  const { presets } = await (await request.get('/api/search-presets')).json();
  for (const preset of presets) {
    expect((await request.delete(`/api/search-presets/${preset.id}`)).ok()).toBeTruthy();
  }
}

for (const scheme of ['light', 'dark'] as const) {
  test(`sources manager (${scheme})`, async ({ page, request }, info) => {
    await cleanUp(request);
    await page.emulateMedia({ colorScheme: scheme });
    const shot = (name: string) =>
      page.screenshot({
        path: `artifacts/unit-8/${info.project.name}-${scheme}-${name}.png`,
        animations: 'disabled',
      });

    // What only a scan can produce is layered onto the real list.
    let scanned = false;
    let added = false;
    await page.route(
      (url) => url.pathname === '/api/sources',
      async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const response = await route.fetch();
        const body = await response.json();
        for (const source of body.sources) {
          if (!source.company.startsWith('Example Board')) continue;
          source.last_scanned_at = new Date().toISOString();
          source.last_error = scanned ? null : 'HTTP 404 Not Found';
          source.last_result = scanned
            ? { fetched: 12, ingested: 2, duplicates: 1, filtered: 9 }
            : null;
          source.matched_count = 2;
        }
        body.filtered_audit = [
          {
            id: 'e2e-filtered',
            url: 'https://jobs.example.com/example-boardworks/7',
            company: COMPANY,
            title: 'Account Executive <b>not bold</b> with-a-very-long-unbroken-token-abcdefghijklmnopqrstuvwxyz',
            location: 'Remote, US',
            reason_code: 'TITLE_NOT_TARGET',
            reason_detail: 'title does not match the target roles',
            source_type: 'ats_board',
            created_at: new Date().toISOString(),
            job_id: added ? 'e2e-job' : null,
          },
        ];
        await route.fulfill({ response, json: body });
      },
    );
    await page.route('**/api/sources/scan', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      scanned = true;
      const counts = { fetched: 12, ingested: 2, duplicates: 1, filtered: 9 };
      await route.fulfill({
        json: {
          sync_run_id: 'e2e',
          sources_scanned: 1,
          items_fetched: 12,
          items_ingested: 2,
          items_filtered: 9,
          items_errored: 0,
          results: [{ source_id: 'e2e', company: COMPANY, counts, error: null }],
        },
      });
    });
    await page.route('**/api/sources/filtered/*/add', async (route) => {
      added = true;
      await route.fulfill({ json: { job_id: 'e2e-job', created: true } });
    });

    await page.goto('/sources');
    const view = page.getByTestId('sources-view');
    await expect(view.getByRole('heading', { name: 'Sources', level: 1 })).toBeVisible();

    // Add.
    await view.getByRole('button', { name: 'Add source', exact: true }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('Company').fill(COMPANY);
    await dialog.getByLabel('Job board address').fill('https://jobs.ashbyhq.com/example-boardworks');
    await expect(
      dialog.getByRole('switch', { name: 'Read the embedded board' }),
    ).toHaveAttribute('aria-checked', 'false');
    await noSidewaysScroll(page);
    await shot('1-add');
    await dialog.getByRole('button', { name: 'Add source' }).click();
    await expect(dialog).toBeHidden();

    const card = view.getByRole('listitem').filter({ hasText: COMPANY }).first();
    await expect(card.getByText("The job board wasn't found. Check the board address.")).toBeVisible();
    await expect(card.getByRole('link', { name: 'Job board' })).toHaveAttribute(
      'href',
      'https://jobs.ashbyhq.com/example-boardworks',
    );
    await noSidewaysScroll(page);
    await shot('2-error');

    // Edit: opt in to the embedded board and rename.
    await card.getByRole('button', { name: `Edit ${COMPANY}` }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('switch', { name: 'Read the embedded board' }).click();
    await dialog.getByLabel('Notes').fill('Example note');
    await noSidewaysScroll(page);
    await shot('3-edit');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();
    await expect(card.getByText('Embedded board', { exact: true })).toBeVisible();

    // Pause, then scan just this one.
    await card.getByRole('switch', { name: `Include ${COMPANY} in scans` }).click();
    await expect(card.getByText('Paused', { exact: true })).toBeVisible();
    const scanRequest = page.waitForRequest('**/api/sources/scan');
    await card.getByRole('button', { name: `Scan ${COMPANY} now` }).click();
    expect((await scanRequest).postDataJSON()).toHaveProperty('source_id');
    await expect(card.getByText('Scanning…')).toBeVisible();
    await shot('4-scanning');
    await expect(card.getByText('12 found · 2 new · 9 filtered out · 1 already saved')).toBeVisible();
    await noSidewaysScroll(page);
    await shot('5-scanned');

    // Filtered postings are plain text, and one can be kept.
    await view.getByRole('button', { name: /Filtered out by scans/ }).click();
    const posting = view.getByTestId('filtered-posting');
    await expect(posting.getByText(/<b>not bold<\/b>/)).toBeVisible();
    await expect(posting.getByText("Title isn't one you're looking for")).toBeVisible();
    await posting.scrollIntoViewIfNeeded();
    await noSidewaysScroll(page);
    await shot('6-filtered');
    await posting.getByRole('button', { name: /anyway$/ }).click();
    await expect(posting.getByText('In your jobs')).toBeVisible();
    await expect(posting.getByRole('button', { name: 'Open job' })).toBeVisible();

    // Saved searches.
    await view.getByRole('button', { name: 'Add starter searches' }).click();
    await expect(view.getByRole('button', { name: /^Edit search / })).toHaveCount(3);
    await view.getByRole('button', { name: 'New search' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(SEARCH);
    await dialog.getByLabel('Search').fill('"platform engineer" hiring');
    await dialog.getByRole('button', { name: 'Save search' }).click();
    await expect(dialog).toBeHidden();
    await expect(view.getByRole('link', { name: `Search X for ${SEARCH}` })).toHaveAttribute(
      'href',
      /^https:\/\/x\.com\/search\?q=%22platform\+engineer%22\+hiring/,
    );
    await view.getByRole('button', { name: `Edit search ${SEARCH}` }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Search').fill('site reliability hiring');
    await dialog.getByRole('button', { name: 'Save search' }).click();
    await expect(view.getByText('site reliability hiring')).toBeVisible();
    await view.getByText('site reliability hiring').scrollIntoViewIfNeeded();
    await noSidewaysScroll(page);
    await shot('7-searches');
    await view.getByRole('button', { name: `Delete search ${SEARCH}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete search' }).click();
    await expect(view.getByText(SEARCH)).toHaveCount(0);

    // Delete: asks first and says the jobs stay.
    await card.getByRole('button', { name: `Delete ${COMPANY}` }).click();
    dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/Its 2 saved jobs stay in your jobs/)).toBeVisible();
    await noSidewaysScroll(page);
    await shot('8-delete');
    await dialog.getByRole('button', { name: 'Delete source' }).click();
    await expect(view.getByRole('heading', { name: COMPANY })).toHaveCount(0);
    const { sources } = await (await request.get('/api/sources')).json();
    expect(sources.map((s: { company: string }) => s.company)).not.toContain(COMPANY);

    // A refetch can still be inside the /api/sources handler when the page closes.
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    await cleanUp(request);
  });
}
