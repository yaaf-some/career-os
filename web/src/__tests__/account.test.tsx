import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { AccountCard } from '@/features/setup/AccountCard';
import { UnlockProvider } from '@/features/setup/unlock';
import { createPasskey, passkeysAvailable, PasskeyError, signInWithPasskey } from '@/lib/passkey';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const STATUS = {
  accountClaimed: true,
  setupCompleted: true,
  passkeyCount: 1,
  unlocked: false,
  unlockSecondsLeft: 0,
  passkeyHost: 'career.example.ts.net',
  passkeysSupported: true,
  hostMismatch: false,
};
const PASSKEY = { id: 'pk1', name: 'iPhone', createdAt: '2026-12-01T10:00:00Z', lastUsedAt: null };

/** A browser that can make and use passkeys. `toJSON` returns what the server checks. */
function stubPasskeys(overrides: { create?: () => unknown; get?: () => unknown } = {}) {
  const parseCreation = vi.fn((o: object) => ({ ...o, parsed: 'creation' }));
  const parseRequest = vi.fn((o: object) => ({ ...o, parsed: 'request' }));
  vi.stubGlobal('PublicKeyCredential', {
    parseCreationOptionsFromJSON: parseCreation,
    parseRequestOptionsFromJSON: parseRequest,
  });
  const create = vi.fn(async () => overrides.create?.() ?? { toJSON: () => ({ id: 'new-credential' }) });
  const get = vi.fn(async () => overrides.get?.() ?? { toJSON: () => ({ id: 'used-credential' }) });
  Object.defineProperty(navigator, 'credentials', { value: { create, get }, configurable: true });
  return { parseCreation, parseRequest, create, get };
}

type Handler = (init?: RequestInit) => Response;

function stubFetch(routes: Record<string, Handler | Handler[]>) {
  const calls: { method: string; url: string; body?: unknown }[] = [];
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

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <UnlockProvider>
          <AccountCard />
        </UnlockProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // jsdom has no PublicKeyCredential; each test sets up what it needs.
  Reflect.deleteProperty(window, 'PublicKeyCredential');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'credentials');
});

describe('passkey helpers', () => {
  it('say so plainly when the browser lacks the JSON helpers', async () => {
    expect(passkeysAvailable()).toBe(false);
    await expect(createPasskey({ publicKey: {} })).rejects.toMatchObject({ reason: 'unsupported' });
    await expect(signInWithPasskey({ publicKey: {} })).rejects.toMatchObject({ reason: 'unsupported' });
  });

  it('hand the inner options to the browser and return the credential JSON', async () => {
    const pk = stubPasskeys();
    expect(passkeysAvailable()).toBe(true);
    await expect(createPasskey({ publicKey: { challenge: 'abc' } })).resolves.toEqual({
      id: 'new-credential',
    });
    expect(pk.parseCreation).toHaveBeenCalledWith({ challenge: 'abc' });
    await expect(signInWithPasskey({ publicKey: { challenge: 'xyz' } })).resolves.toEqual({
      id: 'used-credential',
    });
    expect(pk.parseRequest).toHaveBeenCalledWith({ challenge: 'xyz' });
  });

  it('turn a closed prompt and a duplicate into plain reasons', async () => {
    stubPasskeys({
      create: () => {
        throw new DOMException('no', 'NotAllowedError');
      },
      get: () => {
        throw new DOMException('dup', 'InvalidStateError');
      },
    });
    await expect(createPasskey({ publicKey: {} })).rejects.toBeInstanceOf(PasskeyError);
    await expect(createPasskey({ publicKey: {} })).rejects.toMatchObject({ reason: 'cancelled' });
    await expect(signInWithPasskey({ publicKey: {} })).rejects.toMatchObject({ reason: 'duplicate' });
  });
});

