/** Unit 1: the jobs list (filters, saved views, bulk changes, quick add) and the board. */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

interface ApiJob {
  id: string;
  company: string;
}

/** Specs share one database, so each project uses its own company and cleans up. */
const companyFor = (project: string) => `Unit One ${project} Co`;

async function myJobs(request: APIRequestContext, company: string): Promise<ApiJob[]> {
  const res = await request.get('/api/jobs?limit=200&include_archived=true');
  const { jobs } = (await res.json()) as { jobs: ApiJob[] };
  return jobs.filter((j) => j.company === company);
}

async function cleanUp(request: APIRequestContext, company: string) {
  for (const job of await myJobs(request, company)) {
    await request.delete(`/api/jobs/${job.id}?confirm=true`);
  }
  const { views } = await (await request.get('/api/saved-views')).json();
  for (const view of views as { id: string; name: string }[]) {
    if (view.name.startsWith(company)) await request.delete(`/api/saved-views/${view.id}`);
  }
}

async function addJobs(request: APIRequestContext, company: string, project: string) {
  const jobs = ['Alpha Engineer', 'Beta Engineer', 'Gamma Analyst'].map((title, n) => ({
    url: `https://jobs.example.com/unit-1/${project}/${n}`,
    company,
    title,
    location: n === 2 ? 'Lisbon' : 'Remote - US',
    jd_text: 'Keep the platform healthy.',
  }));
  await request.post('/api/jobs/ingest', { data: { jobs } });
}

async function expectNoSidewaysScroll(page: Page, name: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name} overflows horizontally`).toBeLessThanOrEqual(0);
}

async function shoot(page: Page, name: string, project: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(450);
    await expectNoSidewaysScroll(page, name);
    await page.screenshot({ path: `artifacts/u1-${name}-${project}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

let errors: string[] = [];

test.beforeEach(async ({ page, request }, info) => {
  errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await cleanUp(request, companyFor(info.project.name));
});

test.afterEach(async ({ request }, info) => {
  await cleanUp(request, companyFor(info.project.name));
  expect(errors).toEqual([]);
});

