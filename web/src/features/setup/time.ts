/** The morning email's default time in this device's local time zone when unset. */
export const DEFAULT_DIGEST_LOCAL = '08:00';

/** "08:00" in this device's time zone as the server's `HH:MM` in UTC. */
export function localTimeToUtc(local: string, now: Date = new Date()): string {
  const [h, m] = local.split(':').map((n) => Number.parseInt(n, 10));
  const at = new Date(now);
  at.setHours(Number.isFinite(h) ? (h as number) : 8, Number.isFinite(m) ? (m as number) : 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`;
}

/** The server's `HH:MM` in UTC as "HH:MM" in this device's time zone (the inverse). */
export function utcTimeToLocal(utc: string, now: Date = new Date()): string {
  const [h, m] = utc.split(':').map((n) => Number.parseInt(n, 10));
  const at = new Date(now);
  at.setUTCHours(Number.isFinite(h) ? (h as number) : 8, Number.isFinite(m) ? (m as number) : 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
