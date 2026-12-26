import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { JobFit } from '@/api/api';
import { JobBrief, LetterAngle, WetFindings } from '@/app/Brief';
import { fitLine } from '@/app/world/scene';

type Brief = NonNullable<JobFit['brief']>;
type Findings = NonNullable<Brief['findings']>;
const sourceUrl = 'https://example.com/fixture';
const statement = 'Ran Linux services for a staging project';
const quote = 'Maintain Linux services';
const gapQuote = 'Python required';
const findings: Findings = {
  version: 1,
  jobId: 'j1',
  sourceUrl,
  evidenceState: 'ready',
  scoreState: 'matching_inputs',
  verifiedRequirements: 2,
  staleRequirements: 0,
  strength: {
    posting: { id: 'r1', skill: 'Linux', level: 'must', years: 2, quote, charOffset: 4, url: sourceUrl },
    fact: { factId: 'f1', versionId: 'f1-v2', statement, kind: 'project' },
    yearsUnchecked: true,
  },
  gap: {
    posting: {
      id: 'r2',
      skill: 'Python',
      level: 'must',
      years: null,
      quote: gapQuote,
      charOffset: 25,
      url: sourceUrl,
    },
    reason: 'missing',
  },
  angle: { requirementId: 'r1', factId: 'f1', versionId: 'f1-v2', yearsUnchecked: true },
};
const brief: Brief = {
  checked: 2,
  unchecked: ['citizenship'],
  point: { skill: 'Linux', level: 'must', years: 2, quote, fact: 'obsolete cached prose', factId: 'f1' },
  gap: null,
  also: [],
  near: null,
  unquotable: false,
  findings,
};

afterEach(cleanup);

describe('actual report evidence presentation', () => {
  it('uses verified evidence not the legacy capability paraphrase and does not assert years', () => {
    render(<JobBrief brief={brief} />);
    const report = screen.getByRole('region', { name: 'Whether to apply' });
    expect(report.textContent).toContain(statement);
    expect(report.textContent).toContain(quote);
    expect(report.textContent).toContain(gapQuote);
    expect(report.textContent).toContain('requested years have not been checked');
    expect(report.textContent).not.toContain('obsolete cached prose');
    expect(report.textContent).not.toContain('f1-v2');
  });
  it('renders only checked surviving gap and truthful status on partial source; a saved draft gets no new lead', () => {
    const partial: Brief = {
      ...brief,
      findings: {
        ...findings,
        evidenceState: 'partial',
        scoreState: 'stale',
        verifiedRequirements: 1,
        staleRequirements: 1,
        strength: null,
        angle: null,
      },
    };
    render(
      <>
        <JobBrief brief={partial} />
        <LetterAngle brief={partial} saved />
      </>,
    );
    expect(screen.getAllByText(/Some posting evidence changed/)).toHaveLength(2);
    expect(screen.queryByText(statement, { exact: true })).toBeNull();
    expect(screen.getByText('Your saved letter is unchanged.')).toBeTruthy();
    expect(screen.getByText('No verified opening to suggest from your facts.', { exact: true })).toBeTruthy();
  });
  it('a wet note shows the actual source + evidence pair, not generic skill-only lines or another identity', () => {
    const { rerender } = render(<WetFindings report={findings} jobId="j1" />);
    const list = screen.getByRole('list', { name: 'Posting evidence' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(list.textContent).toContain(statement);
    expect(list.textContent).toContain(quote);
    expect(list.textContent).toContain('Years not checked.');
    expect(list.textContent).toContain('Python');
    rerender(<WetFindings report={findings} jobId="j2" />);
    expect(screen.queryByRole('list', { name: 'Posting evidence' })).toBeNull();
    rerender(<WetFindings report={undefined} jobId="j1" />);
    expect(screen.queryByText(statement, { exact: false })).toBeNull();
  });
  it('uses the current result, not cached list score or nonquotable coverage, when authoritative findings exist', () => {
    const fit: JobFit = {
      profileLoaded: true,
      overriddenRule: null,
      fit: {
        verdict: 'score',
        score: 70,
        primaryRule: null,
        matchedRules: [],
        parts: [],
        gaps: [],
        flags: [],
        engineVersion: 1,
        createdAt: '2026-12-01T00:00:00Z',
      },
      strip: [{ skill: 'Linux', level: 'must', years: null, quote, tags: ['linux'], coverage: 'covered' }],
      brief,
    };
    expect(fitLine(99, fit)).toBe('worth a look');
    expect(
      fitLine(99, { ...fit, brief: { ...brief, findings: { ...findings, strength: null, angle: null } } }),
    ).toBe('some requirements matched; no quotable evidence');
    expect(fitLine(99, { ...fit, brief: { ...brief, findings: { ...findings, scoreState: 'stale' } } })).toBe(
      'fit needs another look',
    );
  });
});