describe('AccountCard', () => {
  it('lists passkeys, shows the lock state and keeps the last passkey', async () => {
    stubPasskeys();
    stubFetch({
      'GET /api/setup/status': () => json(STATUS),
      'GET /api/passkeys': () => json({ passkeys: [PASSKEY] }),
    });
    renderCard();
    expect(await screen.findByText('iPhone')).toBeTruthy();
    expect(screen.getByText('Locked')).toBeTruthy();
    const remove = screen.getByRole('button', { name: 'Remove passkey iPhone' });
    expect((remove as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /Lock now/ })).toBeNull();
  });

  it('shows the time left when unlocked and locks on request', async () => {
    stubPasskeys();
    const calls = stubFetch({
      'GET /api/setup/status': [
        () => json({ ...STATUS, unlocked: true, unlockSecondsLeft: 540 }),
        () => json(STATUS),
      ],
      'GET /api/passkeys': () => json({ passkeys: [PASSKEY] }),
      'POST /api/lock': () => new Response(null, { status: 204 }),
    });
    renderCard();
    expect(await screen.findByText('Unlocked · 9 min left')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Lock now/ }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/lock')).toBe(true));
    expect(await screen.findByText('Locked')).toBeTruthy();
  });

  it('asks for the passkey at the moment of need, then finishes the tapped action', async () => {
    const pk = stubPasskeys();
    const locked = () =>
      json({ error: 'Confirm with your passkey to continue.', code: 'UNLOCK_REQUIRED' }, 401);
    const calls = stubFetch({
      'GET /api/setup/status': () => json(STATUS),
      'GET /api/passkeys': () => json({ passkeys: [PASSKEY] }),
      // Refused while locked, accepted after the unlock.
      'POST /api/setup/passkey/start': [
        locked,
        () => json({ ceremonyId: 'c-reg', options: { publicKey: { challenge: 'reg' } } }),
      ],
      'POST /api/unlock/start': () =>
        json({ ceremonyId: 'c-unlock', options: { publicKey: { challenge: 'auth' } } }),
      'POST /api/unlock/finish': () => json({ ...STATUS, unlocked: true, unlockSecondsLeft: 900 }),
      'POST /api/setup/passkey/finish': () => json({ ...STATUS, passkeyCount: 2 }),
    });
    renderCard();
    await screen.findByText('iPhone');

    fireEvent.click(screen.getByRole('button', { name: 'Add passkey' }));
    // The unlock sheet opens; nothing was added yet.
    fireEvent.click(await screen.findByRole('button', { name: 'Use passkey' }));

    await waitFor(() =>
      expect(calls.filter((c) => c.url === '/api/setup/passkey/finish')).toHaveLength(1),
    );
    const order = calls.map((c) => `${c.method} ${c.url}`).filter((c) => c.startsWith('POST'));
    expect(order).toEqual([
      'POST /api/setup/passkey/start',
      'POST /api/unlock/start',
      'POST /api/unlock/finish',
      'POST /api/setup/passkey/start',
      'POST /api/setup/passkey/finish',
    ]);
    // The credential from the browser is what the server was sent.
    const finish = calls.find((c) => c.url === '/api/setup/passkey/finish')!;
    expect(finish.body).toEqual({ ceremonyId: 'c-reg', credential: { id: 'new-credential' } });
    expect(pk.create).toHaveBeenCalledTimes(1);
    expect(pk.get).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the unlock sheet is dismissed', async () => {
    stubPasskeys();
    const calls = stubFetch({
      'GET /api/setup/status': () => json(STATUS),
      'GET /api/passkeys': () => json({ passkeys: [PASSKEY, { ...PASSKEY, id: 'pk2', name: 'Mac' }] }),
      'DELETE /api/passkeys/pk2': () =>
        json({ error: 'Confirm with your passkey to continue.', code: 'UNLOCK_REQUIRED' }, 401),
    });
    renderCard();
    await screen.findByText('Mac');
    fireEvent.click(screen.getByRole('button', { name: 'Remove passkey Mac' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull());
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
    expect(screen.queryByText(/could not|wrong/i)).toBeNull();
  });

  it('warns on an address that cannot hold passkeys', async () => {
    stubPasskeys();
    stubFetch({
      'GET /api/setup/status': () => json({ ...STATUS, passkeysSupported: false, passkeyHost: null }),
      'GET /api/passkeys': () => json({ passkeys: [] }),
    });
    renderCard();
    expect(await screen.findByText('No passkey yet')).toBeTruthy();
    expect(screen.getByText(/secure https address/)).toBeTruthy();
  });
});
