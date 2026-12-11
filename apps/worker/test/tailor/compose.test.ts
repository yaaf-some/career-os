import { describe, expect, it } from 'vitest';
import { stripFor, stripWithSupport } from '../../src/scoring/adapter';
import { coverageOf } from '../../src/scoring/parts';
import { citableReason, cleanPostingField, compose, type Draft, type Result } from '../../src/tailor';
import { BANK, DEFAULT_TEMPLATE, input, PLATFORM_TEMPLATE, REQUIREMENTS } from './fixtures';

/** The draft, or a test failure that names the refusal. */
function draft(r: Result<Draft>): Draft {
  if (!r.ok) throw new Error(`refused: ${r.error.code}: ${r.error.message}`);
  return r.value;
}
function refusal(r: Result<Draft>) {
  if (r.ok) throw new Error('expected a refusal, got a draft');
  return r.error;
}
const cited = (d: Draft) => d.bullets.map((b) => b.factId);

/** Built from code points, so no invisible character sits in the source. */
const cc = (n: number) => String.fromCharCode(n);

describe('expected draft on the synthetic bank', () => {
  it('cites the best fact per requirement, in must-then-nice order, and pins the text', () => {
    const d = draft(compose(input()));
    expect(cited(d)).toEqual(['f-linux', 'f-tf', 'f-prom']);
    expect(d.text).toBe(
      [
        'Dear Example Co team,',
        'Example Co builds tooling I want to work on.',
        '- Ran Linux servers for a staging stack',
        '- Wrote Terraform modules for a staging stack',
        '- Built Prometheus alerts for a checkout service',
        'Happy to talk.',
        'Applying for Platform Engineer.',
      ].join('\n'),
    );
    expect(d.templateId).toBe('cover-default');
    expect(d.templateVersion).toBe(1);
    expect(d.templateFamily).toBe('default');
  });

  it('records each bullet with its fact id, version id, statement and the requirement it answers', () => {
    const d = draft(compose(input()));
    expect(d.bullets[0]).toEqual({
      factId: 'f-linux',
      versionId: 'v-linux-1',
      statement: 'Ran Linux servers for a staging stack',
      answers: { skill: 'Linux', level: 'must', quote: 'Linux administration' },
    });
  });

  it('is deterministic: the same input gives the same draft, and bank order does not change it', () => {
    const a = draft(compose(input()));
    const b = draft(compose(input()));
    const c = draft(compose(input({ bank: [...BANK].reverse() })));
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });
});

describe('invariant 1: only template text, one fact statement, or a slot value', () => {
  it('every bullet is exactly one cited statement, one "- " line in the bullets slot', () => {
    const d = draft(compose(input()));
    for (const b of d.bullets) expect(d.text.split('\n')).toContain(`- ${b.statement}`);
    const bulletLines = d.text.split('\n').filter((line) => line.startsWith('- '));
    expect(bulletLines).toHaveLength(d.bullets.length);
    expect(bulletLines.map((line) => line.slice(2))).toEqual(d.bullets.map((b) => b.statement));
  });

  it('starts every bullet after the first on its own "- " line (the separator, not a plain newline)', () => {
    const d = draft(compose(input()));
    expect(d.text.split('\n\n')).toHaveLength(1);
    expect(d.text).toContain('- Ran Linux servers for a staging stack\n- Wrote Terraform modules');
    expect(d.text).toContain('- Wrote Terraform modules for a staging stack\n- Built Prometheus');
  });
});

