import { expect, test } from '@playwright/test';

// JOB-15 PR B: outside writes ask first, and Settings shows limits and folders.

async function addJob(request: import('@playwright/test').APIRequestContext, slug: string) {
  const added = await request.post('/api/jobs', {
    data: {
      url: `https://example.com/jobs/${slug}`,
      company: `Guard Fixtures ${slug}`,
      title: `Guard Engineer ${slug}`,
    },
  });
  expect(added.ok()).toBeTruthy();
  return (await added.json()).id as string;
}

test('cancelling a confirm sends nothing to Google', async ({ page, request }) => {
  const id = await addJob(request, `cancel-${Date.now()}`);
  const outside: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (req.method() === 'POST' && /\/(tailor|calendar-reminder)$/.test(url)) outside.push(url);
  });

  await page.goto(`/jobs/${id}`);
  await page.getByRole('tab', { name: 'Documents' }).click();
  await page.getByRole('button', { name: 'Tailor to Google Docs' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Create 2 new Google Docs?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('tab', { name: 'Activity' }).click();
  await page.getByRole('button', { name: 'Add Calendar Reminder' }).click();
  await expect(page.getByRole('dialog')).toContainText('creates 1 event');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await page.waitForTimeout(300);
  expect(outside).toEqual([]);
  const writes = await (await request.get('/api/outside-writes')).json();
  expect(writes.writes).toEqual([]);
});

test('settings show daily limits and refuse the same folder twice', async ({ page }) => {
  await page.goto('/settings');
  const writes = page.getByTestId('outside-writes-card');
  await expect(writes).toContainText('Google Docs');
  await expect(writes).toContainText('0 of 12 today');

  const folders = page.getByTestId('drive-folders-card');
  const link = 'https://drive.google.com/drive/folders/1E2eSameFolderId';
  await folders.getByRole('textbox').nth(0).fill(link);
  await folders.getByRole('textbox').nth(1).fill(link);
  await folders.getByRole('button', { name: 'Save folders' }).click();
  await expect(folders).toContainText('must be different');

  await folders.getByRole('textbox').nth(1).fill('');
  await folders.getByRole('button', { name: 'Save folders' }).click();
  await expect(folders).toContainText('Set here.');
  await expect(folders.getByRole('link', { name: 'Open in Drive' })).toHaveAttribute(
    'href',
    'https://drive.google.com/drive/folders/1E2eSameFolderId',
  );
  // Leave the throwaway instance as it was.
  await folders.getByRole('textbox').nth(0).fill('');
  await folders.getByRole('button', { name: 'Save folders' }).click();
  await expect(folders).not.toContainText('Set here.');
});

// JOB-16: Google writes need the confirm header and an output folder.
test('a Google write without the confirm header is refused', async ({ request }) => {
  const id = await addJob(request, `noconfirm-${Date.now()}`);
  const res = await request.post(`/api/jobs/${id}/calendar-reminder`, {
    data: { title: 'Follow up', startsAt: '2030-01-01T17:00:00Z', notes: '' },
  });
  expect(res.status()).toBe(428);
  expect((await res.json()).code).toBe('CONFIRM_REQUIRED');
  const writes = await (await request.get('/api/outside-writes')).json();
  expect(writes.writes).toEqual([]);
});

test('confirming a Google write sends the confirm header and a key', async ({
  page,
  request,
}) => {
  const id = await addJob(request, `confirm-${Date.now()}`);
  const headers: Record<string, string>[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/tailor$/.test(req.url())) headers.push(req.headers());
  });

  await page.goto(`/jobs/${id}`);
  await page.getByRole('tab', { name: 'Documents' }).click();
  await page.getByRole('button', { name: 'Tailor to Google Docs' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Create Docs' }).click();

  // No Google here, so the run stops at that check (the folder check comes next).
  await expect(page.getByText('Connect Google in Settings first').first()).toBeVisible();
  expect(headers).toHaveLength(1);
  expect(headers[0]['x-careeros-confirm']).toBe('true');
  expect(headers[0]['idempotency-key']).toBeTruthy();
});
