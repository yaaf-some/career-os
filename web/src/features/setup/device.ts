/** A label for this device, from its user agent. Never sent anywhere but the owner's own server. */
export function deviceName(): string {
  if (typeof navigator === 'undefined') return 'This device';
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Macintosh/.test(ua)) return navigator.maxTouchPoints > 1 ? 'iPad' : 'Mac';
  if (/Android/.test(ua)) return 'Android phone';
  return 'This device';
}
