import { toLocalInputValue } from '@/lib/datetime';
import { safeHttpUrl } from '@/lib/untrusted/safeHttpUrl';

export const GMAIL_DRAFTS_URL = 'https://mail.google.com/mail/u/0/#drafts';

export function gmailThreadUrl(threadId: string): string {
  return `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(threadId)}`;
}

/** Only web addresses become links. */
export function webUrl(url: string | null | undefined): string | null {
  return safeHttpUrl(url);
}

/** Encoded, so an address can't add a subject or more recipients. */
export function mailtoHref(email: string): string {
  return `mailto:${encodeURIComponent(email).replace(/%40/g, '@')}`;
}

/** The number to dial; an extension is left for the person to key in. */
export function telHref(phone: string): string {
  const [number] = phone.split(/ext|x|,|;|#|\*/i);
  return `tel:${number.replace(/[^\d+]/g, '')}`;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
};

/** Gmail sends snippets HTML-escaped. The result is only ever rendered as text. */
export function decodeEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name]);
}

function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

const WHEN = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const WHEN_WITH_YEAR = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** Local time; the year only when it isn't this one. */
export function formatWhen(iso: string, now: Date = new Date()): string {
  const date = parse(iso);
  if (!date) return iso;
  return (date.getFullYear() === now.getFullYear() ? WHEN : WHEN_WITH_YEAR).format(date);
}

export function isAfterNow(iso: string): boolean {
  const date = parse(iso);
  return date !== null && date.getTime() > Date.now();
}

/** A stored time as a `datetime-local` value, or empty. */
export function isoToInput(iso: string | null | undefined): string {
  const date = parse(iso);
  return date ? toLocalInputValue(date) : '';
}

/** A `datetime-local` value (local time) as UTC, or null when it isn't a time. */
export function inputToIso(value: string): string | null {
  return parse(value)?.toISOString() ?? null;
}

/** 9:00 local, `days` from today. */
export function morningIn(days: number, from: Date = new Date()): string {
  const date = new Date(from);
  date.setDate(date.getDate() + days);
  date.setHours(9, 0, 0, 0);
  return toLocalInputValue(date);
}
