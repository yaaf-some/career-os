/** Offline report projection, replaying the hand-labelled fictional extraction golden set. */
import { describe, expect, it } from 'vitest';
import { briefFor } from '../../src/tailor/brief';
import { compactFindings, liveRequirements } from '../../src/tailor/findings';
import type { TailorFact } from '../../src/tailor/types';
import { GOLDEN_POSTINGS } from '../extract/golden/postings';

const bank: TailorFact[] = [
  {
    id: 'f-linux',
    versionId: 'f-linux-v3',
    statement: 'Maintained Linux services in a production fleet',
    tags: ['linux'],
    status: 'verified',
    kind: 'production',
    allowedUses: ['scoring', 'cover'],
    current: true,
    retired: false,
  },
  {
    id: 'f-aws',
    versionId: 'f-aws-v1',
    statement: 'Ran AWS workloads for a personal lab',
    tags: ['aws', 'cloud'],
    status: 'verified',
    kind: 'lab',
    allowedUses: ['scoring', 'cover'],
    current: true,
    retired: false,
  },
  {
    id: 'f-terraform',
    versionId: 'f-terraform-v1',
    statement: 'Wrote Terraform modules for a staging project',
    tags: ['terraform', 'iac'],
    status: 'verified',
    kind: 'project',
    allowedUses: ['scoring'],
    current: true,
    retired: false,
  },
];
const uses = ['cover', 'cv'];

describe('compact findings over the existing fictional golden set', () => {
  it('never exposes a non-citable fact or a non-verbatim source, even after an edit', () => {
    let strengths = 0;
    let gaps = 0;
    let cases = 0;
    for (const job of GOLDEN_POSTINGS.filter((j) => !j.guarded)) {
      cases++;
      const stored = job.expected.map((r, i) => ({
        id: `${job.id}-r${i}`,
        skill: r.skill,
        level: r.level,
        years: r.years,
        quote: r.quote,
        charOffset: 0,
      }));
      const source = { id: job.id, url: `https://example.com/${job.id}` };
      const live = liveRequirements(job.text, stored);
      const brief = briefFor(job.text, live, bank, uses);
      const report = compactFindings(source, live, stored.length, brief, bank, uses, 'matching_inputs');
      expect(report.jobId).toBe(job.id);
      for (const item of [report.strength, report.gap]) {
        if (!item) continue;
        const { quote, charOffset, id } = item.posting;
        expect(job.text.slice(charOffset, charOffset + quote.length), job.id).toBe(quote);
        expect(
          stored.some((r) => r.id === id),
          job.id,
        ).toBe(true);
      }
      if (report.strength) {
        strengths++;
        expect(report.strength.fact.factId).toBe('f-linux');
        expect(report.strength.fact.versionId).toBe('f-linux-v3');
        expect(report.angle).toMatchObject({
          factId: report.strength.fact.factId,
          requirementId: report.strength.posting.id,
        });
      }
      if (report.gap) gaps++;
      expect(JSON.stringify(report)).not.toContain('Wrote Terraform modules');
      const edited = 'This posting was replaced.';
      const empty = liveRequirements(edited, stored);
      const stale = compactFindings(
        source,
        empty,
        stored.length,
        briefFor(edited, empty, bank, uses),
        bank,
        uses,
        'matching_inputs',
      );
      expect(stale).toMatchObject({
        strength: null,
        gap: null,
        angle: null,
        evidenceState: stored.length ? 'stale' : 'empty',
      });
    }
    expect(cases).toBeGreaterThan(10);
    expect(strengths).toBeGreaterThan(0);
    expect(gaps).toBeGreaterThan(0);
  });
});
