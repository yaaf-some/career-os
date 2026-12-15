/**
 * Four stated facts read from a posting (issue #441, redesign plan E5): clearance, degree,
 * years of experience and base pay. Pure, no I/O.
 *
 * The model only reads: for each fact it returns the phrase that states it, copied from the
 * posting, and whether the posting treats it as a must or a nice-to-have. The quote is checked
 * against the posting like every requirement quote (ADR-022). Code then decides each value from
 * the checked quote alone: whether a clearance is needed now or can be obtained later, whether a
 * degree has an "or equivalent experience" way round it, the number of years, and the yearly
 * base pay in US dollars. A quote that does not say what it is supposed to say counts as unstated.
 *
 * The checked quotes are stored as `job_signals` rows of their own kinds (`factSignalKind`), so
 * no new table is needed; `factsFromSignals` reads them back for scoring.
 */
import { z } from 'zod';
import type { IndexedText } from './quotes';
import { verifyQuote } from './quotes';

export const FACT_NAMES = ['clearance', 'degree', 'years', 'pay'] as const;
export type FactName = (typeof FACT_NAMES)[number];

export interface StatedFact {
  quote: string;
  level: 'must' | 'nice';
}

export type StatedFacts = Record<FactName, StatedFact | null>;

export const NO_FACTS: StatedFacts = { clearance: null, degree: null, years: null, pay: null };

const factSchema = z.object({
  quote: z.string().trim().min(3).max(400),
  // Left out is a must, as for requirements.
  level: z
    .enum(['must', 'nice'])
    .nullish()
    .transform((v) => v ?? 'must'),
});

/**
 * The reply's `facts` object. Left out, or not an object, means the reader stated none. Each fact
 * is checked on its own: a malformed one is counted and treated as unstated.
 */
export function parseFacts(value: unknown): { facts: StatedFacts; malformed: number } {
  const facts: StatedFacts = { ...NO_FACTS };
  let malformed = 0;
  if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) {
    return { facts, malformed: value === null || value === undefined ? 0 : 1 };
  }
  const obj = value as Record<string, unknown>;
  for (const name of FACT_NAMES) {
    const raw = obj[name];
    if (raw === null || raw === undefined) continue;
    const parsed = factSchema.safeParse(raw);
    if (parsed.success) facts[name] = parsed.data;
    else malformed++;
  }
  return { facts, malformed };
}

export interface KeptFact {
  name: FactName;
  level: 'must' | 'nice';
  /** The exact text from the ORIGINAL posting. */
  quote: string;
  charOffset: number;
}

/** ADR-022: a fact counts only when its quote occurs verbatim in the original posting. */
export function verifyFacts(
  indexed: IndexedText,
  facts: StatedFacts,
): { kept: KeptFact[]; unsupported: number } {
  const kept: KeptFact[] = [];
  let unsupported = 0;
  for (const name of FACT_NAMES) {
    const f = facts[name];
    if (!f) continue;
    const verified = verifyQuote(indexed, f.quote);
    if (!verified) {
      unsupported++;
      continue;
    }
    kept.push({ name, level: f.level, quote: verified.quote, charOffset: verified.charOffset });
  }
  return { kept, unsupported };
}

/** Signal kinds for stored facts: `stated_<name>` for a must, `stated_<name>_nice` for a nice-to-have. */
export const FACT_SIGNAL_PREFIX = 'stated_';

export function factSignalKind(name: FactName, level: 'must' | 'nice'): string {
  return `${FACT_SIGNAL_PREFIX}${name}${level === 'nice' ? '_nice' : ''}`;
}

export function isFactSignal(kind: string): boolean {
  return kind.startsWith(FACT_SIGNAL_PREFIX);
}

/** Reads stored fact signals back. The first of each name wins (signals come in posting order). */
export function factsFromSignals(signals: readonly { kind: string; phrase: string }[]): StatedFacts {
  const facts: StatedFacts = { ...NO_FACTS };
  for (const s of signals) {
    if (!isFactSignal(s.kind)) continue;
    const rest = s.kind.slice(FACT_SIGNAL_PREFIX.length);
    const nice = rest.endsWith('_nice');
    const name = (nice ? rest.slice(0, -'_nice'.length) : rest) as FactName;
    if (!(FACT_NAMES as readonly string[]).includes(name) || facts[name]) continue;
    facts[name] = { quote: s.phrase, level: nice ? 'nice' : 'must' };
  }
  return facts;
}

// ---- Code decides ---------------------------------------------------------------------------

