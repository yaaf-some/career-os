/**
 * Opens a Google page as the connected account, for browsers signed in to
 * several. `authuser` must come before any `#fragment`.
 */
export function withGoogleAccount(url: string, email: string | null): string {
  if (!email) return url;
  try {
    const parsed = new URL(url);
    // The address only ever goes to Google.
    if (!parsed.hostname.endsWith('.google.com')) return url;
    parsed.searchParams.set('authuser', email);
    return parsed.toString();
  } catch {
    return url;
  }
}

/** Time left in the weekly sign-in window of an OAuth app in Testing mode. */
export function testingWindowLabel(hours: number | null): string {
  if (hours === null) return 'Unknown';
  if (hours < 1) return 'Expired or about to';
  if (hours >= 48) return `${Math.floor(hours / 24)} days left`;
  if (hours >= 24) return '1 day left';
  const whole = Math.floor(hours);
  return `${whole} ${whole === 1 ? 'hour' : 'hours'} left`;
}

/**
 * Leaves for Google's consent page in this window. A new window opened after an
 * await is blocked as a popup on iOS.
 */
export function goToGoogleSignIn(authUrl: string): void {
  if (authUrl) window.location.assign(authUrl);
}
