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
