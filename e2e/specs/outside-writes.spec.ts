import { expect, test } from '@playwright/test';

// Google Drive Docs (EVO-25) and Google Calendar (EVO-26) outside writes were removed;
// confirmed Gmail drafts remain guarded until EVO-27b.

const tempJobIds: string[] = [];

async function addJob(request: import('@playwright/test').APIRequestContext, slug: string) {
  const added = await request.post('/api/jobs', {
    data: {
      url: `https://example.com/jobs/${slug}`,
      company: `Guard Fixtures ${slug}`,
      title: `Guard Engineer ${slug}`,
    },
  });
  expect(added.ok()).toBeTruthy();
  const id = (await added.json()).id as string;
  tempJobIds.push(id);
  return id;
}

test.afterEach(async ({ request }) => {
  // Remove throwaway jobs (and their email_drafts) so shared triage specs see a clean queue.
  for (const id of tempJobIds.splice(0)) {
    await request.delete(`/api/jobs/${id}?confirm=true`);
  }
});

test('unconfirmed email draft saves locally without triggering a Google write', async ({
  page,
  request,
}) => {
  const id = await addJob(request, `unconfirmed-${Date.now()}`);
  const confirmedDrafts: unknown[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/email-draft$/.test(req.url())) {
      const body = req.postDataJSON();
      if (body?.confirmed) confirmedDrafts.push(body);
    }
  });

  await page.goto(`/jobs/${id}`);
  await page.getByRole('tab', { name: 'Activity' }).click();
  await page.getByRole('textbox', { name: 'To', exact: true }).fill('recruiting@example.com');
  await expect(page.getByRole('button', { name: /Save to Gmail Drafts/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Save draft here' }).click();
  await expect(page.getByText('Draft here only')).toBeVisible();

  await page.waitForTimeout(300);
  expect(confirmedDrafts).toEqual([]);
  const writes = await (await request.get('/api/outside-writes')).json();
  expect(writes.writes).toEqual([]);
});

test('settings show Gmail limits and no Drive folders card', async ({ page, request }) => {
  await page.goto('/settings');
  const writes = page.getByTestId('outside-writes-card');
  await expect(writes).toContainText('Gmail drafts');
  await expect(writes).not.toContainText('today (Docs)');
  await expect(page.getByTestId('drive-folders-card')).toHaveCount(0);

  const driveRoute = await request.get('/api/settings/drive-folders');
  expect([404, 405]).toContain(driveRoute.status());
});

test('a confirmed Gmail draft write without the confirm header is refused', async ({ request }) => {
  const id = await addJob(request, `noconfirm-${Date.now()}`);
  const res = await request.post(`/api/jobs/${id}/email-draft`, {
    data: {
      to: 'recruiting@example.com',
      subject: 'Hello',
      body: 'Follow up',
      confirmed: true,
    },
  });
  expect(res.status()).toBe(428);
  expect((await res.json()).code).toBe('CONFIRM_REQUIRED');
  const writes = await (await request.get('/api/outside-writes')).json();
  expect(writes.writes).toEqual([]);
});

test('confirming a Gmail draft write sends the confirm header and idempotency key', async ({
  page,
  request,
}) => {
  const id = await addJob(request, `confirm-${Date.now()}`);
  const headers: Record<string, string>[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/email-draft$/.test(req.url())) headers.push(req.headers());
  });

  await page.goto(`/jobs/${id}`);
  await page.getByRole('tab', { name: 'Activity' }).click();
  await page.getByRole('textbox', { name: 'To', exact: true }).fill('recruiting@example.com');
  await page.getByRole('checkbox', { name: /I have reviewed the recipient/ }).check();
  await page.getByRole('button', { name: /Save to Gmail Drafts/ }).click();

  await expect(page.getByText('Connect Google in Settings first').first()).toBeVisible();
  expect(headers).toHaveLength(1);
  expect(headers[0]['x-careeros-confirm']).toBe('true');
  expect(headers[0]['idempotency-key']).toBeTruthy();
});
