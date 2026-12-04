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

  // EVO-29 P5c: a deep link opens the Mail sheet, prefilled; the password is never shown.
  await page.goto('/settings?edit=mail');
  const sheet = page.getByRole('dialog', { name: 'Mail connection' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel('Mail server')).toHaveValue('imap.example.com');
  await expect(sheet.getByLabel(/App password/)).toHaveValue('');
  expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

  // Locked: Save asks for the passkey, then the same save goes through.
  expect((await page.request.post('/api/lock')).status()).toBe(204);
  await sheet.getByLabel('Mail server').fill('imap.edited.example.com');
  await sheet.getByRole('button', { name: 'Save' }).click();
  const confirm = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(confirm).toBeVisible();
  // The edit sheet stays under the unlock sheet (the page hides it from the accessibility tree
  // while the unlock sheet is open, so it is found by its label rather than by role).
  const under = page.locator('[role="dialog"][aria-label="Mail connection"]');
  await expect(under).toBeVisible();
  await confirm.getByRole('button', { name: 'Use passkey' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText('Mail settings saved')).toBeVisible();
  await expect(under).toBeHidden();
  await expect(page).not.toHaveURL(/edit=/);
  const after = await (await page.request.get('/api/integrations')).text();
  expect(after).toContain('imap.edited.example.com');
  expect(after).not.toContain(planted);
  const unlockedAgain = await (await page.request.get('/api/setup/status')).json();
  expect(unlockedAgain.unlocked).toBe(true);

  // Unlock-expiry + Alerts edit sheet: a stale/expired unlock cookie is rejected with
  // 401 UNLOCK_REQUIRED, re-prompts for the passkey over the open Alerts sheet, and succeeds.
  await page.goto('/settings?edit=alerts');
  const alertsSheet = page.getByRole('dialog', { name: 'Push alerts' });
  await expect(alertsSheet).toBeVisible();
  await page.context().clearCookies({ name: 'career_os_unlock' });
  await page.context().addCookies([
    {
      name: 'career_os_unlock',
      value: 'expired-session-token-0000',
      url: `http://localhost:${port}/`,
    },
  ]);
  const expiredStatus = await (await page.request.get('/api/setup/status')).json();
  expect(expiredStatus).toMatchObject({ unlocked: false, unlockSecondsLeft: 0 });

  await alertsSheet.getByLabel('Contact address').fill('alerts@example.com');
  await alertsSheet.getByRole('button', { name: 'Generate alert keys' }).click();
  const reconfirm = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(reconfirm).toBeVisible();
  await reconfirm.getByRole('button', { name: 'Use passkey' }).click();
  await expect(reconfirm).toBeHidden();
  await expect(page.getByText('Alert keys created')).toBeVisible();
  await expect(page).not.toHaveURL(/edit=/);
  const alertsAfter = await (await page.request.get('/api/alerts/status')).json();
  expect(alertsAfter.vapidConfigured).toBe(true);
});

test('desktop opens an edit sheet from a link and closes it with Escape', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'layout check for the desktop project');
  await page.goto('/settings?edit=digest');
  const sheet = page.getByRole('dialog', { name: 'Morning email' });
  await expect(sheet).toBeVisible();
  // On a wide screen the sheet slides in from the right.
  const box = await sheet.boundingBox();
  expect(box!.x).toBeGreaterThan((page.viewportSize()!.width ?? 0) / 2);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page).not.toHaveURL(/edit=/);
});
