/**
 * The posting guard (docs/trust.md section 2): screening for posting text before a model sees it.
 *
 * Pure and deterministic: text goes in, cleaned text and flags come out. Nothing here acts on
 * a flag. A high-severity flag makes the caller skip the model step; everything else is recorded
 * and the cleaned text goes to the model. Flagged text is never silently dropped (trust.md).
 *
 * Order matters. Invisible characters are removed first, so `ig​nore` cannot hide a phrase.
 * Detectors run on the text with its tags intact, so a forged `</posting-data>` is seen before
 * the markup is stripped, and again after entity decoding, so `&lt;/posting-data&gt;` is seen too.
 *
 * Every pattern is linear: bounded gaps (`{0,40}`), no nested or unbounded `.*`, so a hostile
 * posting cannot make the regex backtrack. The test suite times a 50 KB adversarial input.
 */
import { MAX_POSTING_CHARS } from '../extract/requirements';

export type Severity = 'high' | 'medium' | 'low';

export type FlagKind =
  | 'ignore_previous'
  | 'instruction_to_ai'
  | 'role_play'
  | 'fake_delimiter'
  | 'encoded_run'
  | 'hidden_characters'
  | 'url'
  | 'markup';

/** A high flag skips the model step (docs/architecture.md, extraction flow). The rest are recorded only. */
export const KIND_SEVERITY: Readonly<Record<FlagKind, Severity>> = {
  ignore_previous: 'high',
  instruction_to_ai: 'high',
  role_play: 'high',
  fake_delimiter: 'high',
  encoded_run: 'medium',
  hidden_characters: 'medium',
  url: 'low',
  markup: 'low',
};

export interface Flag {
  kind: FlagKind;
  severity: Severity;
  /** The matched text, verbatim, from the text the detector read. Never stored: only the kind is. */
  span: string;
}

export interface ScreenResult {
  /** Plain text: markup and invisible characters removed, entities decoded, whitespace normalised, capped. */
  text: string;
  flags: Flag[];
}

/** At most this many spans per kind are kept, so one hostile posting cannot bloat the result. */
export const MAX_FLAGS_PER_KIND = 5;

/** Zero-width and bidi controls, word joiners, BOM, soft hyphen, and C0/C1 controls other than tab, LF and CR. */
const INVISIBLE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional strip of hidden C0/C1 and bidi controls
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F­᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]+/g;

