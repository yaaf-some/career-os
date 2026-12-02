import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PushPermissionError,
  pushDeviceId,
  pushSupport,
  subscribeToPush,
  unsubscribeFromPush,
} from '@/lib/push';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';

function stubBrowser(opts: { ua?: string; standalone?: boolean; push?: boolean } = {}) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(opts.ua ?? 'Mozilla/5.0 (Macintosh)');
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('standalone') && !!opts.standalone }));
  window.matchMedia = globalThis.matchMedia;
  if (opts.push !== false) {
    vi.stubGlobal('PushManager', class {});
    window.PushManager = globalThis.PushManager;
    vi.stubGlobal('Notification', { requestPermission: vi.fn(async () => 'granted') });
  }
}

function stubWorker(subscribe = vi.fn()) {
  const subscription = {
    toJSON: () => ({ endpoint: 'https://push.example.com/abc', keys: { p256dh: 'pk', auth: 'ak' } }),
    unsubscribe: vi.fn(async () => true),
  };
  subscribe.mockResolvedValue(subscription);
  const registration = {
    pushManager: { getSubscription: vi.fn(async () => null), subscribe },
  };
  const register = vi.fn(async () => registration);
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register,
      ready: Promise.resolve(registration),
      getRegistration: vi.fn(async () => ({
        pushManager: { getSubscription: vi.fn(async () => subscription) },
      })),
    },
  });
  return { register, subscribe, subscription };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(window, 'PushManager');
  Reflect.deleteProperty(window, 'trustedTypes');
  window.localStorage.clear();
});

describe('pushSupport', () => {
  it('asks an iPhone Safari tab to install the app first', () => {
    stubBrowser({ ua: IPHONE, standalone: false });
    expect(pushSupport()).toBe('needs-install');
  });

  it('allows push once installed to the Home Screen', () => {
    stubBrowser({ ua: IPHONE, standalone: true });
    stubWorker();
    expect(pushSupport()).toBe('supported');
  });

  it('is unsupported where the push APIs are missing', () => {
    stubBrowser({ push: false });
    expect(pushSupport()).toBe('unsupported');
  });
});

describe('subscribeToPush', () => {
  it('asks for permission first, then registers /sw.js through the career-os-sw policy', async () => {
    stubBrowser();
    const { register, subscribe } = stubWorker();
    const order: string[] = [];
    (Notification.requestPermission as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      order.push('permission');
      return 'granted';
    });
    register.mockImplementation(async () => {
      order.push('register');
      return {} as never;
    });
    const rules: { createScriptURL: (u: string) => string }[] = [];
    (window as unknown as { trustedTypes: unknown }).trustedTypes = {
      createPolicy: (name: string, r: { createScriptURL: (u: string) => string }) => {
        expect(name).toBe('career-os-sw');
        rules.push(r);
        return { createScriptURL: (u: string) => `trusted:${r.createScriptURL(u)}` };
      },
    };

    const sub = await subscribeToPush('BPn0abcd_-xy');
    expect(order).toEqual(['permission', 'register']);
    expect(register).toHaveBeenCalledWith('trusted:/sw.js', { scope: '/' });
    expect(() => rules[0].createScriptURL('/evil.js')).toThrow('blocked');
    expect(subscribe.mock.calls[0][0]).toMatchObject({ userVisibleOnly: true });
    expect(subscribe.mock.calls[0][0].applicationServerKey).toBeInstanceOf(Uint8Array);
    expect(sub).toEqual({ endpoint: 'https://push.example.com/abc', p256dh: 'pk', auth: 'ak' });
  });

  it('falls back to the plain URL without Trusted Types', async () => {
    stubBrowser();
    const { register } = stubWorker();
    await subscribeToPush('BPn0abcd');
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('stops when the permission is denied', async () => {
    stubBrowser();
    const { register } = stubWorker();
    (Notification.requestPermission as ReturnType<typeof vi.fn>).mockResolvedValue('denied');
    await expect(subscribeToPush('BPn0abcd')).rejects.toBeInstanceOf(PushPermissionError);
    expect(register).not.toHaveBeenCalled();
  });

  it('unsubscribes and remembers the device id', async () => {
    stubBrowser();
    const { subscription } = stubWorker();
    await unsubscribeFromPush();
    expect(subscription.unsubscribe).toHaveBeenCalled();
    pushDeviceId.set('dev-1');
    expect(pushDeviceId.get()).toBe('dev-1');
    pushDeviceId.clear();
    expect(pushDeviceId.get()).toBeNull();
  });
});
