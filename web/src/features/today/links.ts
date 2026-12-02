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
