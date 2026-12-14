/**
 * The letter's two free paragraphs, in your own words (ADR-026). The Worker composes the letter from
 * the template, your facts copied word for word, and these two paragraphs, and keeps only what it
 * composed, so they are the one thing you can rewrite in place. It does not hand them back with the
 * letter, so each is kept per browser, per job, to show again next time. Storage can be blocked or
 * empty (a private window, cleared site data): every touch is guarded, and the fields then start blank.
 */
export interface OwnWords {
  whyCompany: string;
  closing: string;
}

const KEY = (jobId: string) => `career-os:letter:${jobId}`;

export function loadWords(jobId: string): OwnWords {
  try {
    const raw = localStorage.getItem(KEY(jobId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      const o = parsed as Record<string, unknown>;
      return {
        whyCompany: typeof o.whyCompany === 'string' ? o.whyCompany : '',
        closing: typeof o.closing === 'string' ? o.closing : '',
      };
    }
  } catch {
    // Nothing kept, or not readable: start blank.
  }
  return { whyCompany: '', closing: '' };
}

export function saveWords(jobId: string, words: OwnWords): void {
  try {
    localStorage.setItem(KEY(jobId), JSON.stringify(words));
  } catch {
    // Nowhere to keep it: the fields start blank next time.
  }
}

/** The letter's text as the paragraphs it is read in: blank lines split it, empty ones are dropped. */
export function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}
