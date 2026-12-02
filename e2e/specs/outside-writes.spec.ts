import { expect, test } from '@playwright/test';

// Google Drive Docs export & folders were removed in EVO-25; Gmail drafts and
// Calendar event confirm gates remain active until EVO-27b.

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

test('cancelling a Calendar confirm sends nothing to Google', async ({ page, request }) => {
  const id = await addJob(request, `cancel-${Date.now()}`);
  const outside: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (req.method() === 'POST' && /\/calendar-reminder$/.test(url)) outside.push(url);
  });

  await page.goto(`/jobs/${id}`);
  await page.getByRole('tab', { name: 'Activity' }).click();
  await page.getByRole('button', { name: 'Add calendar reminder' }).click();
  await expect(page.getByRole('dialog')).toContainText('creates 1 event');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await page.waitForTimeout(300);
  expect(outside).toEqual([]);
  const writes = await (await request.get('/api/outside-writes')).json();
  expect(writes.writes).toEqual([]);
});

test('settings show Gmail/Calendar limits and no Drive folders card', async ({ page, request }) => {
  await page.goto('/settings');
  const writes = page.getByTestId('outside-writes-card');
  await expect(writes).toContainText('Gmail drafts');
  await expect(writes).toContainText('Calendar events');
  await expect(writes).not.toContainText('today (Docs)');
  await expect(page.getByTestId('drive-folders-card')).toHaveCount(0);

  const driveRoute = await request.get('/api/settings/drive-folders');
  expect([404, 405]).toContain(driveRoute.status());
});

test('a Calendar Google write without the confirm header is refused', async ({ request }) => {
  const id = await addJob(request, `noconfirm-${Date.now()}`);
  const res = await request.post(`/api/jobs/${id}/calendar-reminder`, {
    data: { title: 'Follow up', startsAt: '2030-01-01T17:00:00Z', notes: '' },
  });
  expect(res.status()).toBe(428);
  expect((await res.json()).code).toBe('CONFIRM_REQUIRED');
  const writes = await (await request.get('/api/outside-writes')).json();
  expect(writes.writes).toEqual([]);
});