describe('invariant 2: only citable facts are cited', () => {
  it.each([
    ['draft status', 'f-linux-draft', 'not_verified'],
    ['retired', 'f-linux-retired', 'retired'],
    ['not current', 'f-linux-old', 'not_current'],
    ['wrong use (scoring only)', 'f-prom-wrong-use', 'use_not_allowed'],
    ['wip status', 'f-tf-wip', 'not_verified'],
  ])('never cites a %s fact (%s)', (_label, id, reason) => {
    const fact = BANK.find((f) => f.id === id)!;
    expect(citableReason(fact, ['cover'])).toBe(reason);
    const d = draft(compose(input()));
    expect(cited(d)).not.toContain(id);
    expect(d.text).not.toContain(fact.statement);
  });

  it('a requirement backed only by refused facts is a gap with the reasons, when the template has room for no bullets', () => {
    const bank = BANK.filter((f) => f.id !== 'f-linux' && f.id !== 'f-linux-2');
    const d = draft(
      compose(
        input({
          bank,
          requirements: [REQUIREMENTS[1]!, REQUIREMENTS[3]!],
          baselineFactIds: ['f-base'],
        }),
      ),
    );
    expect(d.gaps).toHaveLength(1);
    expect(d.gaps[0]!.reason).toBe('no_citable_fact');
    expect(d.gaps[0]!.reasons).toEqual(
      expect.arrayContaining(['f-linux-draft: not_verified', 'f-linux-retired: retired']),
    );
    expect(cited(d)).toEqual(['f-prom', 'f-base']);
  });

  it('uses the citable-uses set: a fact is citable when any of its uses is in the set', () => {
    const terraform = [{ level: 'nice' as const, skill: 'Terraform', years: null, quote: 'Terraform' }];
    expect(refusal(compose(input({ citableUses: ['cv'], requirements: [REQUIREMENTS[1]!] }))).code).toBe(
      'slot_empty',
    );
    expect(cited(draft(compose(input({ citableUses: ['cv'], requirements: terraform }))))).toEqual(['f-tf']);
    expect(cited(draft(compose(input({ citableUses: ['cover', 'cv'], requirements: terraform }))))).toEqual([
      'f-tf',
    ]);
  });

  it('refuses an empty citable-uses set', () => {
    expect(refusal(compose(input({ citableUses: [] }))).code).toBe('option_invalid');
  });
});

describe('invariant 3: only covered requirements get bullets', () => {
  it('a stretch becomes a near item, never a bullet or a sentence', () => {
    const d = draft(compose(input()));
    expect(d.near).toEqual([{ skill: 'Kubernetes', level: 'must', quote: 'Kubernetes in production' }]);
    expect(d.text.toLowerCase()).not.toContain('kubernetes');
    expect(d.text).not.toContain('lab cluster');
  });

  it('missing and unknown requirements go to gaps with a reason, and never to a sentence', () => {
    const d = draft(compose(input()));
    expect(d.gaps.map((g) => [g.skill, g.reason])).toEqual([
      ['Helm', 'missing'],
      ['Quantum toaster', 'unknown'],
    ]);
    expect(d.text).not.toContain('Helm');
    expect(d.text).not.toContain('Quantum');
  });

  it('agrees with the strip: every requirement lands where stripFor said it would', () => {
    const strip = stripFor(REQUIREMENTS, BANK);
    const d = draft(compose(input()));
    for (const item of strip) {
      if (item.coverage === 'stretch') expect(d.near.some((n) => n.skill === item.skill)).toBe(true);
      if (item.coverage === 'missing' || item.coverage === 'unknown') {
        expect(d.gaps.some((g) => g.skill === item.skill && g.reason === item.coverage)).toBe(true);
      }
      if (item.coverage === 'covered') {
        const placed =
          d.bullets.some((b) => b.answers?.skill === item.skill) ||
          d.unused.some((u) => u.skill === item.skill) ||
          d.gaps.some((g) => g.skill === item.skill);
        expect(placed).toBe(true);
      }
    }
  });
});

describe('invariant 4: fact selection reuses the scoring matcher', () => {
  it('coverageOf returns the facts that reach the coverage, strongest first', () => {
    const linux = coverageOf('linux', BANK);
    expect(linux.coverage).toBe('covered');
    // Strongest first (production 100, then project 80), bank order within a strength.
    expect(linux.facts.map((f) => f.id)).toEqual([
      'f-linux',
      'f-linux-draft',
      'f-linux-retired',
      'f-linux-old',
      'f-linux-2',
    ]);
    const k8s = coverageOf('kubernetes', BANK);
    expect(k8s.coverage).toBe('stretch');
    expect(k8s.facts.map((f) => f.id)).toEqual(['f-k8s-lab']);
  });

  it('the strip is the support-free projection of the same walk', () => {
    const withSupport = stripWithSupport(REQUIREMENTS, BANK).map(({ support: _s, ...rest }) => rest);
    expect(withSupport).toEqual(stripFor(REQUIREMENTS, BANK));
  });
});