/** Words that make a stated item a preference rather than a requirement. */
const PREFERRED =
  /\b(?:prefer(?:red|ably)?|ideally|(?:a|is a|would be a) (?:plus|bonus)|bonus|nice to have|desired|desirable|would be (?:great|nice))\b/i;

const CLEARANCE_WORD =
  /\bclearances?\b|\btop secret\b|\bsecret\b|\bTS\/SCI\b|\bpublic trust\b|\bpolygraph\b/i;
/** A clearance the candidate can get after hiring, not one held now. */
const OBTAINABLE =
  /\b(?:obtain(?:ing|able)?|eligib(?:le|ility)|be granted|ability to (?:get|gain|receive)|able to (?:get|gain|receive)|willing(?:ness)? to (?:get|undergo|apply))\b/i;

/**
 * True: a clearance must be held already. False: the posting mentions one, but it can be obtained
 * later or is only preferred. Null: not stated, or the quote does not name a clearance.
 */
export function clearanceRequired(f: StatedFact | null): boolean | null {
  if (!f || !CLEARANCE_WORD.test(f.quote)) return null;
  return f.level === 'must' && !OBTAINABLE.test(f.quote) && !PREFERRED.test(f.quote);
}

const DEGREE_WORD =
  /\bdegrees?\b|\bbachelor|\bmaster['’]?s\b|\bmasters\b|\bph\.?\s?d\b|\bdoctorate\b|\b(?:B|M)\.?S(?:c)?\.?(?=\s|$|,)|\bB\.?A\.?(?=\s|$|,)/i;
/** "Or equivalent experience" and its relatives: a way round the degree. */
const EQUIVALENT =
  /\bor (?:an? )?(?:equivalent|comparable)\b|\bequivalent (?:\w+ ){0,2}experience\b|\bin lieu of\b|\bor (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\+? (?:years|yrs)\b/i;

/**
 * True: a degree is a strict requirement. False: stated with a way round it ("or equivalent
 * experience") or only preferred. Null: not stated, or the quote does not name a degree.
 */
export function degreeRequired(f: StatedFact | null): boolean | null {
  if (!f || !DEGREE_WORD.test(f.quote)) return null;
  return f.level === 'must' && !EQUIVALENT.test(f.quote) && !PREFERRED.test(f.quote);
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
};
const YEARS =
  /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen)\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*\+?\s*)?(?:or more\s+|plus\s+)?(?:years?|yrs?)\b/i;

/** The lowest number of years the quote asks for, and whether it is a must. Null when it names none. */
export function yearsStated(f: StatedFact | null): { min: number; hard: boolean } | null {
  if (!f) return null;
  const m = YEARS.exec(f.quote);
  if (!m?.[1]) return null;
  const word = m[1].toLowerCase();
  const min = /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS[word];
  if (min === undefined || min > 40) return null;
  return { min, hard: f.level === 'must' && !PREFERRED.test(f.quote) };
}

/** Another currency, written before or after the amount. US dollars are `$`, `US$` or `USD`. */
const OTHER_CURRENCY = /[£€¥₹]|\b(?:C|CA|A|AU|NZ|S|HK|MX)\$|\b(?:CAD|AUD|EUR|GBP|NZD|SGD|INR|CHF|JPY|MXN)\b/i;
const NOT_YEARLY =
  /\b(?:per|an|a|\/)\s*(?:hour|hr|day|week|month)\b|\/\s*(?:hr|h|mo)\b|\bhourly\b|\bmonthly\b|\bdaily\b/i;
/** On-target earnings mix base pay with commission, so a figure that is only OTE is not a base. */
const OTE_ONLY = /\bOTE\b|\bon[- ]target earnings?\b/i;
const AMOUNT = /(?:US\$|USD\s?|\$)\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?([kK])?\b/;

/**
 * The yearly base pay's lower end in US dollars, from the quoted range. Null when the quote gives
 * no dollar amount, another currency, an hourly or monthly rate, or on-target earnings only: pay
 * that is unknown, never zero.
 */
export function payBaseMin(f: StatedFact | null): number | null {
  if (!f) return null;
  const q = f.quote;
  if (OTHER_CURRENCY.test(q) || NOT_YEARLY.test(q)) return null;
  if (OTE_ONLY.test(q) && !/\bbase\b/i.test(q)) return null;
  const m = AMOUNT.exec(q);
  if (!m?.[1]) return null;
  const value = Number(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1);
  // Below 1,000 a year is an hourly figure without its "per hour": unknown, not low.
  return Number.isFinite(value) && value >= 1000 ? Math.round(value) : null;
}
