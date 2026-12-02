/** EVO-29 P5c: the Mail, Morning email and Alerts rows open edit sheets, also from `?edit=`. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { EditSheets } from '@/features/settings/connections/edit/EditSheets';
import { toEditTarget, type EditTarget } from '@/features/settings/connections/edit/target';
import { localTimeToUtc, utcTimeToLocal } from '@/features/setup/steps/DigestStep';
import { UnlockProvider } from '@/features/setup/unlock';
import { routeTree } from '@/routes/router';

const push = vi.hoisted(() => ({ support: 'supported' as 'supported' | 'needs-install' }));

vi.mock('@/lib/push', () => ({
  pushSupport: () => push.support,
  hasPushSubscription: async () => false,
  subscribeToPush: async () => ({ endpoint: 'https://push.example.com/x', p256dh: 'k', auth: 'a' }),
  unsubscribeFromPush: async () => undefined,
  deviceLabel: () => 'iPhone',
  pushDeviceId: { get: () => null, set: vi.fn(), clear: vi.fn() },
  isStandalone: () => true,
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const locked = () => json({ error: 'locked', code: 'UNLOCK_REQUIRED' }, 401);

const plain = (key: string, value: string | null, source: 'app' | 'env' | 'unset' = 'app') => ({
  key,
  secret: false,
  value,
  set: value !== null,
  source,
});
const secret = (key: string, set: boolean, source: 'app' | 'env' | 'unset' = 'app') => ({
  key,
  secret: true,
  value: null,
  set,
  source: set ? source : 'unset',
});

const MAIL = {
  name: 'mail',
  configured: true,
  savedInApp: true,
  secretsLocked: false,
  problems: [],
  settings: [
    plain('IMAP_HOST', 'imap.example.com'),
    plain('IMAP_PORT', '993'),
    plain('IMAP_USER', 'you@example.com'),
    plain('IMAP_INBOX_MAILBOX', 'Work'),
    plain('IMAP_DRAFTS_MAILBOX', null, 'unset'),
    secret('IMAP_PASSWORD', true),
  ],
};

/** 07:30 in the UTC the server stores, so the form must show this device's local time. */
const DIGEST_UTC = '07:30';
const SMTP = {
  name: 'smtp',
  configured: true,
  savedInApp: true,
  secretsLocked: false,
  problems: [],
  settings: [
    plain('SMTP_HOST', 'smtp.example.com'),
    plain('SMTP_PORT', '465'),
    plain('SMTP_USER', 'you@example.com'),
    plain('SMTP_FROM', 'you@example.com'),
    plain('SMTP_TO', 'you@example.com'),
    plain('SMTP_TLS_MODE', 'smtps'),
    plain('SMTP_DIGEST_ENABLED', 'true'),
    plain('SMTP_DIGEST_UTC', DIGEST_UTC),
    plain('SMTP_DIGEST_SEND_EMPTY', 'false'),
    secret('SMTP_PASSWORD', true),
  ],
};

const pushGroup = (keys: boolean) => ({
  name: 'push',
  configured: keys,
  savedInApp: keys,
  secretsLocked: false,
  problems: [],
  settings: [
    plain('VAPID_PUBLIC_KEY', keys ? 'BPublicKey' : null, keys ? 'app' : 'unset'),
    plain('VAPID_SUBJECT', keys ? 'mailto:you@example.com' : null, keys ? 'app' : 'unset'),
    secret('VAPID_PRIVATE_KEY', keys),
  ],
});

const alertsStatus = (keys: boolean) => ({
  vapidConfigured: keys,
  vapidPublicKey: keys ? 'BPublicKey' : null,
  subscriptionCount: 0,
  subscriptions: [],
  smtpConfigured: true,
  smtpDigestEnabled: true,
  preferences: {
    replies: true,
    interviews: true,
    followups: true,
    highFit: true,
    highFitMinScore: 80,
    quietHoursUtc: null,
  },
  problems: [],
});

const STATUS = {
  accountClaimed: true,
  setupCompleted: true,
  passkeyCount: 1,
  unlocked: false,
  unlockSecondsLeft: 0,
  passkeyHost: null,
  passkeysSupported: true,
  hostMismatch: false,
};

type Handler = (init?: RequestInit) => Response;