test('quick add takes a description and says when a job already exists', async ({ page }, info) => {
  const project = info.project.name;
  const company = companyFor(project);
  await page.goto('/saved');
  const open = () =>
    page.getByTestId('jobs-view').getByRole('button', { name: 'Add job', exact: true }).click();
  const fill = async (description: string) => {
    await page.getByLabel('Job posting URL').fill(`https://jobs.example.com/unit-1/${project}/quick`);
    await page.getByLabel('Role title').fill('Quick Engineer');
    await page.getByLabel('Company name').fill(company);
    await page.getByLabel('Job location').fill('Porto');
    await page.getByLabel('Pasted description').fill(description);
  };

  await open();
  await fill('x'.repeat(20_001));
  await expect(page.getByText('Shorten the description')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add to queue' })).toBeDisabled();
  await page.getByLabel('Pasted description').fill('Run the queue.<script>alert(1)</script>');
  await shoot(page, 'quick-add', project);
  await page.getByRole('button', { name: 'Add to queue' }).click();
  await expect(page).toHaveURL(/\/jobs\//);
  await expect(page.getByTestId('job-page').getByText('Run the queue.')).toBeVisible();

  await page.goto('/saved');
  await open();
  await fill('A different description.');
  await page.getByRole('button', { name: 'Add to queue' }).click();
  const form = page.getByTestId('quick-add-form');
  await expect(form.getByText(`You already have this job: Quick Engineer at ${company}.`)).toBeVisible();
  await expect(form.getByText(/yours was not saved/)).toBeVisible();
  await form.getByRole('button', { name: 'Open job' }).click();
  await expect(page).toHaveURL(/\/jobs\//);
});

test('filters live in the URL, can be saved as a view, and survive Back', async ({
  page,
  request,
}, info) => {
  const project = info.project.name;
  const company = companyFor(project);
  await addJobs(request, company, project);
  await page.goto('/saved');

  await page.getByRole('searchbox', { name: 'Search jobs' }).fill(company);
  await expect(page.getByText(/^3 of \d+ jobs$/)).toBeVisible();
  await page.getByRole('button', { name: 'Filters' }).click();
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await sheet.getByLabel('Filter by location').fill('lisbon');
  await shoot(page, 'filters', project);
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(page).toHaveURL(/loc=lisbon/);
  await expect(page.getByText(/^1 of \d+ jobs$/)).toBeVisible();

  await page.getByRole('combobox', { name: 'Sort jobs' }).click();
  await page.getByRole('option', { name: 'Company' }).click();
  await expect(page).toHaveURL(/sort=company/);

  await page.getByRole('button', { name: /Gamma Analyst/ }).click();
  await expect(page).toHaveURL(/\/jobs\//);
  await page.goBack();
  await expect(page).toHaveURL(/loc=lisbon/);
  await expect(page.getByRole('searchbox', { name: 'Search jobs' })).toHaveValue(company);

  await page.getByRole('button', { name: 'Save view' }).click();
  await page.getByLabel('View name').fill(`${company} Lisbon`);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const chip = page.getByRole('button', { name: `${company} Lisbon`, exact: true });
  await expect(chip).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/saved');
  await chip.click();
  await expect(page).toHaveURL(/loc=lisbon/);
  await expect(page.getByText(/^1 of \d+ jobs$/)).toBeVisible();

  await page.getByRole('button', { name: 'Edit views' }).click();
  const views = page.getByRole('dialog', { name: 'Saved views' });
  await views.getByLabel(`Name of saved view ${company} Lisbon`).fill(`${company} Portugal`);
  await views.getByRole('button', { name: 'Rename' }).click();
  await expect(views.getByLabel(`Name of saved view ${company} Portugal`)).toBeVisible();
  await views.getByRole('button', { name: 'Delete' }).click();
  await views.getByRole('button', { name: 'Really delete' }).click();
  await expect(page.getByRole('button', { name: `${company} Portugal` })).toHaveCount(0);
});

test('bulk changes confirm, report, and archived jobs can be restored', async ({
  page,
  request,
}, info) => {
  const project = info.project.name;
  const company = companyFor(project);
  await addJobs(request, company, project);
  await page.goto(`/saved?q=${encodeURIComponent(company)}`);
  await expect(page.getByText(/^3 of \d+ jobs$/)).toBeVisible();

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const bar = page.getByRole('region', { name: 'Bulk actions' });
  await bar.getByRole('button', { name: 'Select all 3' }).click();
  await expect(bar.getByText('3 selected')).toBeVisible();
  await shoot(page, 'bulk', project);

  await bar.getByRole('button', { name: 'Tag', exact: true }).click();
  await page.getByLabel('Tag for selected jobs').fill('bulk tag');
  await page.getByRole('button', { name: 'Add tag' }).click();
  await expect(page.getByText('Tagged "bulk tag": 3 of 3')).toBeVisible();

  await bar.getByRole('button', { name: 'Select all 3' }).click();
  await bar.getByLabel('Set stage for selected jobs').selectOption('applied');
  const confirm = page.getByRole('dialog');
  await expect(confirm.getByText('Move 3 jobs to Applied?')).toBeVisible();
  await confirm.getByRole('button', { name: 'Move 3 jobs' }).click();
  await expect(page.getByText('Moved to Applied: 3 of 3')).toBeVisible();

  // One job refused by the server is named, and stays selected.
  await page.route('**/api/jobs/bulk', async (route) => {
    const { job_ids } = route.request().postDataJSON() as { job_ids: string[] };
    await route.fulfill({
      json: { updated: job_ids.slice(1), failed: [{ job_id: job_ids[0], error: 'database is busy' }] },
    });
  });
  await bar.getByRole('button', { name: 'Select all 3' }).click();
  await bar.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive 3 jobs' }).click();
  await expect(page.getByRole('alert')).toContainText('Archived 2 of 3. 1 not changed');
  await expect(page.getByRole('alert')).toContainText('database is busy');
  await expect(bar.getByText('1 selected')).toBeVisible();
  await page.unroute('**/api/jobs/bulk');

  await bar.getByRole('button', { name: 'Select all 3' }).click();
  await bar.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive 3 jobs' }).click();
  await expect(page.getByText(/^0 of \d+ jobs$/)).toBeVisible();

  // Archived jobs leave the board too.
  await page.goto(`/saved?view=pipeline&q=${encodeURIComponent(company)}`);
  await expect(page.getByTestId('tracker-view')).toBeVisible();
  await expect(page.getByTestId('board-card')).toHaveCount(0);

  await page.goto(`/saved?archived=true&q=${encodeURIComponent(company)}`);
  await expect(page.getByText('3 of 3 archived jobs')).toBeVisible();
  await page.getByRole('button', { name: `Restore Alpha Engineer at ${company}` }).click();
  await expect(page.getByText('2 of 2 archived jobs')).toBeVisible();
});

/** Drags from one point to another as a finger (on phones) or a mouse would. */
async function drag(
  page: Page,
  touch: boolean,
  from: { x: number; y: number },
  to: () => Promise<{ x: number; y: number }>,
) {
  const along = (end: { x: number; y: number }, i: number) => ({
    x: from.x + ((end.x - from.x) * i) / 8,
    y: from.y + ((end.y - from.y) * i) / 8,
  });
  if (!touch) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 12, from.y + 12, { steps: 3 });
    const end = await to();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    await page.mouse.up();
    return;
  }
  // Real touch events, so the browser's own scrolling and `touch-action` apply.
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });
  await send('touchStart', [from]);
  await send('touchMove', [{ x: from.x + 12, y: from.y + 12 }]);
  const end = await to();
  for (let i = 1; i <= 8; i++) await send('touchMove', [along(end, i)]);
  await send('touchEnd', []);
  await cdp.detach();
}

