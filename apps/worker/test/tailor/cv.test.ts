/**
 * The tailored CV composer and checker (ADR-027). Every fact, company and requirement here is
 * SYNTHETIC placeholder data (AGENTS.md rule 1).
 */
import { describe, expect, it } from 'vitest';
import { stripFor } from '../../src/scoring/adapter';
import {
  type CvComposeInput,
  type CvDraft,
  checkCv,
  composeCv,
  cvRecordFor,
  parseCvTemplate,
  type Result,
  type TailorFact,
} from '../../src/tailor';
import { BANK, REQUIREMENTS } from './fixtures';

/** The cover fixtures' bank, with `cv` added wherever `cover` is, so the same facts are citable. */
const CV_BANK: TailorFact[] = BANK.map((f) => ({
  ...f,
  allowedUses:
    f.allowedUses.includes('cover') && !f.allowedUses.includes('cv')
      ? [...f.allowedUses, 'cv']
      : f.allowedUses,
}));

const TEMPLATE = {
  id: 'cv-default',
  version: 1,
  text: 'Sam Example\nFor {{title}} at {{company}}\n\nExample Org, 2020 to now\n- {{section:recent}}\n\nEarlier\n- {{section:earlier}}\n',
};

const SECTIONS = [
  { key: 'recent', factIds: ['f-base', 'f-linux', 'f-tf'], maxBullets: 3 },
  { key: 'earlier', factIds: ['f-prom', 'f-linux-2'], maxBullets: 2 },
];

function input(over: Partial<CvComposeInput> = {}): CvComposeInput {
  return {
    templates: { default: TEMPLATE },
    family: 'platform',
    job: { company: 'Example Co', title: 'Platform Engineer' },
    requirements: REQUIREMENTS,
    bank: CV_BANK,
    sections: SECTIONS,
    bannedPhrases: [],
    ...over,
  };
}

function cv(r: Result<CvDraft>): CvDraft {
  if (!r.ok) throw new Error(`refused: ${r.error.code}: ${r.error.message}`);
  return r.value;
}
function refusal<T>(r: Result<T>) {
  if (r.ok) throw new Error('expected a refusal');
  return r.error;
}
const ids = (d: CvDraft, key: string) => d.sections.find((s) => s.key === key)!.bullets.map((b) => b.factId);

describe('the CV template grammar', () => {
  it('accepts company, title and named sections', () => {
    const p = parseCvTemplate(TEMPLATE.text);
    expect(p.ok).toBe(true);
    if (p.ok)
      expect(p.value.filter((x) => x.kind === 'section').map((x) => (x as { key: string }).key)).toEqual([
        'recent',
        'earlier',
      ]);
  });

  it.each([
    ['no section', 'Hello {{company}}', 'template_section_slot'],
    ['a repeated section', '- {{section:a}}\n- {{section:a}}', 'template_section_slot'],
    ['a cover-note slot', '{{why_company}}\n- {{section:a}}', 'template_unknown_slot'],
    ['the bullets slot', '- {{bullets}}\n- {{section:a}}', 'template_unknown_slot'],
    ['a key on a plain slot', '{{company:x}}\n- {{section:a}}', 'template_unknown_slot'],
    ['a section with no key', '- {{section}}', 'template_malformed_slot'],
    ['a section key in capitals', '- {{section:Recent}}', 'template_malformed_slot'],
    ['a conditional', '{{#if company}}x{{/if}}\n- {{section:a}}', 'template_malformed_slot'],
    ['blank text', '  \n', 'template_empty'],
  ])('refuses %s', (_label, text, code) => {
    expect(refusal(parseCvTemplate(text)).code).toBe(code);
  });
});

