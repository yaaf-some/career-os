import { gmailThreadUrl } from '@/features/job/activity/format';
import { withGoogleAccount } from '@/features/settings/connections/google';

/** The Gmail thread, as the connected account when it is known. */
export function gmailLink(threadId: string, email: string | null): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(threadId)) return null;
  // `/u/0/` would pick the browser's first account, whatever `authuser` says.
  return email
    ? withGoogleAccount(`https://mail.google.com/mail/#all/${threadId}`, email)
    : gmailThreadUrl(threadId);
}

/** The event's own page. Anything but an https Google Calendar address is dropped. */
export function calendarLink(url: string | null, email: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const isCalendar =
      parsed.hostname === 'calendar.google.com' ||
      (parsed.hostname === 'www.google.com' && parsed.pathname.startsWith('/calendar/'));
    if (parsed.protocol !== 'https:' || !isCalendar || parsed.username || parsed.password) {
      return null;
    }
    return withGoogleAccount(parsed.toString(), email);
  } catch {
    return null;
  }
}