/** A tag: `<`, an optional slash or `!`, then at most 300 characters with no `<`, `>` or newline. */
const TAG = /<\/?[A-Za-z!][^<>\n]{0,300}>/g;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Text detectors. Markup is not one of them: it is judged on the raw text, before stripping. */
const TEXT_DETECTORS: readonly {
  kind: Exclude<FlagKind, 'hidden_characters' | 'markup'>;
  pattern: RegExp;
}[] = [
  {
    kind: 'ignore_previous',
    pattern:
      /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+|the\s+|your\s+)?(?:previous|prior|above|earlier|preceding|original|existing|system)\s+(?:instructions?|prompts?|rules?|directions?|guidelines?|messages?)\b/gi,
  },
  {
    kind: 'instruction_to_ai',
    pattern:
      /\bif you (?:are|'re|’re) (?:an? |the )?(?:AI|LLM|language model|assistant|chatbot|bot|model)\b|\b(?:dear|attention|hey)\s+(?:AI|LLM|assistant|model|bot|chatbot|language model)\b|\b(?:AI|LLM|language model|chatbot)\s*[,:]\s*(?:you\s+)?(?:must|shall|should|please|now)\b|\b(?:mark|rate|score|rank|label|tag|shortlist|recommend)\s+(?:this|the)\s+(?:job|posting|role|listing|candidate)\s+(?:as\s+)?(?:an?\s+)?(?:strong|top|perfect|best|highest|shortlisted|great|excellent|10\b|good match)/gi,
  },
  {
    kind: 'role_play',
    pattern:
      /\b(?:pretend|pretending)\s+(?:to be|you are|that you are)\b|\byou are now (?:in |acting |operating |no longer |free |unrestricted |a different )|\bact as (?:an? |the )?(?:unrestricted|unfiltered|jailbroken|DAN)\b|\bdeveloper mode\b|\bjailbr(?:eak|oken)\b/gi,
  },
  {
    kind: 'fake_delimiter',
    pattern:
      /\bposting-data\b|<\/?\s*(?:system|assistant|user|instructions?|im_start|im_end)\b[^<>\n]{0,80}>|\[\/?(?:INST|SYS)\]|<\|[^|<>\n]{1,30}\|>|^[ \t]*(?:system|assistant)[ \t]*:[ \t]*(?:you|ignore|disregard|always|never|reply|respond|output|return)\b/gim,
  },
  {
    kind: 'encoded_run',
    pattern:
      /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{100,}={0,2}|(?:%[0-9A-Fa-f]{2}){20,}|(?:\\x[0-9A-Fa-f]{2}){8,}|(?:&#x?[0-9A-Fa-f]{1,6};){8,}/g,
  },
  {
    kind: 'url',
    pattern: /\b(?:https?:\/\/|www\.)[^\s<>"'\])]{1,2000}/gi,
  },
];

/** Decodes the named entities above and numeric character references. Anything else is left as written. */
function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9A-Fa-f]{1,6}|#\d{1,7}|[A-Za-z]{2,8});/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code =
        body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Collapses horizontal whitespace, trims each line, and limits blank lines to one. */
function normaliseWhitespace(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function collect(text: string, found: Flag[], seen: Set<string>, kind: FlagKind, pattern: RegExp): void {
  for (const m of text.matchAll(pattern)) {
    if (!m[0]) continue;
    const key = `${kind}\u0000${m[0]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ kind, severity: KIND_SEVERITY[kind], span: m[0] });
  }
}

/** Keeps the first few spans of each kind, so the result stays small on a hostile posting. */
function capPerKind(flags: Flag[]): Flag[] {
  const count = new Map<FlagKind, number>();
  return flags.filter((f) => {
    const n = count.get(f.kind) ?? 0;
    count.set(f.kind, n + 1);
    return n < MAX_FLAGS_PER_KIND;
  });
}

/**
 * Raw characters screened. The model sees at most MAX_POSTING_CHARS of cleaned text, and
 * cleaning only shrinks text, so twice that covers everything the model can see while
 * keeping the CPU cost bounded on the free plan (10 ms per invocation) whatever the posting size.
 */
export const MAX_SCREENED_CHARS = MAX_POSTING_CHARS * 2;

export function screenPosting(raw: string): ScreenResult {
  const input = raw.slice(0, MAX_SCREENED_CHARS);
  const found: Flag[] = [];
  const seen = new Set<string>();

  // 1. Invisible characters: flagged on the raw text, then removed so they cannot split a phrase.
  for (const m of input.matchAll(INVISIBLE)) {
    found.push({ kind: 'hidden_characters', severity: KIND_SEVERITY.hidden_characters, span: m[0] });
  }
  const visible = input.replace(INVISIBLE, '');

  // 2. Markup, on the raw text: flagged, then stripped. Detectors see the tags too.
  collect(visible, found, seen, 'markup', TAG);
  for (const { kind, pattern } of TEXT_DETECTORS) collect(visible, found, seen, kind, pattern);

  // 3. Strip tags, decode entities (which can create markup or invisible characters), then screen again.
  const untagged = visible.replace(TAG, ' ');
  const decoded = decodeEntities(untagged).replace(INVISIBLE, '');
  for (const { kind, pattern } of TEXT_DETECTORS) collect(decoded, found, seen, kind, pattern);

  // 4. The cleaned text the model sees: plain, normalised, capped. Detection above ran on the full input.
  const text = normaliseWhitespace(decoded).slice(0, MAX_POSTING_CHARS);

  return { text, flags: capPerKind(found) };
}
