import { describe, expect, it } from 'vitest';
import { indexText, verifyQuote } from '../../src/extract/quotes';
import { buildPrompt, parseReply } from '../../src/extract/requirements';
import { classifyRoleFamily, extractSignals, MAX_SIGNALS_PER_KIND } from '../../src/extract/signals';
import { CUSTOMER_POSTING } from './fixtures';

describe('verbatim quote check', () => {
  it('matches after whitespace normalisation and returns the raw span and its offset', () => {
    const text = indexText('Requires  4+ years\n\tof experience. Nice to have: Go.');
    const v = verifyQuote(text, 'Requires 4+ years of experience.');
    expect(v).toEqual({ quote: 'Requires  4+ years\n\tof experience.', charOffset: 0 });
  });

  it('finds a quote in the middle of the posting with the right offset', () => {
    const raw = 'Intro line.\n\nNice to have: Terraform or OpenTofu\n';
    const v = verifyQuote(indexText(raw), 'Terraform or OpenTofu');
    expect(v?.charOffset).toBe(raw.indexOf('Terraform'));
    expect(v?.quote).toBe('Terraform or OpenTofu');
  });

  it('drops a fabricated quote, an empty quote and a case mismatch', () => {
    const text = indexText('Operate Kubernetes clusters.');
    expect(verifyQuote(text, 'Expert in Rust')).toBeNull();
    expect(verifyQuote(text, '   ')).toBeNull();
    expect(verifyQuote(text, 'operate kubernetes clusters.')).toBeNull();
  });

  it('does not treat a missing space as whitespace', () => {
    expect(verifyQuote(indexText('ab cd'), 'abcd')).toBeNull();
  });
});

describe('deterministic signal patterns', () => {
  it('stores the phrase exactly as it appears, with its offset, for mixed case', () => {
    const text = 'We need a DEMO-ready engineer and a Proof of Concept lead.';
    const hits = extractSignals(text);
    for (const h of hits) expect(text.slice(h.charOffset, h.charOffset + h.phrase.length)).toBe(h.phrase);
    expect(hits.map((h) => h.phrase)).toEqual(expect.arrayContaining(['DEMO', 'Proof of Concept']));
  });

  it('finds export-control and citizenship rules, and not ordinary words', () => {
    const kinds = (t: string) =>
      extractSignals(t)
        .filter((h) => h.kind === 'export_control')
        .map((h) => h.phrase);
    expect(
      kinds(
        'ITAR REQUIREMENTS: To conform to U.S. Government export regulations, applicant must be a U.S. citizen',
      ),
    ).toEqual(['ITAR', 'export regulations', 'U.S. citizen']);
    expect(kinds('Must be a US person or hold a green card.')).toEqual(['US person', 'green card']);
    expect(kinds('Help us persuade customers; our exports grow; iterate fast.')).toEqual([]);
  });

  it('caps matches per kind', () => {
    const text = 'demo demo demo demo demo';
    expect(extractSignals(text).filter((h) => h.kind === 'demo')).toHaveLength(MAX_SIGNALS_PER_KIND);
  });

  it('finds the travel percentage and the pay range as written', () => {
    const hits = extractSignals(CUSTOMER_POSTING);
    expect(hits.find((h) => h.kind === 'travel')?.phrase).toBe('Travel: 25%');
    expect(extractSignals('Base $95k - $110k plus bonus').find((h) => h.kind === 'pay_range')?.phrase).toBe(
      '$95k - $110k',
    );
  });

  it('finds nothing in an empty or unrelated text', () => {
    expect(extractSignals('')).toEqual([]);
    expect(extractSignals('We bake bread on Tuesdays.')).toEqual([]);
  });
});

describe('role family by code (ADR-021)', () => {
  it('classifies by title only', () => {
    expect(classifyRoleFamily('Solutions Engineer')).toBe('customer_facing');
    expect(classifyRoleFamily('Forward Deployed Engineer, EMEA')).toBe('customer_facing');
    expect(classifyRoleFamily('Platform Engineer')).toBe('platform');
    expect(classifyRoleFamily('Site Reliability Engineer')).toBe('platform');
  });
});

describe('requirements prompt and reply parsing', () => {
  it('puts the posting in a block with a fresh nonce and truncates to the 12,000 character cap', () => {
    const long = 'x'.repeat(20_000);
    const p = buildPrompt(long, 'abc123');
    expect(p.user.startsWith('<posting-data-abc123>\n')).toBe(true);
    expect(p.user.length).toBeLessThan(12_100);
    expect(p.system).toContain('<posting-data-abc123>');
  });

  it('rejects a reply without a requirements list and keeps the valid items of a list', () => {
    expect(parseReply(null)).toBeNull();
    expect(parseReply({ items: [] })).toBeNull();
    const parsed = parseReply({
      requirements: [
        { level: 'must', skill: 'Go', years: 2, quote: 'Go experience' },
        { level: 'must', skill: '', years: 2, quote: 'Go experience' },
        { level: 'must', skill: 'Go', years: 99, quote: 'Go experience' },
      ],
    });
    expect(parsed).toEqual({
      items: [{ level: 'must', skill: 'Go', years: 2, quote: 'Go experience' }],
      facts: { clearance: null, degree: null, years: null, pay: null },
      malformed: 2,
    });
  });

  it('reads the facts object, counts a malformed fact, and treats a missing one as unstated', () => {
    const parsed = parseReply({
      requirements: [],
      facts: {
        clearance: { level: 'must', quote: 'active Secret clearance' },
        degree: { quote: 'Bachelor’s degree or equivalent experience' },
        years: { level: 'often', quote: '5+ years' },
      },
    });
    expect(parsed?.facts).toEqual({
      clearance: { level: 'must', quote: 'active Secret clearance' },
      degree: { level: 'must', quote: 'Bachelor’s degree or equivalent experience' },
      years: null,
      pay: null,
    });
    expect(parsed?.malformed).toBe(1);
    expect(parseReply({ requirements: [], facts: 'none' })?.malformed).toBe(1);
  });

  it('asks for the four facts and keeps the posting fenced', () => {
    const { system } = buildPrompt('text', 'n0nce');
    for (const word of ['"clearance"', '"degree"', '"years"', '"pay"', 'or equivalent experience']) {
      expect(system).toContain(word);
    }
  });
});