describe('composing a CV', () => {
  it('puts job matches first in their own section, then fills from the owner’s order, and pins the text', () => {
    const d = cv(composeCv(input()));
    // Linux (must) answers first; Terraform and Prometheus (nice) follow; the baseline fact fills recent's room.
    expect(ids(d, 'recent')).toEqual(['f-linux', 'f-tf', 'f-base']);
    expect(ids(d, 'earlier')).toEqual(['f-prom', 'f-linux-2']);
    expect(d.text).toBe(
      [
        'Sam Example',
        'For Platform Engineer at Example Co',
        '',
        'Example Org, 2020 to now',
        '- Ran Linux servers for a staging stack',
        '- Wrote Terraform modules for a staging stack',
        '- Wrote runbooks for the on-call rota',
        '',
        'Earlier',
        '- Built Prometheus alerts for a checkout service',
        '- Maintained Linux hosts for a build farm',
        '',
      ].join('\n'),
    );
    expect(d.sections[0]!.bullets[0]!.answers).toEqual({
      skill: 'Linux',
      level: 'must',
      quote: 'Linux administration',
    });
    expect(d.sections[0]!.bullets[2]!.answers).toBeNull();
    expect(d.templateFamily).toBe('default');
  });

  it('is deterministic, whatever the bank order', () => {
    expect(cv(composeCv(input({ bank: [...CV_BANK].reverse() })))).toEqual(cv(composeCv(input())));
  });

  it('agrees with the strip: stretch is near, missing and unknown are gaps, never text', () => {
    const d = cv(composeCv(input()));
    const strip = stripFor(REQUIREMENTS, CV_BANK);
    expect(d.near.map((n) => n.skill)).toEqual(
      strip.filter((s) => s.coverage === 'stretch').map((s) => s.skill),
    );
    expect(d.gaps.map((g) => [g.skill, g.reason])).toEqual([
      ['Helm', 'missing'],
      ['Quantum toaster', 'unknown'],
    ]);
    expect(d.text).not.toContain('Kubernetes');
    expect(d.text).not.toContain('lab cluster');
  });

  it('cites only facts whose uses include cv: a cover-only fact is never on a CV', () => {
    // In the cover fixtures' bank only f-tf allows cv: Linux is a gap with reasons, and "earlier" has nothing to cite.
    expect(refusal(composeCv(input({ bank: BANK })))).toMatchObject({
      code: 'section_empty',
      slot: 'section:earlier',
    });
    const recent = { key: 'recent', factIds: ['f-linux', 'f-tf'], maxBullets: 3 };
    const one = cv(
      composeCv(
        input({
          bank: BANK,
          templates: { default: { id: 'cv-one', version: 1, text: '- {{section:recent}}' } },
          sections: [recent],
        }),
      ),
    );
    expect(ids(one, 'recent')).toEqual(['f-tf']);
    expect(one.gaps.find((g) => g.skill === 'Linux')).toMatchObject({ reason: 'no_citable_fact' });
  });

  it('never cites a draft, wip, retired or superseded fact, even when the owner put it in a section', () => {
    const sections = [
      {
        key: 'recent',
        factIds: ['f-linux-draft', 'f-linux-retired', 'f-linux-old', 'f-tf-wip', 'f-linux'],
        maxBullets: 5,
      },
      { key: 'earlier', factIds: ['f-prom'], maxBullets: 1 },
    ];
    const d = cv(composeCv(input({ sections })));
    expect(ids(d, 'recent')).toEqual(['f-linux']);
  });

  it('a covered requirement whose facts are in no section is unused as not_in_cv, never a bullet', () => {
    const sections = [
      { key: 'recent', factIds: ['f-base'], maxBullets: 2 },
      { key: 'earlier', factIds: ['f-tf'], maxBullets: 1 },
    ];
    const d = cv(composeCv(input({ sections })));
    expect(d.unused).toEqual(
      expect.arrayContaining([
        { skill: 'Linux', level: 'must', quote: 'Linux administration', reason: 'not_in_cv' },
        { skill: 'Prometheus', level: 'nice', quote: 'Prometheus or similar', reason: 'not_in_cv' },
      ]),
    );
    expect(d.text).not.toContain('Linux');
  });

  it('a full section sends the requirement to unused as over_limit', () => {
    const sections = [
      { key: 'recent', factIds: ['f-linux', 'f-tf', 'f-prom'], maxBullets: 1 },
      { key: 'earlier', factIds: ['f-base'], maxBullets: 1 },
    ];
    const d = cv(composeCv(input({ sections })));
    expect(ids(d, 'recent')).toEqual(['f-linux']);
    expect(d.unused.map((u) => [u.skill, u.reason])).toEqual([
      ['Terraform', 'over_limit'],
      ['Prometheus', 'over_limit'],
    ]);
  });

  it('a fact is cited at most once across the whole CV', () => {
    const reqs = [
      REQUIREMENTS[1]!,
      { ...REQUIREMENTS[1]!, quote: 'Linux, again' },
      { ...REQUIREMENTS[1]!, quote: 'Linux, a third time' },
    ];
    const d = cv(composeCv(input({ requirements: reqs })));
    const all = d.sections.flatMap((s) => s.bullets.map((b) => b.factId));
    expect(new Set(all).size).toBe(all.length);
    expect(d.unused.map((u) => u.reason)).toEqual(['fact_already_cited']);
  });

  it('uses the role family’s own template when there is one', () => {
    const platform = { id: 'cv-platform', version: 3, text: '{{company}}\n- {{section:recent}}' };
    const d = cv(composeCv(input({ templates: { default: TEMPLATE, platform }, sections: [SECTIONS[0]!] })));
    expect(d.templateId).toBe('cv-platform');
    expect(d.templateFamily).toBe('platform');
    expect(d.sections.map((s) => s.key)).toEqual(['recent']);
  });

  it.each([
    [
      'a section the template names but the owner has not set up',
      { sections: [SECTIONS[0]!] },
      'template_unknown_section',
    ],
    [
      'a fact in two sections',
      { sections: [SECTIONS[0]!, { key: 'earlier', factIds: ['f-linux'], maxBullets: 1 }] },
      'section_fact_repeated',
    ],
    [
      'a section key that is not a key',
      { sections: [...SECTIONS, { key: 'Bad Key', factIds: [], maxBullets: 1 }] },
      'section_invalid',
    ],
    ['a limit of 0', { sections: [SECTIONS[0]!, { ...SECTIONS[1]!, maxBullets: 0 }] }, 'section_invalid'],
    [
      'a fact not in the bank',
      { sections: [SECTIONS[0]!, { ...SECTIONS[1]!, factIds: ['f-nowhere'] }] },
      'section_unknown_fact',
    ],
    ['a blank banned phrase', { bannedPhrases: [' '] }, 'banned_phrase_invalid'],
    [
      'a title that cleans to nothing',
      { job: { company: 'Example Co', title: '<<>>' } },
      'posting_field_empty',
    ],
  ] as const)('refuses %s', (_label, over, code) => {
    expect(refusal(composeCv(input(over as Partial<CvComposeInput>))).code).toBe(code);
  });

  it('refuses a CV that carries a banned phrase, from a fact or from the template', () => {
    expect(refusal(composeCv(input({ bannedPhrases: ['STAGING  stack'] })))).toMatchObject({
      code: 'banned_phrase',
      phrase: 'STAGING  stack',
    });
    expect(refusal(composeCv(input({ bannedPhrases: ['earlier'] }))).code).toBe('banned_phrase');
  });

  it('cleans posting fields before they fill a slot', () => {
    const d = cv(composeCv(input({ job: { company: 'Example\nCo <b>', title: 'Platform **Engineer**' } })));
    expect(d.text).toContain('For Platform Engineer at Example Co b');
  });
});