test('cards move between stages by drag or menu, and a refused move rolls back', async ({
  page,
  request,
}, info) => {
  const project = info.project.name;
  const phone = project === 'mobile';
  const company = companyFor(project);
  await addJobs(request, company, project);
  for (const job of await myJobs(request, company)) {
    await request.patch('/api/tracker', { data: { jobId: job.id, stage: 'shortlisted' } });
  }

  await page.goto(`/saved?view=pipeline&q=${encodeURIComponent(company)}`);
  const column = (name: string) => page.getByRole('region', { name: `${name} column` });
  await expect(column('Jobs').getByTestId('board-card')).toHaveCount(3);
  await shoot(page, 'board', project);

  const card = column('Jobs').getByTestId('board-card').filter({ hasText: 'Alpha Engineer' });
  const handle = card.getByTestId('drag-handle');
  // Centred: "scroll if needed" would leave a handle under the phone's tab bar.
  await handle.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await handle.boundingBox())!;
  await drag(page, phone, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, async () => {
    // The dock appears once the drag starts, with every stage in reach.
    const target = page.getByTestId('drop-dock').getByText('Interview');
    await expect(target).toBeVisible();
    await page.screenshot({ path: `artifacts/u1-dragging-${project}.png` });
    const t = (await target.boundingBox())!;
    return { x: t.x + t.width / 2, y: t.y + t.height / 2 };
  });
  await expect(column('Interview').getByTestId('board-card')).toHaveCount(1);
  await expect(page.getByTestId('drop-dock')).toHaveCount(0);
  await page.reload();
  await expect(column('Interview').getByText('Alpha Engineer')).toBeVisible();

  // The stage menu does the same without dragging.
  await page
    .getByRole('combobox', { name: `Change stage for Beta Engineer at ${company}` })
    .selectOption('applied');
  await expect(column('Applied').getByText('Beta Engineer')).toBeVisible();

  await page.route('**/api/tracker', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ status: 500, json: { error: 'database is busy', code: 'DATABASE_ERROR' } })
      : route.continue(),
  );
  await page
    .getByRole('combobox', { name: `Change stage for Gamma Analyst at ${company}` })
    .selectOption('offer');
  await expect(page.getByRole('alert')).toContainText('database is busy');
  await expect(column('Jobs').getByText('Gamma Analyst')).toBeVisible();
  await expect(column('Offer').getByTestId('board-card')).toHaveCount(0);
  await page.unroute('**/api/tracker');

  if (phone) {
    // Away from the handle, a swipe still scrolls the board instead of dragging.
    const scroller = page.getByTestId('board-scroller');
    await scroller.evaluate((el) => el.scrollTo({ left: 0 }));
    await scroller.scrollIntoViewIfNeeded();
    const area = (await column('Jobs').boundingBox())!;
    const from = { x: area.x + area.width - 60, y: area.y + 20 };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.synthesizeScrollGesture', {
      ...from,
      xDistance: -180,
      gestureSourceType: 'touch',
    });
    await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(60);
    await expect(page.getByTestId('drop-dock')).toHaveCount(0);
  }
});
