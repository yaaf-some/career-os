/** Days until the follow-up after sending or nudging. */
export const FOLLOW_UP_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

export function followUpFrom(now: Date = new Date()): string {
  return new Date(now.getTime() + FOLLOW_UP_DAYS * DAY).toISOString();
}

/** A plain nudge, filled from the role and company. No AI: the owner edits it in their mail app. */
export function nudgeText(title: string, company: string, appliedAt: string | null): string {
  const when = appliedAt
    ? ` on ${new Date(appliedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`
    : '';
  return `Hello, I applied for the ${title} role at ${company}${when} and wanted to check where things stand. I am still very interested. Thank you for your time.`;
}
