import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { AlertsCard } from '@/features/settings/connections/AlertsCard';
import { MailCard } from '@/features/settings/connections/MailCard';
import { SettingsEditContext } from '@/features/settings/connections/edit/target';
import { describeAlertsError } from '@/features/settings/connections/alerts';
import { describeMailError } from '@/features/settings/connections/mail';
import { ApiError } from '@/api/core';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const PREFS = {
  replies: true,
  interviews: true,
  followups: true,
  highFit: true,
  highFitMinScore: 80,
  quietHoursUtc: null,
};

const ALERTS = {
  vapidConfigured: true,
  vapidPublicKey: 'BPn0abcd_-xy',
  subscriptionCount: 1,
  subscriptions: [
    { id: 'dev-1', deviceLabel: 'iPhone', createdAt: '2026-12-01T10:00:00Z', lastUsedAt: null },
  ],
  smtpConfigured: true,
  smtpDigestEnabled: true,
  preferences: PREFS,
  problems: [],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

function renderWith(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // The card's `/setup` link is the router's Link, so the cards render inside a router.
  const root = createRootRoute({ component: () => <>{node}</> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ['/settings'] }) });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function stubFetch(routes: Record<string, (init?: RequestInit) => Response>) {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const handler = routes[`${method} ${url}`];
      if (!handler) throw new Error(`unexpected ${method} ${url}`);
      return handler(init);
    }),
  );
  return calls;
}