describe('invariant 5: selection order, limit, one fact per bullet', () => {
  it('musts before nice, then posting order', () => {
    const d = draft(compose(input()));
    expect(d.bullets.map((b) => b.answers!.level)).toEqual(['must', 'nice', 'nice']);
  });

  it('caps at maxBullets, default 4, and records what was left out', () => {
    const two = draft(compose(input({ maxBullets: 2 })));
    expect(cited(two)).toEqual(['f-linux', 'f-tf']);
    expect(two.unused).toEqual([
      { skill: 'Prometheus', level: 'nice', quote: 'Prometheus or similar', reason: 'over_limit' },
    ]);
  });

  it('rejects a maxBullets outside 1 to 12, or not an integer', () => {
    expect(refusal(compose(input({ maxBullets: 0 }))).code).toBe('option_invalid');
    expect(refusal(compose(input({ maxBullets: 13 }))).code).toBe('option_invalid');
    expect(refusal(compose(input({ maxBullets: 1.5 }))).code).toBe('option_invalid');
  });

  it('two requirements matched by the same only fact cite it once; the second is unused', () => {
    const bank = BANK.filter((f) => f.id !== 'f-linux-2');
    const reqs = [
      { level: 'must' as const, skill: 'Linux', years: null, quote: 'Linux' },
      { level: 'must' as const, skill: 'Ubuntu', years: null, quote: 'Ubuntu' },
    ];
    const d = draft(compose(input({ bank, requirements: reqs })));
    expect(cited(d)).toEqual(['f-linux']);
    expect(d.unused).toEqual([
      { skill: 'Ubuntu', level: 'must', quote: 'Ubuntu', reason: 'fact_already_cited' },
    ]);
  });

  it('uses the next-best citable fact for a second requirement instead of dropping it', () => {
    const reqs = [
      { level: 'must' as const, skill: 'Linux', years: null, quote: 'Linux' },
      { level: 'must' as const, skill: 'Ubuntu', years: null, quote: 'Ubuntu' },
    ];
    const d = draft(compose(input({ requirements: reqs })));
    expect(d.bullets.map((b) => [b.factId, b.answers?.skill])).toEqual([
      ['f-linux', 'Linux'],
      ['f-linux-2', 'Ubuntu'],
    ]);
  });
});

describe('best fact: strength, then tag overlap, then id', () => {
  const prod = (id: string, tags: string[]) => ({
    ...BANK[0]!,
    id,
    versionId: `v-${id}`,
    tags,
    kind: 'production' as const,
    statement: `Statement of ${id}`,
  });
  const terraform = [{ level: 'must' as const, skill: 'Terraform', years: null, quote: 'Terraform' }];

  it('picks the fact sharing more of the requirement tags, before the id', () => {
    // Terraform carries the tags iac and terraform; f-z shares both, f-a only one.
    const bank = [prod('f-a', ['terraform']), prod('f-z', ['iac', 'terraform'])];
    expect(
      cited(
        draft(compose(input({ bank, requirements: terraform, owner: { whyCompany: 'W.', closing: 'C.' } }))),
      ),
    ).toEqual(['f-z']);
  });

  it('breaks a full tie by fact id, so the same bank always gives the same citation', () => {
    const bank = [prod('f-b', ['iac', 'terraform']), prod('f-a', ['iac', 'terraform'])];
    expect(
      cited(
        draft(compose(input({ bank, requirements: terraform, owner: { whyCompany: 'W.', closing: 'C.' } }))),
      ),
    ).toEqual(['f-a']);
  });
});

describe('baseline: fills what the job did not, never pushes out a match', () => {
  it('appends baseline bullets after the job matches, with answers null', () => {
    const d = draft(compose(input({ baselineFactIds: ['f-base'] })));
    expect(d.bullets.at(-1)).toEqual({
      factId: 'f-base',
      versionId: 'v-base-1',
      statement: 'Wrote runbooks for the on-call rota',
      answers: null,
    });
    expect(d.bullets.slice(0, 3).every((b) => b.answers !== null)).toBe(true);
  });

  it('never pushes out a job match: with the limit full, the baseline is not used', () => {
    const d = draft(compose(input({ maxBullets: 3, baselineFactIds: ['f-base'] })));
    expect(cited(d)).toEqual(['f-linux', 'f-tf', 'f-prom']);
    expect(d.bullets.every((b) => b.answers !== null)).toBe(true);
  });

  it('skips a baseline fact already cited by a job match, and one that is not citable', () => {
    const d = draft(compose(input({ baselineFactIds: ['f-linux', 'f-prom-wrong-use', 'f-base'] })));
    expect(cited(d)).toEqual(['f-linux', 'f-tf', 'f-prom', 'f-base']);
  });

  it('refuses a baseline id that is not in the bank', () => {
    const e = refusal(compose(input({ baselineFactIds: ['f-nope'] })));
    expect(e.code).toBe('baseline_unknown_fact');
    expect(e.factId).toBe('f-nope');
  });
});

