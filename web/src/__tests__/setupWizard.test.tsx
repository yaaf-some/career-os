import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { EMPTY_DRAFT, type WizardDraft } from '@/features/setup/draft';
import { FirstRunOffer } from '@/features/setup/FirstRunOffer';
import { SETUP_DISMISSED_KEY } from '@/features/setup/SetupView';
import { AlertsStep } from '@/features/setup/steps/AlertsStep';
import { CalendarStep } from '@/features/setup/steps/CalendarStep';
import { DigestStep } from '@/features/setup/steps/DigestStep';
import { localTimeToUtc } from '@/features/setup/time';
import { DoneStep } from '@/features/setup/steps/DoneStep';
import { MailStep } from '@/features/setup/steps/MailStep';
import { PasskeyStep } from '@/features/setup/steps/PasskeyStep';
import { UnlockProvider } from '@/features/setup/unlock';

const push = vi.hoisted(() => ({
  support: 'supported' as 'supported' | 'needs-install' | 'unsupported',
  subscribed: false,
}));

vi.mock('@/lib/push', () => ({
  pushSupport: () => push.support,
  hasPushSubscription: async () => push.subscribed,
  subscribeToPush: async () => ({ endpoint: 'https://push.example.com/x', p256dh: 'k', auth: 'a' }),
  unsubscribeFromPush: async () => undefined,
  deviceLabel: () => 'iPhone',
  pushDeviceId: { get: () => null, set: vi.fn(), clear: vi.fn() },
  isStandalone: () => true,
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const STATUS = {
  accountClaimed: true,
  setupCompleted: false,
  passkeyCount: 0,
  unlocked: false,
  unlockSecondsLeft: 0,
  passkeyHost: null,
  passkeysSupported: true,
  hostMismatch: false,
};

const ICLOUD = {
  source: 'builtin',
  provider: 'iCloud Mail',
  imapHost: 'imap.mail.me.com',
  imapPort: 993,
  smtpHost: 'smtp.mail.me.com',
  smtpPort: 587,
  smtpSecurity: 'starttls',
  login: 'local-part',
  smtpLogin: 'address',
  alternateLogin: true,
  appPassword: { steps: 'Create an app-specific password.', url: 'https://support.apple.com/102654' },
  note: null,
};

type Handler = (init?: RequestInit) => Response;

function stubFetch(routes: Record<string, Handler | Handler[]>) {
  const calls: { method: string; url: string; body?: any }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const entry = routes[`${method} ${url}`];
      if (!entry) throw new Error(`unexpected ${method} ${url}`);
      const handler = Array.isArray(entry) ? (entry.length > 1 ? entry.shift()! : entry[0]!) : entry;
      return handler(init);
    }),
  );
  return calls;
}

function stubPasskeys() {
  vi.stubGlobal('PublicKeyCredential', {
    parseCreationOptionsFromJSON: (o: object) => o,
    parseRequestOptionsFromJSON: (o: object) => o,
  });
  const create = vi.fn(async () => ({ toJSON: () => ({ id: 'new-credential' }) }));
  Object.defineProperty(navigator, 'credentials', {
    value: { create, get: vi.fn() },
    configurable: true,
  });
  return { create };
}