describe('the CV checker', () => {
  const draft = () => cv(composeCv(input()));
  const record = (d: CvDraft) =>
    cvRecordFor(TEMPLATE, { company: 'Example Co', title: 'Platform Engineer' }, d.sections);

  it('traces a composed CV', () => {
    const d = draft();
    expect(checkCv(d.text, record(d)).ok).toBe(true);
  });

  it('refuses a changed word, an added line, or a bullet moved to another section', () => {
    const d = draft();
    expect(refusal(checkCv(d.text.replace('Ran Linux', 'Led Linux'), record(d))).code).toBe('untraceable');
    expect(refusal(checkCv(`${d.text}- Invented claim\n`, record(d))).code).toBe('untraceable');
    const moved = record(d);
    moved.sections[1]!.cited.push(moved.sections[0]!.cited.pop()!);
    expect(refusal(checkCv(d.text, moved)).code).toBe('untraceable');
  });

  it('refuses a record that cites a fact twice, or has sections the template does not', () => {
    const d = draft();
    const twice = record(d);
    twice.sections[1]!.cited.push(twice.sections[0]!.cited[0]!);
    expect(refusal(checkCv(d.text, twice)).code).toBe('fact_repeated');
    const extra = record(d);
    extra.sections.push({ key: 'more', cited: [] });
    expect(refusal(checkCv(d.text, extra)).code).toBe('untraceable');
  });
});