/** Routes not listed answer 404, so a page full of unrelated queries stays quiet. */
function stubFetch(routes: Record<string, Handler | Handler[]>) {
  const calls: { method: string; url: string; body?: any }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const entry = routes[`${method} ${url}`];
      if (!entry) return json({ error: 'not found' }, 404);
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
  const get = vi.fn(async () => ({ toJSON: () => ({ id: 'used' }) }));
  Object.defineProperty(navigator, 'credentials', {
    value: { create: vi.fn(), get },
    configurable: true,
  });
  return { get };
}

/** The unlock routes: one tap on "Use passkey" opens the guarded actions. */
const UNLOCK_ROUTES: Record<string, Handler> = {
  'POST /api/unlock/start': () =>
    json({ ceremonyId: 'u1', options: { publicKey: { challenge: 'x' } } }),
  'POST /api/unlock/finish': () => json({ ...STATUS, unlocked: true, unlockSecondsLeft: 900 }),
};

function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <UnlockProvider>{children}</UnlockProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

function renderSheet(edit: EditTarget, onClose = vi.fn()) {
  render(
    <Providers>
      <EditSheets edit={edit} onClose={onClose} />
    </Providers>,
  );
  return onClose;
}

beforeEach(() => {
  push.support = 'supported';
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, 'PublicKeyCredential');
});

const input = (name: RegExp | string) => screen.getByLabelText(name) as HTMLInputElement;

describe('Mail sheet', () => {
  it('shows the saved server and name, never the password', async () => {
    stubFetch({ 'GET /api/integrations': () => json({ groups: [MAIL] }) });
    renderSheet('mail');
    await screen.findByDisplayValue('imap.example.com');
    expect(input('Port').value).toBe('993');
    expect(input('User name').value).toBe('you@example.com');
    const password = input(/App password/);
    expect(password.value).toBe('');
    expect(password.placeholder).toBe('Saved');
    expect(screen.getByText('Saved. Leave empty to keep it.')).toBeTruthy();
    expect(screen.getByText('Set in the app')).toBeTruthy();
  });

  it('says so when a value only lives in the server file', async () => {
    const env = {
      ...MAIL,
      savedInApp: false,
      settings: [plain('IMAP_HOST', 'imap.example.com', 'env'), secret('IMAP_PASSWORD', true, 'env')],
    };
    stubFetch({ 'GET /api/integrations': () => json({ groups: [env] }) });
    renderSheet('mail');
    expect(await screen.findByText('From .env (server file)')).toBeTruthy();
    expect(screen.getByText(/Set in the server file \(\.env\)/)).toBeTruthy();
  });

  it('saves the changes, keeps what else the app holds and the saved password', async () => {
    const calls = stubFetch({
      'GET /api/integrations': () => json({ groups: [MAIL] }),
      'PUT /api/integrations/mail': () => json({ groups: [MAIL] }),
    });
    const onClose = renderSheet('mail');
    fireEvent.change(await screen.findByDisplayValue('imap.example.com'), {
      target: { value: 'imap.other.example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.body).toEqual({
      settings: {
        IMAP_HOST: 'imap.other.example.com',
        IMAP_PORT: '993',
        IMAP_USER: 'you@example.com',
        IMAP_INBOX_MAILBOX: 'Work',
      },
      // Nothing typed: the key is left out, so the saved password stays.
      secrets: {},
    });
  });

  it('sends a typed password with the spaces removed', async () => {
    const calls = stubFetch({
      'GET /api/integrations': () => json({ groups: [MAIL] }),
      'PUT /api/integrations/mail': () => json({ groups: [MAIL] }),
    });
    renderSheet('mail');
    await screen.findByDisplayValue('imap.example.com');
    fireEvent.change(input(/App password/), { target: { value: 'abcd efgh ijkl mnop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body.secrets).toEqual({
      IMAP_PASSWORD: 'abcdefghijklmnop',
    });
  });

  it('asks for the passkey when the save is locked, then saves once more', async () => {
    stubPasskeys();
    const calls = stubFetch({
      'GET /api/integrations': () => json({ groups: [MAIL] }),
      'PUT /api/integrations/mail': [locked, () => json({ groups: [MAIL] })],
      ...UNLOCK_ROUTES,
    });
    const onClose = renderSheet('mail');
    await screen.findByDisplayValue('imap.example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use passkey' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2);
    expect(calls.filter((c) => c.url === '/api/unlock/finish')).toHaveLength(1);
  });

  it('tests the same candidate it would save, and shows the reason when it fails', async () => {
    const calls = stubFetch({
      'GET /api/integrations': () => json({ groups: [MAIL] }),
      'POST /api/integrations/mail/test': () =>
        json({ ok: false, failure: 'login', reason: 'The server refused the login.', draftsFolder: null, sentFolder: null }),
    });
    renderSheet('mail');
    await screen.findByDisplayValue('imap.example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Test' }));
    expect(await screen.findByText('The server refused the login.')).toBeTruthy();
    expect(calls.find((c) => c.url === '/api/integrations/mail/test')!.body.settings).toMatchObject({
      IMAP_HOST: 'imap.example.com',
      IMAP_INBOX_MAILBOX: 'Work',
    });
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });
});

