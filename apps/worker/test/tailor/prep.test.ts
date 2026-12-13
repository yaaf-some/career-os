import { describe, expect, it } from 'vitest';
import { composePrep } from '../../src/tailor/prep';
import { BANK, REQUIREMENTS } from './fixtures';

const bySkill = (skill: string) => composePrep(REQUIREMENTS, BANK).items.find((i) => i.skill === skill)!;

describe('interview prep composer', () => {
  it('keeps the posting order and counts each state', () => {
    const prep = composePrep(REQUIREMENTS, BANK);
    expect(prep.items.map((i) => i.skill)).toEqual(REQUIREMENTS.map((r) => r.skill));
    expect(prep.counts).toEqual({ talk: 3, near: 1, prepare: 2 });
  });

  it('talks to verified facts only, strongest first, copied byte for byte', () => {
    const linux = bySkill('Linux');
    expect(linux.state).toBe('talk');
    expect(linux.why).toBeNull();
    expect(linux.facts.map((f) => f.factId)).toEqual(['f-linux', 'f-linux-2']);
    expect(linux.facts[0]).toEqual({
      factId: 'f-linux',
      versionId: 'v-linux-1',
      statement: 'Ran Linux servers for a staging stack',
    });
  });

  it('never offers a draft, wip, retired or superseded fact', () => {
    const ids = composePrep(REQUIREMENTS, BANK).items.flatMap((i) => i.facts.map((f) => f.factId));
    for (const bad of ['f-linux-draft', 'f-linux-retired', 'f-linux-old', 'f-tf-wip'])
      expect(ids).not.toContain(bad);
  });

  it('does not restrict by allowed use: prep is private, so a scoring-only fact is fine to talk to', () => {
    expect(bySkill('Prometheus').facts.map((f) => f.factId)).toContain('f-prom');
  });

  it('lists a stretch as near, with its facts but no claim', () => {
    const k8s = bySkill('Kubernetes');
    expect(k8s.state).toBe('near');
    expect(k8s.facts.map((f) => f.factId)).toEqual(['f-k8s-lab']);
  });

  it('lists a missing skill and an unknown label as things to prepare', () => {
    expect(bySkill('Helm')).toMatchObject({ state: 'prepare', why: 'missing', facts: [] });
    expect(bySkill('Quantum toaster')).toMatchObject({ state: 'prepare', why: 'unknown', facts: [] });
  });

  it('says unverified when only a draft fact backs the skill', () => {
    const bank = BANK.filter((f) => f.id === 'f-linux-draft');
    const item = composePrep([{ level: 'must', skill: 'Linux', years: null, quote: 'Linux' }], bank)
      .items[0]!;
    expect(item).toMatchObject({ state: 'prepare', why: 'unverified', facts: [] });
  });

  it('caps the facts per requirement at three and is deterministic', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({
      ...BANK[0]!,
      id: `x-${i}`,
      versionId: `vx-${i}`,
      statement: `Ran Linux box ${i}`,
    }));
    const a = composePrep([REQUIREMENTS[1]!], many);
    expect(a.items[0]!.facts).toHaveLength(3);
    expect(composePrep([REQUIREMENTS[1]!], [...many].reverse())).toEqual(a);
  });
});
