import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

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
      path: `artifacts/unit3-${name}-${project}-${scheme}.png`,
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

async function openActivity(page: Page, jobId: string) {
  await page.goto(`/jobs/${jobId}`);
  const job = page.getByTestId('job-page');
  await job.getByRole('tab', { name: 'Activity' }).click();
  return job.getByRole('tabpanel', { name: 'Activity' });
}

async function remove(request: APIRequestContext, ids: string[]) {
  for (const id of ids) await request.delete(`/api/jobs/${id}?confirm=true`);
}

test('log activity, keep contacts, set the next step', async ({ page, request }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const project = info.project.name;
  const first = await addJob(request, `unit3-a-${project}`, `Activity Fixtures ${project}`);
  const second = await addJob(request, `unit3-b-${project}`, `Second Fixtures ${project}`);
  const name = `Sam Rivers ${project}`;

  const tab = await openActivity(page, first);

  // Outside the pipeline, linking email explains itself and offers to save.
  await expect(tab.getByRole('button', { name: 'Save this job' })).toBeVisible();
  await expect(tab.getByRole('button', { name: 'Link a thread' })).toHaveCount(0);

  // Timeline: add, edit, delete.
  const timeline = tab.getByRole('list', { name: 'Job timeline' });
  await tab.getByRole('button', { name: 'Log activity' }).click();
  const entry = tab.getByRole('form', { name: 'New entry' });
  await entry.getByRole('radio', { name: 'Call' }).click();
  await entry.getByLabel('What happened').fill('Intro call with the recruiter');
  await entry.getByLabel('Details').fill('Asked about the team.\nThey run a two week loop.');
  await snapshot(page, 'new-entry', project);
  await entry.getByRole('button', { name: 'Add to timeline' }).click();
  await expect(timeline).toContainText('Intro call with the recruiter');
  await tab.getByRole('button', { name: 'Edit entry Intro call with the recruiter' }).click();
  const editing = tab.getByRole('form', { name: 'Edit entry' });
  await editing.getByLabel('What happened').fill('Recruiter screen call');
  await editing.getByRole('button', { name: 'Save entry' }).click();
  await expect(timeline).toContainText('Recruiter screen call');
  await tab.getByRole('button', { name: 'Log activity' }).click();
  await tab.getByRole('form', { name: 'New entry' }).getByLabel('What happened').fill('Throwaway');
  await tab.getByRole('button', { name: 'Add to timeline' }).click();
  await tab.getByRole('button', { name: 'Delete entry Throwaway' }).click();
  await tab.getByRole('button', { name: 'Delete for good' }).click();
  await expect(timeline).not.toContainText('Throwaway');

  // Contacts: the server explains a bad field; links work.
  await tab.getByRole('button', { name: 'New contact' }).click();
  const form = tab.getByRole('form', { name: 'New contact' });
  await form.getByLabel('Name').fill(name);
  await form.getByLabel('Role').fill('Technical recruiter');
  await form.getByLabel('Email').fill('not-an-address');
  await form.getByRole('button', { name: 'Add contact' }).click();
  await expect(tab.getByRole('alert')).toContainText('email must be one address');
  await form.getByLabel('Email').fill('sam@example.com');
  await form.getByLabel('Phone').fill('+1 555 010 0100');
  await form.getByLabel('Profile link').fill('https://example.com/people/sam');
  await form.getByRole('button', { name: 'Add contact' }).click();
  const contacts = tab.getByRole('list', { name: 'Job contacts' });
  await expect(contacts).toContainText(name);
  await expect(contacts.getByRole('link', { name: 'sam@example.com' })).toHaveAttribute(
    'href',
    'mailto:sam@example.com',
  );
  await expect(contacts.getByRole('link', { name: '+1 555 010 0100' })).toHaveAttribute(
    'href',
    'tel:+15550100100',
  );
  await tab.getByRole('button', { name: `Write to ${name}` }).click();
  await expect(tab.getByLabel('To', { exact: true })).toHaveValue('sam@example.com');

  // The same person on another job, then removed from it again.
  const other = await openActivity(page, second);
  await other.getByRole('button', { name: 'Add a saved contact' }).click();
  await other.getByLabel('Search saved contacts').fill(name);
  await other.getByRole('button', { name: `Add ${name} to this job` }).click();
  const shared = other.getByRole('list', { name: 'Job contacts' });
  await expect(shared).toContainText(`Also on Activity Fixtures ${project}`);
  await other.getByRole('button', { name: `Edit ${name}` }).click();
  await other.getByRole('form', { name: `Edit ${name}` }).getByLabel('Role').fill('Recruiting lead');
  await other.getByRole('button', { name: 'Save contact' }).click();
  await expect(shared).toContainText('Recruiting lead');
  await other.getByRole('button', { name: `Remove ${name} from this job` }).click();
  await other.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(shared).toHaveCount(0);

  // Next step: saved, survives a reload, and joins the pipeline.
  const again = await openActivity(page, first);
  await expect(again.getByRole('list', { name: 'Job contacts' })).toContainText('Recruiting lead');
  await again.getByRole('button', { name: 'In 3 days' }).click();
  await again.getByLabel('Application notes').fill('Referred by a former teammate.');
  await again.getByRole('button', { name: 'Save next step' }).click();
  await expect(page.getByTestId('toast-viewport')).toContainText('Next step saved');
  await expect(again.getByRole('list', { name: 'Job timeline' })).toContainText(
    'Added to pipeline as Jobs',
  );
  await expect(again.getByRole('button', { name: 'Link a thread' })).toBeEnabled();
  await again.getByRole('button', { name: 'Link a thread' }).click();
  await expect(again.getByText('No unlinked threads.')).toBeVisible();

  // Google isn't connected: the draft text is kept, and nothing is claimed sent.
  await again.getByLabel('To', { exact: true }).fill('sam@example.com');
  await again.getByLabel('Body').fill('Thanks for the call today.');
  await again.getByRole('checkbox').check();
  await again.getByRole('button', { name: /Save to Gmail Drafts/ }).click();
  await expect(again.locator('#activity-draft').getByRole('alert')).toContainText(
    'Your draft text is saved here.',
  );
  await expect(again.getByRole('link', { name: 'Open Gmail drafts' })).toHaveCount(0);
  await expect(again.locator('#activity-draft')).toContainText('Draft here only');

  await page.reload();
  await page.getByRole('tab', { name: 'Activity' }).click();
  await expect(again.getByLabel('Application notes')).toHaveValue('Referred by a former teammate.');
  await expect(again.getByLabel('Follow up on')).not.toHaveValue('');
  await expect(again.getByLabel('Body')).toHaveValue('Thanks for the call today.');
  await expect(again.getByRole('list', { name: 'Job timeline' })).toContainText(
    'Recruiter screen call',
  );
  await snapshot(page, 'activity', project);

  // Delete the contact for good.
  await again.getByRole('button', { name: `Delete ${name}` }).click();
  await again.getByRole('button', { name: 'Delete for good' }).click();
  await expect(again.getByRole('list', { name: 'Job contacts' })).toHaveCount(0);

  await remove(request, [first, second]);
  expect(errors).toEqual([]);
});