function Wrapper({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <UnlockProvider>{children}</UnlockProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

const renderStep = (node: React.ReactNode) => render(<Wrapper>{node}</Wrapper>);

/** A button is found while it is still disabled (its data has not loaded); wait until it can be tapped. */
async function tap(name: string) {
  const button = (await screen.findByRole('button', { name })) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

/** A mail step with its draft held in state, as the wizard does. */
function MailHarness({ onNext }: { onNext: () => void }) {
  const [draft, setDraft] = useState<WizardDraft>(EMPTY_DRAFT);
  return (
    <MailStep
      draft={draft}
      update={(p) => setDraft((d) => ({ ...d, ...p }))}
      onNext={onNext}
      onSkip={vi.fn()}
      onBack={vi.fn()}
    />
  );
}

beforeEach(() => {
  push.support = 'supported';
  push.subscribed = false;
  Reflect.deleteProperty(window, 'PublicKeyCredential');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  Reflect.deleteProperty(navigator, 'credentials');
});

describe('PasskeyStep', () => {
  it('makes the first passkey and moves on', async () => {
    const pk = stubPasskeys();
    const onNext = vi.fn();
    const calls = stubFetch({
      'GET /api/setup/status': () => json(STATUS),
      'POST /api/setup/passkey/start': () =>
        json({ ceremonyId: 'c1', options: { publicKey: { challenge: 'x' } } }),
      'POST /api/setup/passkey/finish': () =>
        json({ ...STATUS, passkeyCount: 1, unlocked: true, unlockSecondsLeft: 900 }),
    });
    renderStep(<PasskeyStep onNext={onNext} onLater={vi.fn()} />);
    await tap('Create passkey');
    await waitFor(() => expect(onNext).toHaveBeenCalled());
    expect(pk.create).toHaveBeenCalledTimes(1);
    expect(calls.find((c) => c.url === '/api/setup/passkey/finish')?.body).toEqual({
      ceremonyId: 'c1',
      credential: { id: 'new-credential' },
    });
  });

  it('offers Unlock when a passkey exists, and Not now leaves setup', async () => {
    stubPasskeys();
    const onLater = vi.fn();
    stubFetch({ 'GET /api/setup/status': () => json({ ...STATUS, passkeyCount: 1 }) });
    renderStep(<PasskeyStep onNext={vi.fn()} onLater={onLater} />);
    expect(await screen.findByRole('button', { name: 'Unlock with passkey' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onLater).toHaveBeenCalled();
  });

  it('says plainly when this browser cannot use passkeys', async () => {
    stubFetch({ 'GET /api/setup/status': () => json(STATUS) });
    renderStep(<PasskeyStep onNext={vi.fn()} onLater={vi.fn()} />);
    expect(await screen.findByText(/cannot use passkeys yet/)).toBeTruthy();
    const primary = screen.getByRole('button', { name: 'Create passkey' }) as HTMLButtonElement;
    expect(primary.disabled).toBe(true);
  });
});

describe('MailStep', () => {
  it('finds the server, tests it, saves it, and never shows the password back', async () => {
    const onNext = vi.fn();
    const calls = stubFetch({
      'POST /api/setup/detect/mail': () => json({ settings: ICLOUD }),
      'POST /api/integrations/mail/test': () =>
        json({ ok: true, failure: null, reason: null, draftsFolder: 'Drafts', sentFolder: 'Sent Messages' }),
      'PUT /api/integrations/mail': () => json({ groups: [] }),
    });
    renderStep(<MailHarness onNext={onNext} />);

    fireEvent.change(screen.getByLabelText(/Email address/), { target: { value: 'you@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find settings' }));
    expect(await screen.findByText(/Found the settings for iCloud Mail/)).toBeTruthy();
    expect(calls[0]?.body).toEqual({ email: 'you@example.com' });

    const password = screen.getByLabelText(/App password/) as HTMLInputElement;
    expect(password.type).toBe('password');
    const connect = screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement;
    expect(connect.disabled).toBe(true); // needs the password first
    fireEvent.change(password, { target: { value: 'abcd-efgh-ijkl-mnop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => expect(onNext).toHaveBeenCalled());
    const test = calls.find((c) => c.url === '/api/integrations/mail/test')!;
    expect(test.body).toEqual({
      settings: { IMAP_HOST: 'imap.mail.me.com', IMAP_PORT: '993', IMAP_USER: 'you' },
      secrets: { IMAP_PASSWORD: 'abcd-efgh-ijkl-mnop' },
    });
    expect(calls.map((c) => c.method + c.url)).toEqual([
      'POST/api/setup/detect/mail',
      'POST/api/integrations/mail/test',
      'PUT/api/integrations/mail',
    ]);
  });

  it('shows the plain reason and saves nothing when the check fails', async () => {
    const onNext = vi.fn();
    const calls = stubFetch({
      'POST /api/setup/detect/mail': () => json({ settings: ICLOUD }),
      'POST /api/integrations/mail/test': () =>
        json({
          ok: false,
          failure: 'login',
          reason: 'The server refused that login. Check the user name and use an app password.',
          draftsFolder: null,
          sentFolder: null,
        }),
    });
    renderStep(<MailHarness onNext={onNext} />);
    fireEvent.change(screen.getByLabelText(/Email address/), { target: { value: 'you@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find settings' }));
    await screen.findByText(/Found the settings/);
    fireEvent.change(screen.getByLabelText(/App password/), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText(/refused that login/)).toBeTruthy();
    expect(onNext).not.toHaveBeenCalled();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('tries the other login form when the first is refused, and saves the one that works', async () => {
    const onNext = vi.fn();
    const refused = json({ ok: false, failure: 'login', reason: 'The server refused that login.', draftsFolder: null, sentFolder: null });
    const fine = json({ ok: true, failure: null, reason: null, draftsFolder: 'Drafts', sentFolder: 'Sent Messages' });
    const calls = stubFetch({
      'POST /api/setup/detect/mail': () => json({ settings: ICLOUD }),
      'POST /api/integrations/mail/test': [() => refused.clone(), () => fine.clone()],
      'PUT /api/integrations/mail': () => json({ groups: [] }),
    });
    renderStep(<MailHarness onNext={onNext} />);
    fireEvent.change(screen.getByLabelText(/Email address/), { target: { value: 'you@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find settings' }));
    await screen.findByText(/Found the settings/);
    fireEvent.change(screen.getByLabelText(/App password/), { target: { value: 'abcd-efgh-ijkl-mnop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(onNext).toHaveBeenCalled());
    const users = calls
      .filter((c) => c.url === '/api/integrations/mail/test' || c.method === 'PUT')
      .map((c) => c.body.settings.IMAP_USER);
    expect(users).toEqual(['you', 'you@example.com', 'you@example.com']);
  });

  it('removes spaces and line breaks from a pasted app password', async () => {
    const calls = stubFetch({
      'POST /api/setup/detect/mail': () => json({ settings: ICLOUD }),
      'POST /api/integrations/mail/test': () =>
        json({ ok: true, failure: null, reason: null, draftsFolder: 'Drafts', sentFolder: 'Sent Messages' }),
      'PUT /api/integrations/mail': () => json({ groups: [] }),
    });
    renderStep(<MailHarness onNext={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Email address/), { target: { value: 'you@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find settings' }));
    await screen.findByText(/Found the settings/);
    fireEvent.change(screen.getByLabelText(/App password/), { target: { value: 'abcd efgh-ijkl mnop \n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const test = calls.find((c) => c.url === '/api/integrations/mail/test')!;
    expect(test.body.secrets).toEqual({ IMAP_PASSWORD: 'abcdefgh-ijklmnop' });
  });

  it('does not retry a refused login when the provider has one fixed form', async () => {
    const calls = stubFetch({
      'POST /api/setup/detect/mail': () => json({ settings: { ...ICLOUD, login: 'address', alternateLogin: false } }),
      'POST /api/integrations/mail/test': () =>
        json({ ok: false, failure: 'login', reason: 'The server refused that login.', draftsFolder: null, sentFolder: null }),
    });
    renderStep(<MailHarness onNext={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Email address/), { target: { value: 'you@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find settings' }));
    await screen.findByText(/Found the settings/);
    fireEvent.change(screen.getByLabelText(/App password/), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await screen.findByText(/refused that login/);
    expect(calls.filter((c) => c.url === '/api/integrations/mail/test')).toHaveLength(1);
  });

  it('falls back to typing the server when nothing is found', async () => {
    stubFetch({ 'POST /api/setup/detect/mail': () => json({ settings: null }) });
    renderStep(<MailHarness onNext={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Email address/), { target: { value: 'you@example.org' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find settings' }));
    expect(await screen.findByText(/Could not find settings/)).toBeTruthy();
    expect(screen.getByLabelText('Mail server')).toBeTruthy();
  });

  it('asks for the passkey when the save is locked, then finishes', async () => {
    stubPasskeys();
    const onNext = vi.fn();
    const locked = () => json({ error: 'locked', code: 'UNLOCK_REQUIRED' }, 401);
    const ok = () =>
      json({ ok: true, failure: null, reason: null, draftsFolder: 'Drafts', sentFolder: 'Sent' });
    const calls = stubFetch({
      'POST /api/setup/detect/mail': () => json({ settings: ICLOUD }),
      'POST /api/integrations/mail/test': [locked, ok],
      'PUT /api/integrations/mail': () => json({ groups: [] }),
      'POST /api/unlock/start': () =>
        json({ ceremonyId: 'u1', options: { publicKey: { challenge: 'x' } } }),
      'POST /api/unlock/finish': () => json({ ...STATUS, unlocked: true, unlockSecondsLeft: 900 }),
    });
    (navigator.credentials as unknown as { get: unknown }).get = vi.fn(async () => ({
      toJSON: () => ({ id: 'used' }),
    }));
    renderStep(<MailHarness onNext={onNext} />);
    fireEvent.change(screen.getByLabelText(/Email address/), { target: { value: 'you@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find settings' }));
    await screen.findByText(/Found the settings/);
    fireEvent.change(screen.getByLabelText(/App password/), { target: { value: 'secret-value' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use passkey' }));
    await waitFor(() => expect(onNext).toHaveBeenCalled());
    expect(calls.filter((c) => c.url === '/api/integrations/mail/test')).toHaveLength(2);
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });
});

describe('DigestStep', () => {
  it('turns a local time into the server UTC time', () => {
    const now = new Date(2026, 11, 2, 12, 0, 0);
    const expected = new Date(2026, 11, 2, 8, 30).toISOString().slice(11, 16);
    expect(localTimeToUtc('08:30', now)).toBe(expected);
    expect(localTimeToUtc('', now)).toMatch(/^\d\d:\d\d$/);
  });

  it('tests then saves the digest with the mail login, sending to you only', async () => {
    const onNext = vi.fn();
    const calls = stubFetch({
      'POST /api/integrations/smtp/test': () =>
        json({ ok: true, failure: null, reason: null, draftsFolder: null, sentFolder: null }),
      'PUT /api/integrations/smtp': () => json({ groups: [] }),
    });
    const draft: WizardDraft = {
      ...EMPTY_DRAFT,
      email: 'you@example.com',
      imapUser: 'you',
      smtpUser: 'you@example.com',
      appPassword: 'abcd-efgh-ijkl-mnop',
      smtpHost: 'smtp.mail.me.com',
      smtpPort: '587',
    };
    renderStep(<DigestStep draft={draft} update={vi.fn()} onNext={onNext} onSkip={vi.fn()} onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(onNext).toHaveBeenCalled());
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.body.settings).toMatchObject({
      SMTP_HOST: 'smtp.mail.me.com',
      SMTP_TLS_MODE: 'starttls',
      SMTP_USER: 'you@example.com',
      SMTP_FROM: 'you@example.com',
      SMTP_TO: 'you@example.com',
      SMTP_DIGEST_ENABLED: 'true',
    });
    expect(put.body.secrets).toEqual({ SMTP_PASSWORD: 'abcd-efgh-ijkl-mnop' });
  });

  it('will not turn on without a password', () => {
    stubFetch({});
    const draft: WizardDraft = { ...EMPTY_DRAFT, email: 'you@example.com', imapUser: 'you@example.com', smtpHost: 'smtp.mail.me.com' };
    renderStep(<DigestStep draft={draft} update={vi.fn()} onNext={vi.fn()} onSkip={vi.fn()} onBack={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'Turn on' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('AlertsStep', () => {
  const alerts = (vapid: boolean, devices = 0) => ({
    vapidConfigured: vapid,
    vapidPublicKey: vapid ? 'BPn0abcd_-xy' : null,
    subscriptionCount: devices,
    subscriptions: [],
    smtpConfigured: false,
    smtpDigestEnabled: false,
    preferences: { replies: true, interviews: true, followups: true, highFit: true, highFitMinScore: 80, quietHoursUtc: null },
    problems: [],
  });

  it('makes keys, then allows alerts on a second tap, then tests', async () => {
    const onNext = vi.fn();
    const calls = stubFetch({
      'GET /api/alerts/status': [() => json(alerts(false)), () => json(alerts(true))],
      'POST /api/integrations/push/generate': () => json({ groups: [] }),
      'POST /api/alerts/push/subscribe': () => json({ id: 'dev-1' }),
      'POST /api/alerts/push/test': () => json({ delivered: 1, pruned: 0, failed: 0 }),
    });
    renderStep(<AlertsStep onNext={onNext} onSkip={vi.fn()} onBack={vi.fn()} />);

    await tap('Make alert keys');
    await tap('Allow alerts here');
    await tap('Send a test alert');
    await tap('Continue');
    expect(onNext).toHaveBeenCalled();
    expect(calls.find((c) => c.url === '/api/alerts/push/subscribe')?.body).toMatchObject({
      endpoint: 'https://push.example.com/x',
      deviceLabel: 'iPhone',
    });
  });

  it('tells a Safari tab on iPhone to install first', async () => {
    push.support = 'needs-install';
    stubFetch({ 'GET /api/alerts/status': () => json(alerts(true)) });
    renderStep(<AlertsStep onNext={vi.fn()} onSkip={vi.fn()} onBack={vi.fn()} />);
    expect(await screen.findByText(/Add to Home Screen/)).toBeTruthy();
    const allow = (await screen.findByRole('button', { name: 'Allow alerts here' })) as HTMLButtonElement;
    expect(allow.disabled).toBe(true);
  });
});

describe('DoneStep', () => {
  it('lists what is on and what was skipped', async () => {
    stubFetch({
      'GET /api/setup/status': () => json({ ...STATUS, passkeyCount: 1 }),
      'GET /api/integrations': () =>
        json({
          groups: [
            { name: 'mail', configured: true, savedInApp: true, secretsLocked: false, problems: [], settings: [] },
          ],
        }),
      'GET /api/alerts/status': () => json({ subscriptionCount: 0, subscriptions: [], vapidConfigured: false }),
    });
    renderStep(<DoneStep onFinish={vi.fn()} onBack={vi.fn()} />);
    await waitFor(() => expect(screen.getAllByText('On')).toHaveLength(2));
    expect(screen.getAllByText('Skipped')).toHaveLength(3);
  });
});

describe('FirstRunOffer', () => {
  function renderOffer() {
    const root = createRootRoute();
    const index = createRoute({ getParentRoute: () => root, path: '/', component: FirstRunOffer });
    const router = createRouter({
      routeTree: root.addChildren([index]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    return render(
      <Wrapper>
        <RouterProvider router={router} />
      </Wrapper>,
    );
  }

  it('offers setup on a first visit and stays quiet once dismissed on this device', async () => {
    stubFetch({ 'GET /api/setup/status': () => json({ ...STATUS, accountClaimed: false }) });
    renderOffer();
    expect(await screen.findByTestId('first-run-offer')).toBeTruthy();
    cleanup();
    window.localStorage.setItem(SETUP_DISMISSED_KEY, '1');
    renderOffer();
    await waitFor(() => expect(screen.queryByTestId('first-run-offer')).toBeNull());
  });

  it('does not offer setup once an account exists', async () => {
    stubFetch({ 'GET /api/setup/status': () => json(STATUS) });
    renderOffer();
    await waitFor(() => expect(screen.queryByTestId('first-run-offer')).toBeNull());
  });
});

describe('CalendarStep', () => {
  const caldav = (configured: boolean) => ({
    groups: [{ name: 'caldav', configured, savedInApp: configured, secretsLocked: false, problems: [], settings: [] }],
  });

  it('asks for the Mac command until the server is set up, then shows the https command and profile', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const onNext = vi.fn();
    stubFetch({ 'GET /api/integrations': [() => json(caldav(false)), () => json(caldav(true))] });
    renderStep(<CalendarStep onNext={onNext} onSkip={vi.fn()} onBack={vi.fn()} />);

    expect(await screen.findByText('scripts/rustical-init.sh')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Download calendar profile' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Copy scripts/rustical-init.sh' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('scripts/rustical-init.sh'));

    await tap('Check again');
    expect(await screen.findByText(/tailscale serve --bg --https=5232/)).toBeTruthy();
    expect(
      (screen.getByRole('link', { name: 'Download calendar profile' }) as HTMLAnchorElement).getAttribute('href'),
    ).toBe('/api/integrations/caldav/profile.mobileconfig');
    await tap('Continue');
    expect(onNext).toHaveBeenCalled();
  });

  it('goes straight to the profile when the server is already set up', async () => {
    stubFetch({ 'GET /api/integrations': () => json(caldav(true)) });
    renderStep(<CalendarStep onNext={vi.fn()} onSkip={vi.fn()} onBack={vi.fn()} />);
    expect(await screen.findByRole('link', { name: 'Download calendar profile' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
  });
});