describe('MailCard', () => {
  const status = {
    configured: true,
    host: 'imap.example.com',
    inboxMailbox: 'INBOX',
    draftsMailbox: 'Drafts',
    sentMailbox: 'Sent Messages',
    syncIntervalHours: 12,
    problems: [],
    lastSync: '2026-12-01T10:00:00Z',
    lastRun: {
      id: 'r1',
      status: 'succeeded',
      items_fetched: 7,
      error_message: null,
      started_at: '2026-12-01T10:00:00Z',
      finished_at: '2026-12-01T10:00:05Z',
    },
  };

  it('shows the connection and syncs on demand', async () => {
    const calls = stubFetch({
      'GET /api/mail/status': () => json(status),
      'POST /api/sync/mail': () => json({ ...status.lastRun, items_fetched: 9 }),
    });
    renderWith(<MailCard />);
    expect(await screen.findByText('Connected')).toBeTruthy();
    expect(screen.getByText(/imap\.example\.com/)).toBeTruthy();
    expect(screen.getByText('7 threads read')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Sync mail now/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/sync/mail')).toBe(true));
  });

  it('offers Set up when IMAP is off, and no .env instructions', async () => {
    const open = vi.fn();
    stubFetch({
      'GET /api/mail/status': () =>
        json({ ...status, configured: false, host: null, lastRun: null, lastSync: null }),
      'GET /api/integrations': () => json({ groups: [] }),
    });
    renderWith(
      <SettingsEditContext.Provider value={{ open }}>
        <MailCard />
      </SettingsEditContext.Provider>,
    );
    expect(await screen.findByText('Not configured')).toBeTruthy();
    expect(screen.getByText(/Not set up yet/)).toBeTruthy();
    expect(screen.queryByText(/\.env/)).toBeNull();
    expect(screen.getByRole('button', { name: /Sync mail now/ }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Set up mail' }));
    expect(open).toHaveBeenCalledWith('mail');
  });

  it('says where the values come from and offers Edit once connected', async () => {
    const open = vi.fn();
    const group = (savedInApp: boolean) => ({
      name: 'mail',
      configured: true,
      savedInApp,
      secretsLocked: false,
      problems: [],
      settings: [],
    });
    let groups = [group(false)];
    stubFetch({
      'GET /api/mail/status': () => json(status),
      'GET /api/integrations': () => json({ groups }),
    });
    const first = renderWith(
      <SettingsEditContext.Provider value={{ open }}>
        <MailCard />
      </SettingsEditContext.Provider>,
    );
    expect(await screen.findByText('From .env (server file)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit mail' }));
    expect(open).toHaveBeenCalledWith('mail');
    first.unmount();

    groups = [group(true)];
    renderWith(
      <SettingsEditContext.Provider value={{ open }}>
        <MailCard />
      </SettingsEditContext.Provider>,
    );
    expect(await screen.findByText('Set in the app')).toBeTruthy();
  });

  it('maps API error codes to plain text', () => {
    expect(describeMailError(new ApiError('x', 409, 'MAIL_NOT_CONFIGURED'))).toMatch(/Connect it in Settings/);
    expect(describeMailError(new ApiError('x', 409, 'SYNC_IN_PROGRESS'))).toMatch(/already running/);
  });
});

describe('AlertsCard', () => {
  it('lists devices, saves preference changes and removes a device (204)', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh)');
    const calls = stubFetch({
      'GET /api/alerts/status': () => json(ALERTS),
      'PUT /api/alerts/preferences': () => json({ ...PREFS, followups: false }),
      'DELETE /api/alerts/push/subscriptions/dev-1': () => new Response(null, { status: 204 }),
    });
    renderWith(<AlertsCard />);
    expect(await screen.findByText('1 device')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Registered devices' })).toBeTruthy();

    fireEvent.click(screen.getByRole('switch', { name: 'Follow-ups' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ ...PREFS, followups: false });

    fireEvent.click(screen.getByRole('button', { name: 'Remove iPhone' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
  });

  it('on an iPhone Safari tab it shows the install steps and no enable button', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
    );
    stubFetch({ 'GET /api/alerts/status': () => json({ ...ALERTS, subscriptionCount: 0, subscriptions: [] }) });
    renderWith(<AlertsCard />);
    expect(await screen.findByText(/Add to Home Screen/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Enable push alerts/ })).toBeNull();
  });

  it('sends the missing alert keys to setup, and offers Set up for the morning email', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh)');
    const open = vi.fn();
    stubFetch({
      'GET /api/alerts/status': () =>
        json({
          ...ALERTS,
          vapidConfigured: false,
          vapidPublicKey: null,
          subscriptionCount: 0,
          subscriptions: [],
          smtpConfigured: false,
          smtpDigestEnabled: false,
        }),
      'GET /api/integrations': () => json({ groups: [] }),
    });
    renderWith(
      <SettingsEditContext.Provider value={{ open }}>
        <AlertsCard />
      </SettingsEditContext.Provider>,
    );
    expect(await screen.findByText('Not configured')).toBeTruthy();
    expect(screen.queryByText(/\.env|VAPID|SMTP_/)).toBeNull();
    expect(screen.getByRole('link', { name: 'setup' }).getAttribute('href')).toBe('/setup');
    fireEvent.click(screen.getByRole('button', { name: 'Set up alerts' }));
    expect(open).toHaveBeenLastCalledWith('alerts');
    fireEvent.click(screen.getByRole('button', { name: 'Set up morning email' }));
    expect(open).toHaveBeenLastCalledWith('digest');
  });

  it('offers Edit on the morning email row once it is set up but off', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh)');
    const open = vi.fn();
    stubFetch({
      'GET /api/alerts/status': () => json({ ...ALERTS, smtpDigestEnabled: false }),
      'GET /api/integrations': () => json({ groups: [] }),
    });
    renderWith(
      <SettingsEditContext.Provider value={{ open }}>
        <AlertsCard />
      </SettingsEditContext.Provider>,
    );
    expect(await screen.findByText(/Set up, but off/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit morning email' }));
    expect(open).toHaveBeenCalledWith('digest');
  });

  it('enables push from a click: permission, subscribe, then register the device', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh)');
    vi.stubGlobal('PushManager', class {});
    window.PushManager = globalThis.PushManager;
    vi.stubGlobal('Notification', { requestPermission: vi.fn(async () => 'granted') });
    const subscription = {
      toJSON: () => ({ endpoint: 'https://push.example.com/abc', keys: { p256dh: 'pk', auth: 'ak' } }),
      unsubscribe: vi.fn(async () => true),
    };
    const registration = {
      pushManager: { getSubscription: vi.fn(async () => null), subscribe: vi.fn(async () => subscription) },
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: vi.fn(async () => registration),
        ready: Promise.resolve(registration),
        getRegistration: vi.fn(async () => undefined),
      },
    });
    const calls = stubFetch({
      'GET /api/alerts/status': () => json({ ...ALERTS, subscriptionCount: 0, subscriptions: [] }),
      'POST /api/alerts/push/subscribe': () => json({ id: 'dev-9' }),
    });

    renderWith(<AlertsCard />);
    fireEvent.click(await screen.findByRole('button', { name: /Enable push alerts/ }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/alerts/push/subscribe')).toBe(true));
    expect(calls.find((c) => c.url === '/api/alerts/push/subscribe')!.body).toEqual({
      endpoint: 'https://push.example.com/abc',
      p256dh: 'pk',
      auth: 'ak',
      deviceLabel: 'Mac',
    });
    expect(window.localStorage.getItem('career-os.push-id')).toBe('dev-9');
    expect(await screen.findByRole('button', { name: 'Turn off' })).toBeTruthy();

    Reflect.deleteProperty(navigator, 'serviceWorker');
    Reflect.deleteProperty(window, 'PushManager');
  });

  it('sends a test digest and says who it went to', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh)');
    const calls = stubFetch({
      'GET /api/alerts/status': () => json(ALERTS),
      'POST /api/alerts/digest/test': () => json({ items: 3 }),
    });
    renderWith(<AlertsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Send test digest' }));
    expect(await screen.findByText('Digest sent to you · 3 items')).toBeTruthy();
    expect(calls.some((c) => c.url === '/api/alerts/digest/test')).toBe(true);
  });

  it('maps API error codes to plain text', () => {
    expect(describeAlertsError(new ApiError('x', 409, 'NO_DEVICES'))).toMatch(/Enable push/);
    expect(describeAlertsError(new ApiError('x', 409, 'SMTP_NOT_CONFIGURED'))).toMatch(/morning email is not set up/);
    expect(describeAlertsError(new ApiError('x', 409, 'PUSH_NOT_CONFIGURED'))).toMatch(/alert keys/);
  });
});