// Google can't run locally, so its data and calls are mocked at the browser.
test('linked email, calendar events and reminder kinds', async ({ page, request }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const project = info.project.name;
  const id = await addJob(request, `unit3-google-${project}`, `Mail Fixtures ${project}`);
  expect((await request.patch('/api/tracker', { data: { jobId: id } })).ok()).toBeTruthy();

  const subject = 'Re: an unusually long subject line about scheduling the onsite interview loop';
  const thread = {
    id: 'row-1',
    thread_id: 'thread-1',
    subject,
    from_email: 'Recruiting Team <recruiting-team-with-a-long-name@example.com>',
    snippet: 'It&#39;s <script>alert(1)</script> time to pick a slot',
    needs_reply: true,
    last_message_at: '2026-11-20T15:00:00.000Z',
    link_source: 'auto',
  };
  let linked = [thread];
  const links: unknown[] = [];
  const reminders: { kind: string }[] = [];

  await page.route(`**/api/jobs/${id}`, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: {
        ...body,
        gmail_threads: linked,
        calendar_events: [
          {
            id: 'evt-1',
            kind: 'interview',
            title: 'Onsite interview',
            starts_at: '2099-01-05T17:00:00Z',
            ends_at: '2099-01-05T18:00:00Z',
            location: 'https://video.example.com/call',
            source: 'caldav',
            sync_state: 'synced',
            html_link: null,
            notes: 'Bring questions',
          },
        ],
      },
    });
  });
  await page.route('**/api/gmail-threads/unlinked*', (route) =>
    route.fulfill({
      json: {
        total: 1,
        threads: [{ ...thread, id: 'row-2', thread_id: 'thread-2', subject: 'Coffee chat' }],
      },
    }),
  );
  await page.route('**/api/gmail-threads/*/application', async (route) => {
    const body = route.request().postDataJSON();
    links.push({ url: new URL(route.request().url()).pathname, ...body });
    if (body.applicationId === null) linked = [];
    await route.fulfill({ json: { id: 'row', applicationId: body.applicationId } });
  });
  await page.route('**/api/jobs/*/calendar-reminder', async (route) => {
    reminders.push(route.request().postDataJSON());
    await route.fulfill({ json: {} });
  });

  const tab = await openActivity(page, id);
  await expect(tab.getByText('Needs reply')).toBeVisible();
  await expect(tab.getByText("It's <script>alert(1)</script> time to pick a slot")).toBeVisible();
  await expect(tab.getByRole('link', { name: `Open in Gmail: ${subject}` })).toHaveAttribute(
    'href',
    'https://mail.google.com/mail/u/0/#all/thread-1',
  );
  await expect(tab.getByText('Onsite interview', { exact: true })).toBeVisible();
  await expect(tab.getByText('https://video.example.com/call')).toBeVisible();
  await expect(tab.getByRole('link', { name: /Open in Calendar/ })).toHaveCount(0);
  await snapshot(page, 'linked', project);

  await tab.getByRole('button', { name: 'Link a thread' }).click();
  await tab.getByRole('button', { name: 'Link Coffee chat' }).click();
  await expect.poll(() => links.length).toBe(1);
  await snapshot(page, 'picker', project);
  await tab.getByRole('button', { name: `Unlink ${subject}` }).click();
  await expect(tab.getByText('No Gmail threads linked yet.', { exact: false })).toBeVisible();
  expect(links).toEqual([
    { url: '/api/gmail-threads/row-2/application', applicationId: expect.any(String) },
    { url: '/api/gmail-threads/row-1/application', applicationId: null },
  ]);

  await expect(tab.getByText('also sets this job’s follow-up date')).toBeVisible();
  await tab.getByRole('radio', { name: 'Prep' }).click();
  await tab.getByLabel('Location (optional)').fill('Zoom');
  await tab.getByRole('button', { name: 'Add calendar reminder' }).click();
  await expect.poll(() => reminders.map((r) => r.kind)).toEqual(['prep']);

  await remove(request, [id]);
  expect(errors).toEqual([]);
});