describe('Morning email sheet', () => {
  it('shows the saved values and this device\'s local time, never the password', async () => {
    stubFetch({ 'GET /api/integrations': () => json({ groups: [SMTP] }) });
    renderSheet('digest');
    await screen.findByDisplayValue('smtp.example.com');
    expect(input('Port').value).toBe('465');
    expect(input(/^Send to/).value).toBe('you@example.com');
    expect(input(/^Send at/).value).toBe(utcTimeToLocal(DIGEST_UTC));
    expect((screen.getByRole('switch', { name: 'Send the morning email' }) as HTMLElement).getAttribute('aria-checked')).toBe('true');
    expect(input(/App password/).value).toBe('');
    expect(screen.getByText('Saved. Leave empty to keep it.')).toBeTruthy();
  });

  it('saves without touching the saved password or the time', async () => {
    const calls = stubFetch({
      'GET /api/integrations': () => json({ groups: [SMTP] }),
      'PUT /api/integrations/smtp': () => json({ groups: [SMTP] }),
    });
    const onClose = renderSheet('digest');
    await screen.findByDisplayValue('smtp.example.com');
    fireEvent.change(input(/^Send to/), { target: { value: 'me@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.body.secrets).toEqual({});
    expect(put.body.settings).toMatchObject({
      SMTP_HOST: 'smtp.example.com',
      SMTP_TLS_MODE: 'smtps',
      SMTP_TO: 'me@example.com',
      SMTP_DIGEST_ENABLED: 'true',
      // Local time and back again: an untouched time does not move.
      SMTP_DIGEST_UTC: localTimeToUtc(utcTimeToLocal(DIGEST_UTC)),
      SMTP_DIGEST_SEND_EMPTY: 'false',
    });
  });

  it('asks for the passkey when the test is locked, then tests once more', async () => {
    stubPasskeys();
    const calls = stubFetch({
      'GET /api/integrations': () => json({ groups: [SMTP] }),
      'POST /api/integrations/smtp/test': [
        locked,
        () => json({ ok: true, failure: null, reason: null, draftsFolder: null, sentFolder: null }),
      ],
      ...UNLOCK_ROUTES,
    });
    renderSheet('digest');
    await screen.findByDisplayValue('smtp.example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Test' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use passkey' }));
    expect(await screen.findByText('Connected. Nothing was sent.')).toBeTruthy();
    expect(calls.filter((c) => c.url === '/api/integrations/smtp/test')).toHaveLength(2);
  });

  it('turns the morning time back into the same UTC time', () => {
    const now = new Date(2026, 11, 2, 12, 0, 0);
    expect(localTimeToUtc(utcTimeToLocal('07:30', now), now)).toBe('07:30');
  });
});

describe('Alerts sheet', () => {
  it('with keys, offers the permission tap and never rotates on its own', async () => {
    const calls = stubFetch({
      'GET /api/integrations': () => json({ groups: [pushGroup(true)] }),
      'GET /api/alerts/status': () => json(alertsStatus(true)),
    });
    renderSheet('alerts');
    expect(await screen.findByText(/Alert keys are ready/)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Allow alerts here' })).toBeTruthy();
    expect(calls.some((c) => c.url === '/api/integrations/push/generate')).toBe(false);
  });

  it('replaces the keys only after a warning that every device turns alerts on again', async () => {
    const calls = stubFetch({
      'GET /api/integrations': () => json({ groups: [pushGroup(true)] }),
      'GET /api/alerts/status': () => json(alertsStatus(true)),
      'POST /api/integrations/push/generate': () => json({ groups: [pushGroup(true)] }),
    });
    renderSheet('alerts');
    fireEvent.click(await screen.findByRole('button', { name: 'Replace alert keys…' }));
    expect(screen.getByText(/Every phone and computer must turn alerts on again/)).toBeTruthy();
    expect(calls.some((c) => c.url === '/api/integrations/push/generate')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Replace keys' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/integrations/push/generate')).toBe(true));
    expect(calls.find((c) => c.url === '/api/integrations/push/generate')!.body).toMatchObject({
      rotate: true,
    });
  });

  it('keeps the keys when the warning is dismissed', async () => {
    const calls = stubFetch({
      'GET /api/integrations': () => json({ groups: [pushGroup(true)] }),
      'GET /api/alerts/status': () => json(alertsStatus(true)),
    });
    renderSheet('alerts');
    fireEvent.click(await screen.findByRole('button', { name: 'Replace alert keys…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep my keys' }));
    expect(screen.getByRole('button', { name: 'Replace alert keys…' })).toBeTruthy();
    expect(calls.some((c) => c.url === '/api/integrations/push/generate')).toBe(false);
  });

  it('makes the first keys without rotate; a locked answer asks for the passkey and retries once', async () => {
    stubPasskeys();
    const calls = stubFetch({
      'GET /api/integrations': () => json({ groups: [pushGroup(false)] }),
      'GET /api/alerts/status': () => json(alertsStatus(false)),
      'POST /api/integrations/push/generate': [locked, () => json({ groups: [pushGroup(true)] })],
      ...UNLOCK_ROUTES,
    });
    renderSheet('alerts');
    await screen.findByLabelText(/^Contact address/);
    const make = await screen.findByRole('button', { name: 'Make alert keys' });
    await waitFor(() => expect((make as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(make);
    fireEvent.click(await screen.findByRole('button', { name: 'Use passkey' }));
    await waitFor(() =>
      expect(calls.filter((c) => c.url === '/api/integrations/push/generate')).toHaveLength(2),
    );
    for (const c of calls.filter((c) => c.url === '/api/integrations/push/generate')) {
      expect(c.body.rotate).toBeUndefined();
    }
  });
});

describe('deep links', () => {
  function mount(href: string) {
    const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [href] }) });
    render(
      <Providers>
        <RouterProvider router={router} />
      </Providers>,
    );
    return router;
  }

  const routes = {
    'GET /api/settings': () => json({ settings: [] }),
    'GET /api/integrations': () => json({ groups: [MAIL, SMTP, pushGroup(true)] }),
    'GET /api/alerts/status': () => json(alertsStatus(true)),
  };

  it('reads only the three known targets', () => {
    expect(toEditTarget('mail')).toBe('mail');
    expect(toEditTarget('digest')).toBe('digest');
    expect(toEditTarget('alerts')).toBe('alerts');
    expect(toEditTarget('calendar')).toBeUndefined();
    expect(toEditTarget(undefined)).toBeUndefined();
  });

  it.each([
    ['mail', 'Mail connection'],
    ['digest', 'Morning email'],
    ['alerts', 'Alerts'],
  ])('/settings?edit=%s opens the %s sheet', async (edit, title) => {
    stubFetch(routes);
    mount(`/settings?edit=${edit}`);
    expect(await screen.findByRole('dialog', { name: title })).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('an unknown target opens nothing', async () => {
    stubFetch(routes);
    mount('/settings?edit=calendar');
    await screen.findByTestId('settings-view');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closing a sheet drops the parameter by replacing the entry, so Back cannot reopen it', async () => {
    stubFetch(routes);
    const router = mount('/settings?edit=mail');
    await screen.findByDisplayValue('imap.example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.state.location.search).toEqual({});
    expect(router.history.canGoBack()).toBe(false);
  });

  it('saving closes the sheet and clears the parameter', async () => {
    stubFetch({ ...routes, 'PUT /api/integrations/mail': () => json({ groups: [MAIL] }) });
    const router = mount('/settings?edit=mail');
    await screen.findByDisplayValue('imap.example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.state.location.search).toEqual({});
  });

  it('the Edit button on the Mail row opens its sheet through the address', async () => {
    stubFetch({
      ...routes,
      'GET /api/mail/status': () =>
        json({
          configured: true,
          host: 'imap.example.com',
          inboxMailbox: 'INBOX',
          draftsMailbox: 'Drafts',
          sentMailbox: 'Sent',
          syncIntervalHours: 12,
          problems: [],
          lastSync: null,
          lastRun: null,
        }),
    });
    const router = mount('/settings');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit mail' }));
    expect(await screen.findByRole('dialog', { name: 'Mail connection' })).toBeTruthy();
    expect(router.state.location.search).toEqual({ edit: 'mail' });
  });
});
