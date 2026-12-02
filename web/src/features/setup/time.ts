/**
 * The morning email's time when `SMTP_DIGEST_UTC` is unset: 13:00 UTC, the same
 * as the server's default (`DEFAULT_SMTP_DIGEST_UTC_MINUTE` in crates/api/src/config.rs).
 */
export const DEFAULT_DIGEST_UTC = '13:00';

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
