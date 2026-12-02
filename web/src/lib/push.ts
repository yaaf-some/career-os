/** Web Push in the browser (EVO-27a): feature checks, the service worker, one subscription. */

export type PushSupport = 'supported' | 'needs-install' | 'unsupported';

const SW_URL = '/sw.js';
const PUSH_ID_KEY = 'career-os.push-id';

interface TrustedTypesApi {
  createPolicy(
    name: string,
    rules: { createScriptURL: (input: string) => string },
  ): { createScriptURL(input: string): unknown };
}

function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

/** True when launched from the Home Screen. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const legacy = (navigator as { standalone?: boolean }).standalone === true;
  return legacy || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

/** iOS only offers Web Push to an installed app, so a Safari tab is told to install. */
export function pushSupport(): PushSupport {
  if (isIos() && !isStandalone()) return 'needs-install';
  const ok =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'Notification' in window;
  return ok ? 'supported' : 'unsupported';
}

let policy: { createScriptURL(input: string): unknown } | null = null;

/** The worker URL, through a Trusted Types policy that allows `/sw.js` only. */
function workerUrl(): string {
  const tt = (window as { trustedTypes?: TrustedTypesApi }).trustedTypes;
  if (!tt) return SW_URL;
  policy ??= tt.createPolicy('career-os-sw', {
    createScriptURL: (input) => {
      if (input === SW_URL) return input;
      throw new TypeError('blocked');
    },
  });
  return policy.createScriptURL(SW_URL) as string;
}

export function registerPushWorker(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register(workerUrl(), { scope: '/' });
}

function applicationServerKey(publicKey: string): Uint8Array<ArrayBuffer> {
  const padded = publicKey.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(publicKey.length / 4) * 4, '=');
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export interface BrowserSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export class PushPermissionError extends Error {
  constructor() {
    super('Notifications are blocked. Allow them for Career OS in your device settings.');
    this.name = 'PushPermissionError';
  }
}

/**
 * Asks for permission and subscribes. Call it straight from a click: iOS
 * refuses the permission prompt otherwise, so nothing is awaited before it.
 */
export async function subscribeToPush(publicKey: string): Promise<BrowserSubscription> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new PushPermissionError();
  await registerPushWorker();
  const registration = await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey(publicKey),
    }));
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
    throw new Error('The browser returned an incomplete push subscription.');
  }
  return { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth };
}

export async function unsubscribeFromPush(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration('/');
  const subscription = await registration?.pushManager.getSubscription();
  await subscription?.unsubscribe();
}

/** Whether this browser holds a live subscription (permission and endpoint). */
export async function hasPushSubscription(): Promise<boolean> {
  if (pushSupport() !== 'supported') return false;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return (await registration?.pushManager.getSubscription()) != null;
}

/** The server's id for this device's registration, kept to remove it later. */
export const pushDeviceId = {
  get: (): string | null => window.localStorage.getItem(PUSH_ID_KEY),
  set: (id: string) => window.localStorage.setItem(PUSH_ID_KEY, id),
  clear: () => window.localStorage.removeItem(PUSH_ID_KEY),
};

/** A short label for the device list, from the platform and no more. */
export function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Macintosh/.test(ua)) return navigator.maxTouchPoints > 1 ? 'iPad' : 'Mac';
  if (/Android/.test(ua)) return 'Android';
  return 'Browser';
}
