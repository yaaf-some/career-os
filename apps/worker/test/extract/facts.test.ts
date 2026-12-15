import { describe, expect, it } from 'vitest';
import {
  clearanceRequired,
  degreeRequired,
  factSignalKind,
  factsFromSignals,
  payBaseMin,
  type StatedFact,
  verifyFacts,
  yearsStated,
} from '../../src/extract/facts';
import { indexText } from '../../src/extract/quotes';
import { verifyItems } from '../../src/extract/run';
import { parseProfileConfig, toPostingFacts } from '../../src/scoring/adapter';

const must = (quote: string): StatedFact => ({ quote, level: 'must' });
const nice = (quote: string): StatedFact => ({ quote, level: 'nice' });

describe('clearance: needed now, or obtainable later', () => {
  it('is required when the posting asks for one already held', () => {
    expect(clearanceRequired(must('active U.S. Top Secret security clearance'))).toBe(true);
    expect(clearanceRequired(must('Must hold a current TS/SCI with polygraph'))).toBe(true);
  });
  it('is not required when it can be obtained, or is only preferred', () => {
    expect(clearanceRequired(must('Ability to obtain a Secret clearance'))).toBe(false);
    expect(clearanceRequired(must('must be able to obtain and maintain a security clearance'))).toBe(false);
    expect(clearanceRequired(must('eligible for a Public Trust clearance'))).toBe(false);
    expect(clearanceRequired(nice('An active Secret clearance'))).toBe(false);
    expect(clearanceRequired(must('Secret clearance preferred'))).toBe(false);
  });
  it('is unknown when unstated or the quote names no clearance', () => {
    expect(clearanceRequired(null)).toBeNull();
    expect(clearanceRequired(must('applicant must be a U.S. Person as defined by ITAR'))).toBeNull();
  });
});

describe('degree: strict, or with a way round it', () => {
  it('is strict when nothing offers a way round it', () => {
    expect(degreeRequired(must('Bachelor’s degree in Computer Science or a STEM discipline'))).toBe(true);
    expect(degreeRequired(must('BS in Computer Science required'))).toBe(true);
  });
  it('is not strict with equivalent experience, or when preferred', () => {
    expect(
      degreeRequired(
        must("Bachelor's degree in an engineering or technical field, or 4 years of equivalent experience"),
      ),
    ).toBe(false);
    expect(degreeRequired(must('BA/BS or equivalent practical experience'))).toBe(false);
    expect(degreeRequired(must('Degree in CS, or 6+ years of industry work'))).toBe(false);
    expect(degreeRequired(nice("A Master's degree in Computer Science or a related field"))).toBe(false);
    expect(degreeRequired(must("Master's degree preferred"))).toBe(false);
  });
  it('is unknown when unstated or the quote names no degree', () => {
    expect(degreeRequired(null)).toBeNull();
    expect(degreeRequired(must('Strong Python skills'))).toBeNull();
  });
});

describe('years', () => {
  it('reads digits, ranges and number words, keeping the lower end', () => {
    expect(yearsStated(must('3-8+ years of hands-on infrastructure'))).toEqual({ min: 3, hard: true });
    expect(yearsStated(must('5+ years of experience with AWS'))).toEqual({ min: 5, hard: true });
    expect(yearsStated(must('1+ year of experience with GitLab CI'))).toEqual({ min: 1, hard: true });
    expect(yearsStated(must('at least five years building developer tooling'))).toEqual({
      min: 5,
      hard: true,
    });
    expect(yearsStated(must('Two or more years of professional software engineering experience'))).toEqual({
      min: 2,
      hard: true,
    });
  });
  it('is soft when preferred, and unknown with no number', () => {
    expect(yearsStated(nice('3+ years with Kafka'))).toEqual({ min: 3, hard: false });
    expect(yearsStated(must('7+ years preferred'))).toEqual({ min: 7, hard: false });
    expect(yearsStated(must('Extensive experience with Ansible'))).toBeNull();
    expect(yearsStated(null)).toBeNull();
  });
});

describe('pay: the yearly base in US dollars, or unknown', () => {
  it('reads the lower end of a dollar range', () => {
    expect(payBaseMin(must('$147,000 - $196,000 USD'))).toBe(147000);
    expect(payBaseMin(must('The base salary for this role is $165K – $190K.'))).toBe(165000);
    expect(payBaseMin(must('USD 120,000 to 140,000 per year'))).toBe(120000);
    expect(payBaseMin(must('base $150,000 plus commission, $250,000 OTE'))).toBe(150000);
  });
  it('is unknown for hourly or monthly rates, other currencies, OTE alone or no amount', () => {
    expect(payBaseMin(must('$70 to $85 per hour'))).toBeNull();
    expect(payBaseMin(must('$6,500/month'))).toBeNull();
    expect(payBaseMin(must('€85,000 – €100,000'))).toBeNull();
    expect(payBaseMin(must('CA$110,000 - CA$130,000'))).toBeNull();
    expect(payBaseMin(must('£90,000 - £110,000'))).toBeNull();
    expect(payBaseMin(must('$240,000 OTE'))).toBeNull();
    expect(payBaseMin(must('Competitive salary and equity'))).toBeNull();
    expect(payBaseMin(null)).toBeNull();
  });
});

