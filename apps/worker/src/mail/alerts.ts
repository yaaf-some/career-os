/**
 * Job-alert emails, read by code (2026-12-10). The owner forwards LinkedIn, Indeed and Glassdoor
 * alert emails to the app's address; this module turns one alert into a list of finds (link,
 * title, company, place). It never follows a link and never fetches LinkedIn: the find is what the
 * email itself says. The email is data, never instructions (docs/trust.md).
 *
 * The parse is template-free on purpose, so a redesign of an alert is less likely to break it:
 *
 * 1. Every link in the HTML is decoded (entities, then up to three layers of URL encoding, which
 *    is how tracking redirects wrap the real link) and matched against each site's job-link shape:
 *    LinkedIn `/jobs/view/<id>`, Indeed `jk=<hex>`, Glassdoor `jobListingId=<n>` or `jl=<n>`.
 * 2. Links are grouped by job id, in the order they first appear.
 * 3. The title is the first link text for that job that is not a button ("View job", "Apply").
 *    The company and place are the first short lines of text after that job's links and before
 *    the next job's, with LinkedIn's "Company · Place" split on the dot.
 */
import { cleanText } from '../discovery/adapters';

export type AlertSite = 'linkedin' | 'indeed' | 'glassdoor';

export interface AlertFind {
  url: string;
  title: string | null;
  company: string | null;
  location: string | null;
}

/** Sender domains whose alerts are read. Anything else is not parsed. */
const SITES: Record<AlertSite, RegExp> = {
  linkedin: /(^|\.)linkedin\.com$/i,
  indeed: /(^|\.)indeed\.com$/i,
  glassdoor: /(^|\.)glassdoor\.com$/i,
};

/** The site an alert came from, by the domain of its From address. */
export function alertSite(fromAddress: string | null | undefined): AlertSite | null {
  const domain = /@([a-z0-9.-]+)$/i.exec((fromAddress ?? '').trim())?.[1];
  if (!domain) return null;
  for (const [site, re] of Object.entries(SITES) as [AlertSite, RegExp][]) if (re.test(domain)) return site;
  return null;
}

const MAX_FINDS = 50;
const BUTTON =
  /^(view( the)? job|view|apply( now)?|easy apply|see (the )?job|see more|more jobs|see all jobs|save|new|promoted|actively recruiting|be an early applicant)$/i;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  middot: '·',
};
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code =
        body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Undo up to three layers of URL encoding, stopping at the first that does not decode. */
function unwrap(href: string): string {
  let s = href;
  for (let i = 0; i < 3; i++) {
    let next: string;
    try {
      next = decodeURIComponent(s);
    } catch {
      break;
    }
    if (next === s) break;
    s = next;
  }
  return s;
}

/** The job's own link, rebuilt from its id, or null when the link is not a job link of this site. */
export function jobLink(site: AlertSite, href: string): { id: string; url: string } | null {
  const s = unwrap(decodeEntities(href));
  if (site === 'linkedin') {
    const m = /linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/?#"'\s]*?-)?(\d{6,20})(?=[/?#"'\s]|$)/i.exec(s);
    return m?.[1] ? { id: m[1], url: `https://www.linkedin.com/jobs/view/${m[1]}` } : null;
  }
  if (site === 'indeed') {
    const m = /[?&](?:jk|vjk)=([0-9a-f]{16})\b/i.exec(s);
    return m?.[1]
      ? { id: m[1].toLowerCase(), url: `https://www.indeed.com/viewjob?jk=${m[1].toLowerCase()}` }
      : null;
  }
  const m = /[?&](?:jobListingId|jl)=(\d{5,20})\b/i.exec(s);
  return m?.[1] ? { id: m[1], url: `https://www.glassdoor.com/job-listing/j?jl=${m[1]}` } : null;
}

/** HTML to lines of text: block tags become line breaks, everything else is stripped. */
function toLines(html: string): string[] {
  return decodeEntities(
    html
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|td|tr|li|h[1-6]|table|span)>/gi, '\n')
      .replace(/<[^>]*>/g, ' '),
  )
    .split('\n')
    .map((l) => l.replace(/[\s ​-‍﻿]+/g, ' ').trim())
    .filter((l) => l !== '');
}

interface Anchor {
  start: number;
  end: number;
  href: string;
  text: string;
}

function anchors(html: string): Anchor[] {
  const out: Anchor[] = [];
  const re = /<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;
  for (let m = re.exec(html); m !== null; m = re.exec(html)) {
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      href: m[2] ?? '',
      text: toLines(m[3] ?? '').join(' '),
    });
  }
  return out;
}

const short = (l: string) => l.length <= 120;

/** One alert's finds, in the order the email lists them. */
export function parseAlert(site: AlertSite, html: string): AlertFind[] {
  const groups: { id: string; url: string; anchors: Anchor[] }[] = [];
  const byId = new Map<string, (typeof groups)[number]>();
  for (const a of anchors(html)) {
    const link = jobLink(site, a.href);
    if (!link) continue;
    let g = byId.get(link.id);
    if (!g) {
      if (groups.length >= MAX_FINDS) continue;
      g = { id: link.id, url: link.url, anchors: [] };
      byId.set(link.id, g);
      groups.push(g);
    }
    g.anchors.push(a);
  }

  return groups.map((g, i) => {
    const title = g.anchors.map((a) => a.text).find((t) => t !== '' && !BUTTON.test(t) && short(t)) ?? null;
    // The text that belongs to this job: from its title link to the next job's first link.
    const titleAnchor = g.anchors.find((a) => a.text === title) ?? g.anchors[0];
    const nextStart = groups[i + 1]?.anchors[0]?.start ?? html.length;
    const from = titleAnchor ? titleAnchor.end : 0;
    const lines = toLines(html.slice(from, Math.max(from, nextStart))).filter(
      (l) => short(l) && l !== title && !BUTTON.test(l) && !/^[\d,.$€£\s/-]+$/.test(l),
    );
    let company: string | null = null;
    let location: string | null = null;
    const first = lines[0] ?? null;
    if (first && first.includes('·')) {
      const [c, ...rest] = first.split('·').map((s) => s.trim());
      company = c || null;
      location = rest.join(' · ') || null;
    } else {
      company = first;
      location = lines[1] ?? null;
    }
    return {
      url: g.url,
      title: cleanText(title, 300),
      company: cleanText(company, 200),
      location: cleanText(location, 200),
    };
  });
}