describe('invariant 6: templates are strict', () => {
  it('uses the role family template when present, and records the family used', () => {
    const d = draft(
      compose(
        input({ templates: { default: DEFAULT_TEMPLATE, platform: PLATFORM_TEMPLATE }, family: 'platform' }),
      ),
    );
    expect(d.templateId).toBe('cover-platform');
    expect(d.templateVersion).toBe(2);
    expect(d.templateFamily).toBe('platform');
    expect(d.text.startsWith('Application for Platform Engineer at Example Co.')).toBe(true);
  });

  it('falls back to the default template when the family has none', () => {
    const d = draft(
      compose(
        input({
          templates: { default: DEFAULT_TEMPLATE, platform: PLATFORM_TEMPLATE },
          family: 'customer_facing',
        }),
      ),
    );
    expect(d.templateId).toBe('cover-default');
    expect(d.templateFamily).toBe('default');
  });

  it('refuses a template with an unknown slot, even one the document does not use', () => {
    const bad = { id: 'x', version: 1, text: 'Hi {{owner_name_placeholder}} {{bullets}}' };
    const e = refusal(compose(input({ templates: { default: bad } })));
    expect(e.code).toBe('template_unknown_slot');
    expect(e.slot).toBe('owner_name_placeholder');
  });

  it('refuses a malformed slot: spaces, conditionals, filters, triple braces', () => {
    for (const text of [
      '{{ company }} {{bullets}}',
      '{{#if company}}{{bullets}}',
      '{{company|upper}} {{bullets}}',
      '{{{company}}} {{bullets}}',
      'x {{ {{bullets}}',
    ]) {
      const e = refusal(compose(input({ templates: { default: { id: 'x', version: 1, text } } })));
      expect(e.code).toBe('template_malformed_slot');
    }
  });

  it('refuses a template whose bullets slot is missing or repeated', () => {
    expect(
      refusal(compose(input({ templates: { default: { id: 'x', version: 1, text: 'Hi {{company}}' } } })))
        .code,
    ).toBe('template_bullets_slot');
    expect(
      refusal(
        compose(input({ templates: { default: { id: 'x', version: 1, text: '{{bullets}} {{bullets}}' } } })),
      ).code,
    ).toBe('template_bullets_slot');
  });

  it('refuses an empty template', () => {
    expect(
      refusal(compose(input({ templates: { default: { id: 'x', version: 1, text: '  ' } } }))).code,
    ).toBe('template_empty');
  });

  it('checks every template, not only the one used', () => {
    const bad = { id: 'x', version: 1, text: '{{bullets}} {{nope}}' };
    expect(
      refusal(
        compose(
          input({ templates: { default: DEFAULT_TEMPLATE, platform: bad }, family: 'customer_facing' }),
        ),
      ).code,
    ).toBe('template_unknown_slot');
  });

  it('refuses a slot that has no value (closing with no owner input)', () => {
    const e = refusal(compose(input({ owner: { whyCompany: 'Why.' } })));
    expect(e.code).toBe('slot_unfilled');
    expect(e.slot).toBe('closing');
  });

  it('a fact statement containing {{company}} is emitted literally, not expanded', () => {
    const d = draft(
      compose(input({ requirements: [{ level: 'must', skill: 'Docker', years: null, quote: 'Docker' }] })),
    );
    expect(d.bullets[0]!.statement).toBe(
      'Ran {{company}} containers for {{why_company}} and **bold** claims',
    );
    expect(d.text).toContain('Ran {{company}} containers for {{why_company}} and **bold** claims');
    expect(d.text).not.toContain('Ran Example Co containers');
  });
});

describe('invariant 7: owner-typed inputs are never blank', () => {
  it.each([
    ['empty why_company', { whyCompany: '' }, 'why_company'],
    ['whitespace why_company', { whyCompany: '   ' }, 'why_company'],
    ['empty closing', { whyCompany: 'Why.', closing: '\n\t' }, 'closing'],
  ])('refuses %s', (_label, owner, slot) => {
    const e = refusal(compose(input({ owner })));
    expect(e.code).toBe('owner_input_empty');
    expect(e.slot).toBe(slot);
  });

  it('an owner input the template does not use may be omitted', () => {
    const text = 'Hi {{company}}.\n- {{bullets}}';
    const d = draft(compose(input({ templates: { default: { id: 'x', version: 1, text } }, owner: {} })));
    expect(d.text).toBe(
      'Hi Example Co.\n- Ran Linux servers for a staging stack\n- Wrote Terraform modules for a staging stack\n- Built Prometheus alerts for a checkout service',
    );
  });
});