describe('checked against the posting, stored as signals, read back for scoring', () => {
  const posting = `Requirements
- An active Secret clearance
- 5+ years running Kubernetes
- BS in Computer Science or equivalent experience
Pay: $150,000 - $180,000`;

  it('keeps a fact only when its quote is verbatim, and counts the rest as unsupported', () => {
    const { kept, unsupported } = verifyFacts(indexText(posting), {
      clearance: must('An active Secret clearance'),
      degree: must('BS in Computer Science or equivalent experience'),
      years: must('10+ years running Kubernetes'),
      pay: must('$150,000 - $180,000'),
    });
    expect(kept.map((k) => [k.name, k.quote])).toEqual([
      ['clearance', 'An active Secret clearance'],
      ['degree', 'BS in Computer Science or equivalent experience'],
      ['pay', '$150,000 - $180,000'],
    ]);
    expect(unsupported).toBe(1);
    expect(posting.slice(kept[0]?.charOffset).startsWith('An active Secret clearance')).toBe(true);
  });

  it('verifyItems counts unsupported facts with unsupported requirements', () => {
    const out = verifyItems(posting, [{ level: 'must', skill: 'Go', years: null, quote: 'Go at scale' }], {
      clearance: null,
      degree: null,
      years: must('5+ years running Kubernetes'),
      pay: must('$1 per hour'),
    });
    expect(out.kept).toEqual([]);
    expect(out.facts.map((f) => f.name)).toEqual(['years']);
    expect(out.unsupported).toBe(2);
  });

  it('round-trips through signal kinds, first of each name wins', () => {
    const signals = [
      { kind: 'workplace', phrase: 'remote' },
      { kind: factSignalKind('clearance', 'nice'), phrase: 'An active Secret clearance' },
      { kind: factSignalKind('years', 'must'), phrase: '5+ years running Kubernetes' },
      { kind: factSignalKind('years', 'must'), phrase: '2+ years of Go' },
      { kind: 'stated_unknown', phrase: 'ignored' },
    ];
    expect(factsFromSignals(signals)).toEqual({
      clearance: { level: 'nice', quote: 'An active Secret clearance' },
      degree: null,
      years: { level: 'must', quote: '5+ years running Kubernetes' },
      pay: null,
    });
  });

  it('toPostingFacts passes them on, and keeps them out of the code-found signals', () => {
    const config = parseProfileConfig(
      JSON.stringify({
        version: 'facts-test',
        weights: { stack: 35, level: 25, culture: 25, logistics: 15 },
        maxRequiredYears: 3,
        ownerYears: 2,
        baseFloor: 0,
        seniorTitleTerms: [],
        dropOnRequiredDegree: false,
        dropOnClearance: false,
        cultureUp: [],
        cultureDown: [],
        excludedTitleTerms: [],
      }),
    );
    if (!config) throw new Error('config did not parse');
    const job = {
      title: 'Platform Engineer',
      roleFamily: 'platform',
      workplaceType: null,
      salaryMin: null,
      salaryCurrency: null,
    };
    const signals = [
      { kind: 'years_experience', phrase: '10 years experience' },
      { kind: factSignalKind('clearance', 'must'), phrase: 'An active Secret clearance' },
      { kind: factSignalKind('degree', 'must'), phrase: 'BS in Computer Science or equivalent experience' },
      { kind: factSignalKind('years', 'must'), phrase: '5+ years running Kubernetes' },
      { kind: factSignalKind('pay', 'must'), phrase: '$150,000 - $180,000' },
    ];
    const facts = toPostingFacts(job as Parameters<typeof toPostingFacts>[0], signals, [], config);
    expect(facts.clearanceRequired).toBe(true);
    expect(facts.degreeRequired).toBe(false);
    expect(facts.years).toEqual({ min: 5, hard: true });
    expect(facts.comp.baseMin).toBe(150000);
    expect(facts.signals).toEqual([{ kind: 'years_experience', phrase: '10 years experience' }]);

    // Pay a board listed comes first; with no stated facts, years fall back to the signals, soft.
    const listed = toPostingFacts(
      { ...job, salaryMin: 140000, salaryCurrency: 'USD' } as Parameters<typeof toPostingFacts>[0],
      [{ kind: 'years_experience', phrase: '10 years experience' }],
      [],
      config,
    );
    expect(listed.comp.baseMin).toBe(140000);
    expect(listed.years).toEqual({ min: 10, hard: false });
    expect(listed.clearanceRequired).toBeNull();
    expect(listed.degreeRequired).toBeNull();
  });
});
