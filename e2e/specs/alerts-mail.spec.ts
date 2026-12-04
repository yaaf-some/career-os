import { expect, test } from '@playwright/test';

// EVO-27a: Apple Mail and push alerts. The throwaway app has no IMAP, VAPID or
// SMTP settings, so these check the off states, the service worker and the CSP.

test('the service worker is served and the CSP lets only the app run it', async ({ request }) => {
  const res = await request.get('/sw.js');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toMatch(/javascript/);
  const text = await res.text();
  expect(text).toContain("addEventListener('push'");
  expect(text).not.toContain("addEventListener('fetch'");

  const page = await request.get('/');
  const csp = [
    page.headers()['content-security-policy'],
    page.headers()['content-security-policy-report-only'],
  ].join(' ');
  expect(csp).toContain("worker-src 'self'");
  expect(csp).toContain('trusted-types editor-paste career-os-sw');
});

test('alerts and mail status carry no secrets and report as not configured', async ({ request }) => {
  const alerts = await (await request.get('/api/alerts/status')).json();
  expect(alerts.vapidConfigured).toBe(false);
  expect(alerts.vapidPublicKey).toBeNull();
  expect(alerts.subscriptionCount).toBe(0);
  expect(alerts.smtpConfigured).toBe(false);
  expect(JSON.stringify(alerts)).not.toMatch(/private|password/i);

  const mail = await (await request.get('/api/mail/status')).json();
  expect(mail.configured).toBe(false);
  expect(JSON.stringify(mail)).not.toMatch(/password/i);

  const sync = await request.post('/api/sync/mail');
  expect(sync.status()).toBe(409);
  expect((await sync.json()).code).toBe('MAIL_NOT_CONFIGURED');

  const test = await request.post('/api/alerts/push/test');
  expect(test.status()).toBe(409);
  expect((await test.json()).code).toBe('PUSH_NOT_CONFIGURED');
  const digest = await request.post('/api/alerts/digest/test');
  expect(digest.status()).toBe(409);
  expect((await digest.json()).code).toBe('SMTP_NOT_CONFIGURED');
});

test('settings offer to set up Apple Mail and push', async ({ page }) => {
  await page.goto('/settings');
  const mail = page.getByTestId('settings-mail-card');
  await expect(page.getByText('Not configured').first()).toBeVisible();
  await expect(mail).toContainText('Not set up yet');
  await expect(mail.getByRole('button', { name: 'Set up mail' })).toBeVisible();
  await expect(mail.getByRole('button', { name: /Sync mail now/ })).toBeDisabled();

  const alerts = page.getByTestId('settings-alerts-card');
  await expect(alerts).toContainText('Alerts need keys first');
  await expect(alerts.getByRole('link', { name: 'setup' })).toHaveAttribute('href', '/setup');
  await expect(alerts.getByRole('button', { name: /Enable push alerts/ })).toHaveCount(0);
  await expect(alerts.getByRole('switch', { name: 'Replies' })).toBeChecked();
});

test('preferences persist across a reload', async ({ page, request }) => {
  await page.goto('/settings');
  const alerts = page.getByTestId('settings-alerts-card');
  const followups = alerts.getByRole('switch', { name: 'Follow-ups' });
  await expect(followups).toBeChecked();
  await followups.click();
  await expect(followups).not.toBeChecked();
  await expect
    .poll(async () => (await (await request.get('/api/alerts/status')).json()).preferences.followups)
    .toBe(false);
  await page.reload();
  await expect(page.getByTestId('settings-alerts-card').getByRole('switch', { name: 'Follow-ups' })).not.toBeChecked();

  // Put it back for the specs that share this database.
  await page.getByTestId('settings-alerts-card').getByRole('switch', { name: 'Follow-ups' }).click();
  await expect
    .poll(async () => (await (await request.get('/api/alerts/status')).json()).preferences.followups)
    .toBe(true);
});

const tempDraftJobIds: string[] = [];

async function addDraftTestJob(
  request: import('@playwright/test').APIRequestContext,
  slug: string,
) {
  const added = await request.post('/api/jobs', {
    data: {
      url: `https://example.com/jobs/${slug}`,
      company: `Draft Fixtures ${slug}`,
      title: `Draft Engineer ${slug}`,
    },
  });
  expect(added.ok()).toBeTruthy();
  const id = (await added.json()).id as string;
  tempDraftJobIds.push(id);
  return id;
}

test.afterEach(async ({ request }) => {
  for (const id of tempDraftJobIds.splice(0)) {
    await request.delete(`/api/jobs/${id}?confirm=true`);
  }
});

test('unconfirmed email draft saves locally without touching the mail server', async ({
  page,
  request,
}) => {
  const id = await addDraftTestJob(request, `unconfirmed-${Date.now()}`);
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
  await expect(page.getByRole('button', { name: /Save to Apple Mail Drafts/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Save draft here' }).click();
  await expect(page.getByText('Draft here only')).toBeVisible();

  await page.waitForTimeout(300);
  expect(confirmedDrafts).toEqual([]);
});

test('confirming a draft without IMAP keeps the text and says what to set up', async ({
  page,
  request,
}) => {
  const id = await addDraftTestJob(request, `confirm-${Date.now()}`);
  const statuses: number[] = [];
  page.on('response', (res) => {
    if (res.request().method() === 'POST' && /\/email-draft$/.test(res.url())) {
      statuses.push(res.status());
    }
  });

  await page.goto(`/jobs/${id}`);
  await page.getByRole('tab', { name: 'Activity' }).click();
  await page.getByRole('textbox', { name: 'To', exact: true }).fill('recruiting@example.com');
  await page.getByRole('textbox', { name: 'Body' }).fill('Follow up');
  await page.getByRole('checkbox', { name: /I have reviewed the recipient/ }).check();
  await page.getByRole('button', { name: /Save to Apple Mail Drafts/ }).click();

  await expect(page.getByText('Apple Mail is not set up').first()).toBeVisible();
  await expect(page.getByText('Your draft text is saved here.')).toBeVisible();
  expect(statuses).toEqual([409]);

  const saved = await (await request.get(`/api/jobs/${id}`)).json();
  expect(saved.mail_draft.body).toBe('Follow up');
  expect(saved.mail_draft.confirmed).toBe(false);
});