describe('invariant 8: untrusted posting fields are cleaned and capped', () => {
  it('strips markup, line breaks and control characters, and collapses whitespace', () => {
    expect(cleanPostingField('  Example\n\nCo <b>*Ltd*</b>\t|  ', 80)).toBe('Example Co bLtd/b');
    expect(cleanPostingField('Ex\u0000ample\u0007 Co', 80)).toBe('Ex ample Co');
  });

  it('removes zero-width and bidi characters', () => {
    const raw = 'Example' + cc(0x202e) + 'Co' + cc(0x200b);
    expect(cleanPostingField(raw, 80)).toBe('ExampleCo');
  });

  it('caps the company at 80 and the title at 120 code points', () => {
    expect(Array.from(cleanPostingField('a'.repeat(200), 80)!)).toHaveLength(80);
    const d = draft(compose(input({ job: { company: 'C'.repeat(200), title: 'T'.repeat(200) } })));
    expect(d.text).toContain('C'.repeat(80) + ' team');
    expect(d.text).toContain('T'.repeat(120) + '.');
  });

  it('a markup-only company is refused as empty after cleaning', () => {
    const e = refusal(compose(input({ job: { company: '<>*_`', title: 'Platform Engineer' } })));
    expect(e.code).toBe('posting_field_empty');
    expect(e.slot).toBe('company');
  });

  it('a company containing {{why_company}} and markdown is neutralised', () => {
    const d = draft(
      compose(input({ job: { company: 'Example {{why_company}} *Co*', title: 'Platform Engineer' } })),
    );
    expect(d.text).not.toContain('{{');
    expect(d.text).not.toContain('*');
    expect(d.text).toContain('Dear Example whycompany Co team,');
    expect(d.text).toContain('Example Co builds tooling I want to work on.');
  });

  it('a title with brackets and a link is reduced to plain words', () => {
    const d = draft(
      compose(
        input({ job: { company: 'Example Co', title: '[Senior](https://example.com) #1 | Engineer' } }),
      ),
    );
    expect(d.text).toContain('Applying for Senior(https://example.com) 1 Engineer.');
    expect(d.text).not.toMatch(/[[\]<>*_`#|]/);
  });
});

describe('invariant 9: banned phrases refuse the draft', () => {
  it('refuses a banned phrase in the template, case-insensitively, naming it', () => {
    const e = refusal(compose(input({ bannedPhrases: ['Happy to TALK'] })));
    expect(e.code).toBe('banned_phrase');
    expect(e.phrase).toBe('Happy to TALK');
  });

  it('refuses a banned phrase in an owner input', () => {
    expect(refusal(compose(input({ bannedPhrases: ['tooling'] }))).code).toBe('banned_phrase');
  });

  it('refuses a banned phrase inside a fact statement', () => {
    const bank = BANK.map((f) =>
      f.id === 'f-base' ? { ...f, statement: 'Drove synergy across the on-call rota' } : f,
    );
    const e = refusal(compose(input({ bank, baselineFactIds: ['f-base'], bannedPhrases: ['synergy'] })));
    expect(e.code).toBe('banned_phrase');
    expect(e.phrase).toBe('synergy');
  });

  it('refuses a banned phrase in the company', () => {
    expect(
      refusal(
        compose(
          input({ job: { company: 'Acme Synergy', title: 'Platform Engineer' }, bannedPhrases: ['synergy'] }),
        ),
      ).code,
    ).toBe('banned_phrase');
  });

  it('matches across whitespace runs and newlines', () => {
    const e = refusal(
      compose(
        input({
          owner: { whyCompany: 'Fast\n  lane tooling.', closing: 'Ok.' },
          bannedPhrases: ['fast lane'],
        }),
      ),
    );
    expect(e.code).toBe('banned_phrase');
  });

  it('refuses a blank banned phrase rather than matching everything', () => {
    expect(refusal(compose(input({ bannedPhrases: ['  '] }))).code).toBe('banned_phrase_invalid');
  });
});

describe('invariant 11: the draft records what it was built from', () => {
  it('records the template, the citations with their requirements, near items, gaps and the text', () => {
    const d = draft(compose(input()));
    expect(Object.keys(d).sort()).toEqual([
      'bullets',
      'gaps',
      'near',
      'templateFamily',
      'templateId',
      'templateVersion',
      'text',
      'unused',
    ]);
    expect(d.bullets.map((b) => b.versionId)).toEqual(['v-linux-1', 'v-tf-1', 'v-prom-1']);
    expect(d.near).toHaveLength(1);
    expect(d.gaps).toHaveLength(2);
    expect(d.text.length).toBeGreaterThan(0);
  });

  it('a refused compose returns no draft', () => {
    expect(compose(input({ bannedPhrases: ['tooling'] })).ok).toBe(false);
  });
});
