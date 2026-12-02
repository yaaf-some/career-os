import type { JobSummary } from '@/api/types';

const MAX_JOB_RESULTS = 8;

/** Jobs whose title or company contain every word typed. */
export function searchJobs(jobs: JobSummary[], query: string): JobSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return jobs
    .filter((job) => {
      const text = `${job.title} ${job.company}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .slice(0, MAX_JOB_RESULTS);
}

/** Sections the palette can jump to; each id is on the page's own wrapper. */
export const SECTIONS = [
  { page: '/profile', id: 'files-generated', label: 'Profile: Resumes and cover letters', keywords: 'generated documents tailored cv print pdf' },
  { page: '/profile', id: 'files-profile', label: 'Profile: Your profile documents', keywords: 'profile identity experience project docs editor markdown' },
  { page: '/settings', id: 'settings-appearance', label: 'Settings: Appearance', keywords: 'theme accent color density compact dark light' },
  { page: '/settings', id: 'settings-rules', label: 'Settings: Scoring and search rules', keywords: 'targeting skills filter' },
  { page: '/ai', id: 'ai-providers', label: 'AI: Subscriptions and local runtimes', keywords: 'claude codex chatgpt antigravity llama cpp ollama mlx model' },
  { page: '/ai', id: 'ai-tabs', label: 'AI: Routing, tuning and activity', keywords: 'routing fallback standing instructions grounding cache status' },
  { page: '/settings', id: 'settings-caldav', label: 'Settings: Apple Calendar & Reminders (CalDAV)', keywords: 'caldav radicale apple calendar reminders sync ios macos' },
  { page: '/settings', id: 'settings-mail-alerts', label: 'Settings: Apple Mail and alerts', keywords: 'mail imap drafts push notifications alerts digest email ios' },
  { page: '/settings', id: 'settings-google', label: 'Settings: Google account', keywords: 'oauth connect reconnect disconnect sync' },
] as const;

/**
 * Scrolls to a section once the page has drawn it. It repeats briefly because
 * content loading above the section moves it.
 */
export function scrollToSection(id: string): void {
  let tries = 0;
  let found = 0;
  const step = () => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView?.({ block: 'start' });
      found += 1;
    }
    tries += 1;
    if (found < 4 && tries < 30) window.setTimeout(step, found ? 250 : 100);
  };
  window.setTimeout(step, 50);
}
