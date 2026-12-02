import { expect, test, type Page } from '@playwright/test';

// EVO-29: first-run setup with a real (virtual) passkey. This is the one place
// the browser's passkey JSON meets the Rust server's WebAuthn checks.
//
// Passkeys need a secure context, and an IP address cannot be a relying party,
// so these run on `localhost`, which browsers treat as secure over http.

const port = Number(process.env.E2E_PORT ?? 18100);
test.use({ baseURL: `http://localhost:${port}` });
test.describe.configure({ mode: 'serial' });

async function virtualAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

test('desktop shows the steps beside the form', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'layout check for the desktop project');
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Keep it yours' })).toBeVisible();
  const steps = page.getByRole('navigation', { name: 'Setup progress' }).getByRole('listitem');
  await expect(steps.filter({ hasText: 'Mail' }).first()).toBeVisible();
});

test('a phone sets up a passkey, then unlock gates the settings', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'the phone is the primary way to set up');
  await virtualAuthenticator(page);

  // No horizontal scroll at phone width.
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Keep it yours' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  // Step 1: the passkey is made and the server accepts it.
  await page.getByRole('button', { name: 'Create passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Connect your mail' })).toBeVisible();
  const made = await (await page.request.get('/api/setup/status')).json();
  expect(made).toMatchObject({ accountClaimed: true, passkeyCount: 1, unlocked: true });

  // The mail step is skippable; so are the rest.
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(page.getByRole('heading', { name: 'A morning email' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(page.getByRole('heading', { name: 'Alerts on this phone' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(page.getByRole('heading', { name: 'Calendar and reminders' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(page.getByRole('heading', { name: 'You are set' })).toBeVisible();
  await expect(page.getByRole('main').getByText('Passkey', { exact: true })).toBeVisible();

  // Guarded writes work while unlocked, and the password never comes back.
  const planted = 'planted-secret-value-123';
  const body = {
    settings: { IMAP_HOST: 'imap.example.com', IMAP_USER: 'you@example.com' },
    secrets: { IMAP_PASSWORD: planted },
  };
  const saved = await page.request.put('/api/integrations/mail', { data: body });
  expect(saved.status()).toBe(200);
  const listed = await (await page.request.get('/api/integrations')).text();
  expect(listed).not.toContain(planted);
  expect(listed).toContain('imap.example.com');

  // Lock now: the same write is refused and changes nothing.
  expect((await page.request.post('/api/lock')).status()).toBe(204);
  const refused = await page.request.put('/api/integrations/mail', {
    data: { ...body, settings: { ...body.settings, IMAP_HOST: 'imap.other.example.com' } },
  });
  expect(refused.status()).toBe(401);
  expect((await refused.json()).code).toBe('UNLOCK_REQUIRED');
  expect(await (await page.request.get('/api/integrations')).text()).not.toContain('imap.other');

  // Setup again offers Unlock (a passkey exists) and the passkey opens it.
  await page.goto('/setup');
  await page.getByRole('button', { name: 'Unlock with passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Connect your mail' })).toBeVisible();
  const again = await (await page.request.get('/api/setup/status')).json();
  expect(again).toMatchObject({ unlocked: true, passkeyCount: 1 });
  expect(again.unlockSecondsLeft).toBeGreaterThan(800);

  // Settings shows the account card with the passkey and the time left.
  await page.goto('/settings');
  const card = page.getByTestId('settings-account-card');
  await expect(page.getByText(/Unlocked · \d+ min left/)).toBeVisible();
  await expect(card.getByText(/Added /)).toBeVisible();
});
