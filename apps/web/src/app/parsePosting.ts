/**
 * What can be read from something pasted into Add a job: a link, a share message
 * ("Check out this job at Acme: Solutions Engineer https://…"), or a whole posting copied from
 * LinkedIn, Indeed or a careers page. Only a guess, to fill the fields: the owner sees and
 * corrects every one before anything is saved. Pasted text is data, never instructions.
 */

export interface PastedPosting {
  url?: string;
  title?: string;
  company?: string;
  location?: string;
  /** The posting text, when what was pasted is a posting and not only a share line. */
  text?: string;
  /** Where the link comes from (`linkedin`, `indeed`), for the job's tag. */
  via?: string;
}

/** Shorter than this (after the link is taken out), what was pasted is a share line, not a posting. */
const POSTING_MIN = 200;

const URL_RE = /https?:\/\/[^\s<>"'`]+/i;
const PLACE_RE =
  /(,\s*[A-Z]{2}\b|\b(remote|hybrid|on-?site|united states|los angeles|california|anywhere)\b|\b[A-Z][a-z]+,\s*[A-Z][a-z]+)/i;
/** Lines a copied page starts with that are buttons and labels, not the posting. */
const NOISE_LINE =
  /^(linkedin|indeed|save|saved|apply|easy apply|apply now|share|show more|show less|report this job|promoted|actively recruiting|\d+ (applicants?|people clicked apply).*|reposted .*|posted .*|\d+ (days?|weeks?|hours?|months?) ago.*|jobs?|home|menu|sign in|join now)$/i;

export function viaFor(url: string | undefined): string | undefined {
  if (!url) return undefined;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  if (host === 'linkedin.com' || host.endsWith('.linkedin.com') || host === 'lnkd.in') return 'linkedin';
  if (/(^|\.)indeed\./.test(host)) return 'indeed';
  if (/(^|\.)glassdoor\./.test(host)) return 'glassdoor';
  return undefined;
}

const clean = (s: string | undefined, max: number): string | undefined => {
  const v = s
    ?.replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-–—|·•:]+|[-–—|·•:]+$/g, '')
    .trim();
  return v ? v.slice(0, max) : undefined;
};

/** A site's name at the end of a share line: "… | LinkedIn", "- Indeed.com". */
const stripSite = (s: string) => s.replace(/\s*[|–—-]\s*(linkedin|indeed(\.com)?|glassdoor)\s*$/i, '');

export function parsePasted(raw: string): PastedPosting {
  const input = raw.replace(/\r\n?/g, '\n').trim();
  if (input === '') return {};
  const found = URL_RE.exec(input);
  const url = found ? found[0].replace(/[.,;:!?)\]]+$/, '') : undefined;
  const rest = (found ? input.replace(found[0], ' ') : input).trim();
  const out: PastedPosting = { url, via: viaFor(url) };

  if (rest.length < POSTING_MIN) {
    Object.assign(out, fromShareLine(rest));
    return dropEmpty(out);
  }
  out.text = rest;
  Object.assign(out, fromPosting(rest));
  return dropEmpty(out);
}

/** A share line: "Check out this job at Acme: Solutions Engineer", "Solutions Engineer at Acme", "Title - Company - Place". */
function fromShareLine(line: string): Partial<PastedPosting> {
  const s = stripSite(line.replace(/\s+/g, ' ').trim());
  if (s === '') return {};
  const checkOut =
    /(?:check out this job|job opening|i'?m hiring|we'?re hiring)\s+at\s+(.+?)\s*[:–—-]\s*(.+)$/i.exec(s);
  if (checkOut) return { company: clean(checkOut[1], 200), title: clean(checkOut[2], 300) };
  const dashed = s.split(/\s+[–—-]\s+/);
  if (dashed.length >= 2 && dashed.length <= 3) {
    const [title, company, place] = dashed;
    return { title: clean(title, 300), company: clean(company, 200), location: clean(place, 200) };
  }
  const at = /^(.+?)\s+(?:at|@)\s+(.+)$/i.exec(s);
  if (at) return { title: clean(at[1], 300), company: clean(at[2], 200) };
  return { title: clean(s, 300) };
}

/** A whole posting: labelled lines first, then the shape of its first lines. */
function fromPosting(text: string): Partial<PastedPosting> {
  const label = (names: string) => new RegExp(`^\\s*(?:${names})\\s*:\\s*(.+)$`, 'im').exec(text)?.[1];
  const out: Partial<PastedPosting> = {
    title: clean(label('job title|title|position|role'), 300),
    company: clean(label('company|company name|employer|organization'), 200),
    location: clean(label('location|job location|where|office'), 200),
  };

  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !NOISE_LINE.test(l))
    .slice(0, 8);

  // LinkedIn's header line: "Acme · Los Angeles, CA (Hybrid) · 2 weeks ago · Over 100 applicants".
  const dotted = lines.find((l) => l.includes(' · '));
  if (dotted) {
    const parts = dotted.split(' · ').map((p) => p.trim());
    out.company ??= clean(parts[0], 200);
    const place = parts.slice(1).find((p) => PLACE_RE.test(p));
    out.location ??= clean(place, 200);
  }

  const first = lines[0];
  if (first && first.length <= 120 && !/^about\b/i.test(first)) {
    const at = /^(.+?)\s+at\s+(.+)$/i.exec(first);
    if (at && !out.title) {
      out.title = clean(at[1], 300);
      out.company ??= clean(at[2], 200);
    } else {
      out.title ??= clean(stripSite(first), 300);
    }
  }
  // Below the title: a short line that is not a place is the company; the first place-like line is where.
  for (const line of lines.slice(1, 6)) {
    if (line === dotted || line.length > 80) continue;
    if (PLACE_RE.test(line)) {
      out.location ??= clean(line, 200);
    } else if (!out.company && line.length <= 60 && !/[.!?]$/.test(line)) {
      out.company = clean(line, 200);
    }
  }
  return out;
}

function dropEmpty(p: PastedPosting): PastedPosting {
  const out: PastedPosting = {};
  for (const [k, v] of Object.entries(p) as [keyof PastedPosting, string | undefined][]) if (v) out[k] = v;
  return out;
}
