import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// Google can't run here, so emails and calendar events are mocked on top of the
// real Today response. Everything else uses the real API.

async function expectNoSidewaysScroll(page: Page, where: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${where} overflows horizontally`).toBeLessThanOrEqual(0);
}

async function snapshot(page: Page, name: string, project: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(350);
    await page.screenshot({
      path: `artifacts/unit9-${name}-${project}-${scheme}.png`,
      fullPage: true,
    });
    await expectNoSidewaysScroll(page, name);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

async function addJob(request: APIRequestContext, slug: string, company: string) {
  const res = await request.post('/api/jobs', {
    data: { url: `https://example.com/jobs/${slug}`, company, title: 'Platform Engineer' },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).id as string;
}

async function track(request: APIRequestContext, data: Record<string, unknown>) {
  const res = await request.patch('/api/tracker', { data });
  expect(res.ok()).toBeTruthy();
}

async function mockGoogle(page: Page, jobId: string) {
  await page.route('**/api/today?**', async (route) => {
    const real = await (await route.fetch()).json();
    const inTwoDays = new Date(Date.now() + 2 * 86_400_000).toISOString();
    await route.fulfill({
      json: {
        ...real,
        unreadReplies: [
          {
            threadId: 'row-1',
            mailThreadId: '18c0ffee', provider: 'gmail_legacy',
            jobId,
            company: 'Reply Fixtures',
            role: 'Platform Engineer',
            sender: 'Recruiter <recruiting@example.com>',
            subject: 'Next steps for the platform role with a rather long subject line',
            snippet: 'Are you free Tuesday? <b>not bold</b>',
            receivedAt: new Date(Date.now() - 3_600_000).toISOString(),
          },
        ],
        agenda: [
          {
            id: 'event-1',
            jobId,
            kind: 'interview',
            title: 'Interview with Reply Fixtures',
            startsAt: inTwoDays,
            endsAt: inTwoDays,
            location: 'Zoom Meeting Room 4',
            htmlLink: null,
          },
        ],
      },
    });
  });
}

test('today shows what needs you; follow-ups, goal and funnel work', async ({
  page,
  request,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const project = info.project.name;
  const snoozed = `Snooze Fixtures ${project}`;
  const finished = `Done Fixtures ${project}`;
  const first = await addJob(request, `unit9-a-${project}`, snoozed);
  const second = await addJob(request, `unit9-b-${project}`, finished);
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  await track(request, { jobId: first, stage: 'applied', nextFollowUpAt: yesterday });
  await track(request, { jobId: second, stage: 'interviewing', nextFollowUpAt: yesterday });
  expect((await request.put('/api/goals/weekly-applications', { data: { value: 0 } })).ok()).toBe(
    true,
  );

  try {
    await mockGoogle(page, first);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    const today = page.getByTestId('today-view');
    const gmail = today.getByRole('link', { name: /Open in Gmail/ });
    await expect(gmail).toHaveAttribute('href', 'https://mail.google.com/mail/u/0/#all/18c0ffee');
    await expect(gmail).toHaveAttribute('target', '_blank');
    await expect(today.getByText('Interview with Reply Fixtures')).toBeVisible();
    await expect(today.getByText('Zoom Meeting Room 4')).toBeVisible();
    await expect(today.getByRole('link', { name: /Open in Calendar/ })).toHaveCount(0);
    await expect(today.getByText('<b>not bold</b>', { exact: false })).toBeVisible();

    // Setting a goal that is already met celebrates once, not on every visit.
    const goal = today.getByTestId('goal-card');
    await goal.getByLabel('Applications each week').fill('1');
    await goal.getByRole('button', { name: 'Save goal' }).click();
    await expect(goal.getByText('Goal reached.')).toBeVisible();
    await expect(goal.locator('.confetti-piece').first()).toBeAttached();
    await expect(goal.getByText(/-day streak/)).toBeVisible();
    await snapshot(page, 'today', project);
    await page.reload();
    await expect(goal.getByText('Goal reached.')).toBeVisible();
    await expect(goal.locator('.confetti-piece')).toHaveCount(0);

    const funnel = today.getByRole('list', { name: 'Funnel' });
    await expect(funnel.getByRole('listitem')).toHaveCount(6);
    await expect(today.getByRole('list', { name: 'Applications per week' })).toBeVisible();

    // Snooze with a custom local time: the stored instant is that local time.
    const due = page.locator('#today-followups');
    await due.getByRole('button', { name: `Snooze ${snoozed} follow-up` }).click();
    const local = await page.evaluate(() => {
      const d = new Date();
      d.setDate(d.getDate() + 3);
      d.setHours(14, 30, 0, 0);
      const pad = (n: number) => String(n).padStart(2, '0');
      return {
        input: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T14:30`,
        iso: d.toISOString(),
      };
    });
    await due.getByLabel('Or pick a time').fill(local.input);
    await snapshot(page, 'snooze', project);
    await due.getByRole('button', { name: 'Set', exact: true }).click();
    await expect(due.getByText(snoozed)).toHaveCount(0);
    const stored = await (await request.get(`/api/jobs/${first}/activity`)).json();
    expect(stored.nextFollowUpAt).toBe(local.iso);
    await expect(page.locator('#today-upcoming').getByText(snoozed)).toBeVisible();

    await due.getByRole('button', { name: `Mark ${finished} follow-up done` }).click();
    await expect(page.getByText(`Follow-up with ${finished} marked done`)).toBeVisible();
    await expect(due.getByText(finished)).toHaveCount(0);

    // The job's timeline reads it as a follow-up.
    await page.goto(`/jobs/${second}?tab=activity`);
    await expect(page.getByTestId('job-page').getByText('Follow-up done')).toBeVisible();

    // A Today row opens the job on the matching tab.
    await page.goto('/');
    await page
      .locator('#today-moves')
      .getByRole('button', { name: new RegExp(finished) })
      .click();
    await expect(page).toHaveURL(new RegExp(`/jobs/${second}\\?tab=activity`));

    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Today at a glance' })
      .getByRole('button', { name: /saved to apply/ })
      .click();
    await expectNoSidewaysScroll(page, 'today');
    expect(errors).toEqual([]);
  } finally {
    await request.put('/api/goals/weekly-applications', { data: { value: 0 } });
    for (const id of [first, second]) await request.delete(`/api/jobs/${id}?confirm=true`);
  }
});
