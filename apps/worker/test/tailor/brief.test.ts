/** The job page's brief (S4-01). Every fact and posting line here is made up. */
import { describe, expect, it } from 'vitest';
import type { RequirementInput } from '../../src/scoring/adapter';
import { briefFor, matchOf } from '../../src/tailor/brief';
import { compose } from '../../src/tailor/compose';
import type { TailorFact } from '../../src/tailor/types';

const USES = ['cover', 'cv'];

const fact = (id: string, tags: string[], over: Partial<TailorFact> = {}): TailorFact => ({
  id,
  versionId: `${id}-v1`,
  statement: `Statement of ${id}`,
  tags,
  kind: 'production',
  status: 'verified',
  allowedUses: ['scoring', 'cover'],
  current: true,
  retired: false,
  ...over,
});

const need = (skill: string, quote: string, level: 'must' | 'nice' = 'must'): RequirementInput => ({
  level,
  skill,
  years: null,
  quote,
});

const POSTING = 'We use Terraform daily.\nYou will run Linux servers. Kubernetes is a plus.';
const REQS = [
  need('Kubernetes', 'Kubernetes is a plus', 'nice'),
  need('Terraform', 'use Terraform daily'),
  need('Linux', 'run Linux servers'),
];

describe('briefFor', () => {
  it('pairs a must requirement with your fact, and names what nothing backs', () => {
    const brief = briefFor(POSTING, REQS, [fact('linux', ['linux'])], USES);
    expect(brief.point).toEqual({
      skill: 'Linux',
      level: 'must',
      quote: 'run Linux servers',
      years: null,
      fact: 'Statement of linux',
      factId: 'linux',
    });
    expect(brief.gap).toMatchObject({ skill: 'Terraform', reason: 'missing', fact: null });
  });

  it('calls lab work a stretch and quotes it', () => {
    const bank = [fact('linux', ['linux']), fact('tf', ['terraform', 'iac'], { kind: 'lab' })];
    const onlyMusts = REQS.slice(1);
    expect(briefFor(POSTING, onlyMusts, bank, USES).gap).toMatchObject({
      skill: 'Terraform',
      reason: 'stretch',
      fact: 'Statement of tf',
    });
  });

  it('never quotes a fact a letter may not', () => {
    for (const over of [{ allowedUses: ['scoring'] }, { retired: true }, { current: false }]) {
      expect(briefFor(POSTING, REQS, [fact('linux', ['linux'], over)], USES).point).toBeNull();
    }
  });

  it('drops a requirement whose quote is no longer in the posting', () => {
    const bank = [fact('linux', ['linux'])];
    expect(briefFor('A rewritten posting.', REQS, bank, USES)).toMatchObject({ checked: 0, point: null });
    expect(briefFor(null, REQS, bank, USES)).toMatchObject({ checked: 0, gap: null });
  });

  it('never turns a relative into a fit: it is named as close, not as the thing asked', () => {
    const cases = [
      ['Azure', 'Deep Azure experience', ['aws', 'cloud'], 'Ran production workloads on AWS'],
      ['Terraform', 'write Terraform', ['iac', 'aws'], 'Maintained CloudFormation stacks'],
      ['Python', 'strong Python', ['bash', 'scripting'], 'Wrote bash deploy scripts'],
      ['CI/CD', 'CircleCI pipelines', ['ci-cd'], 'Built Jenkins pipelines'],
    ] as const;
    for (const [skill, quote, tags, statement] of cases) {
      const brief = briefFor(quote, [need(skill, quote)], [fact('a', [...tags], { statement })], USES);
      expect(brief.point, skill).toBeNull();
      expect(brief.gap, skill).toMatchObject({ skill, reason: 'close' });
    }
  });

  it('leads with a requirement that states no years, and keeps the years it does show', () => {
    const years = { ...need('Kubernetes', 'ten years of Kubernetes'), years: 10 };
    const posting = 'ten years of Kubernetes, and Linux';
    const bank = [fact('k', ['kubernetes']), fact('l', ['linux'])];
    expect(briefFor(posting, [years, need('Linux', 'and Linux')], bank, USES).point?.skill).toBe('Linux');
    expect(briefFor(posting, [years], bank, USES).point?.years).toBe(10);
  });

  it('words one requirement the same everywhere: close, not covered', () => {
    const aws = fact('a', ['aws', 'cloud'], { statement: 'Ran workloads on AWS' });
    expect(matchOf(need('Azure', 'Azure'), [aws]).match).toBe('close');
  });

  it('opens the letter with the fact the page leads with', () => {
    const years = { ...need('Kubernetes', 'ten years of Kubernetes'), years: 10 };
    const reqs = [years, need('Linux', 'and Linux')];
    const bank = [fact('k', ['kubernetes']), fact('l', ['linux'])];
    const { point } = briefFor('ten years of Kubernetes, and Linux', reqs, bank, USES);
    const draft = compose({
      templates: { default: { id: 't', version: 1, text: '- {{bullets}}' } },
      family: 'platform',
      citableUses: USES,
      job: { company: 'Example Co', title: 'Engineer' },
      requirements: reqs,
      bank,
      owner: {},
      lead: { quote: point!.quote, factId: point!.factId },
      bannedPhrases: [],
    });
    expect(draft.ok && draft.value.bullets.map((b) => b.factId)).toEqual(['l', 'k']);
  });

  it('names the other shortfalls, and says when a fit is only not cleared for letters', () => {
    const bank = [fact('linux', ['linux'], { allowedUses: ['scoring'] })];
    const brief = briefFor(POSTING, REQS, bank, USES);
    expect(brief.unquotable).toBe(true);
    expect(brief.gap?.skill).toBe('Terraform');
    expect(brief.also).toEqual([{ skill: 'Kubernetes', reason: 'missing' }]);
  });

  it('names what is close when nothing fits, quoting only what a letter may', () => {
    const aws = fact('a', ['aws', 'cloud'], { statement: 'Ran workloads on AWS' });
    const brief = briefFor('Azure', [need('Azure', 'Azure')], [aws], USES);
    expect(brief.near).toEqual({ skill: 'Azure', fact: 'Ran workloads on AWS' });
    const private_ = { ...aws, allowedUses: ['scoring'] };
    expect(briefFor('Azure', [need('Azure', 'Azure')], [private_], USES).near?.fact).toBeNull();
  });

  it('lists a required skill it cannot weigh instead of judging it', () => {
    const brief = briefFor('US citizenship', [need('US citizenship', 'US citizenship')], [], USES);
    expect(brief).toMatchObject({ checked: 0, unchecked: ['US citizenship'], point: null, gap: null });
  });
});
