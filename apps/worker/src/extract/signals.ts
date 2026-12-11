/**
 * Deterministic signals and role family (ADR-020 tier 1, ADR-021 step 2 and 3).
 *
 * Pure: a posting goes in, matches come out. Each match carries the exact phrase as it
 * appears in the posting and its offset into the raw text, so a person can check it.
 * Matching is case-insensitive, but the stored phrase is always the raw substring.
 */
import type { RoleFamily } from '../scoring/types';

/** Bump when a pattern, the family rule or the offset rule changes. Stored on every row. */
export const EXTRACT_ENGINE_VERSION = 1;

/** Keeps D1 writes small: at most this many matches per kind in one posting. */
export const MAX_SIGNALS_PER_KIND = 3;

export interface SignalHit {
  kind: string;
  phrase: string;
  charOffset: number;
}

/** Every pattern is global so `matchAll` finds each occurrence; offsets come from the raw text. */
const PATTERNS: readonly { kind: string; pattern: RegExp }[] = [
  {
    kind: 'demo',
    pattern: /\b(?:product |customer |technical )?demos?\b|\bdemonstrat(?:e|es|ing|ion|ions)\b/gi,
  },
  { kind: 'proof_of_concept', pattern: /\bproofs? of concept\b|\bPOCs?\b/gi },
  { kind: 'discovery_call', pattern: /\bdiscovery (?:calls?|sessions?|meetings?)\b/gi },
  { kind: 'presentation', pattern: /\bpresentations?\b|\bpresenting to\b/gi },
  {
    kind: 'travel',
    pattern:
      /\b(?:up to |approximately |about |~)?\d{1,3} ?% (?:of (?:the )?(?:time |your time )?)?travel\w*|\btravel\w*[^.\n]{0,40}?\b\d{1,3} ?%/gi,
  },
  { kind: 'quota', pattern: /\bquotas?\b|\bon[- ]target earnings?\b|\bOTE\b/gi },
  { kind: 'on_call', pattern: /\bon[- ]call\b/gi },
  { kind: 'runbook', pattern: /\brunbooks?\b|\bplaybooks?\b/gi },
  { kind: 'agent', pattern: /\bagentic\b|\bAI agents?\b|\bagent runbooks?\b/gi },
  {
    kind: 'years_experience',
    pattern: /\b\d{1,2}\+? ?(?:years?|yrs?)(?: of)? (?:[\w-]+ ){0,3}?experience\b/gi,
  },
  { kind: 'degree', pattern: /\b(?:bachelor|master)(?:['’]s)? (?:degree|of)\b|\bdegree in\b/gi },
  {
    kind: 'work_authorization',
    pattern: /\bwork authori[sz]ation\b|\bauthori[sz]ed to work\b|\beligible to work\b|\bsponsorship\b/gi,
  },
  {
    kind: 'clearance',
    pattern:
      /\bsecurity clearance\b|\bsecret clearance\b|\btop secret\b|\bpublic trust\b|\bclearance required\b/gi,
  },
  {
    // Export control and citizenship rules: a dealbreaker code can see without a model.
    kind: 'export_control',
    pattern:
      /\bITAR\b|\bexport[- ](?:control(?:led|s)?|regulations?|laws?)\b|\bU\.S\. (?:citizens?(?:hip)?|persons?|nationals?)\b|\bUS (?:citizens?(?:hip)?|persons?)\b|\bgreen card\b/gi,
  },
  { kind: 'workplace', pattern: /\bremote\b|\bhybrid\b|\bon[- ]?sites?\b/gi },
  {
    kind: 'pay_range',
    pattern: /[$£€] ?\d[\d,]*(?:\.\d+)?k? ?(?:-|–|to) ?[$£€]? ?\d[\d,]*(?:\.\d+)?k?/gi,
  },
];

/** The signal kinds this module can emit, in pattern order. */
export const SIGNAL_KINDS: readonly string[] = PATTERNS.map((p) => p.kind);

export function extractSignals(text: string): SignalHit[] {
  const hits: SignalHit[] = [];
  for (const { kind, pattern } of PATTERNS) {
    let n = 0;
    for (const m of text.matchAll(pattern)) {
      if (n >= MAX_SIGNALS_PER_KIND) break;
      if (!m[0] || m.index === undefined) continue;
      hits.push({ kind, phrase: m[0], charOffset: m.index });
      n++;
    }
  }
  return hits;
}

/**
 * Title-based family (ADR-021: classified by code, never by a model). A title that names a
 * customer-facing sub-family is customer-facing; everything else is platform, the default search.
 */
const CUSTOMER_FACING_TITLE =
  /\b(?:solutions?|customer|implementation|onboarding|forward[- ]deployed|developer advocate|developer relations|technical account|pre-?sales|sales engineer|technical support|support engineer|field engineer|deployment engineer)\b/i;

export function classifyRoleFamily(title: string): RoleFamily {
  return CUSTOMER_FACING_TITLE.test(title) ? 'customer_facing' : 'platform';
}
