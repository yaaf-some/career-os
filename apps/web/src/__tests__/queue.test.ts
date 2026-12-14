/** The follow-up date and the plain nudge the logbook writes. */
import { describe, expect, it } from 'vitest';
import { followUpFrom, nudgeText } from '@/app/queue';

describe('helpers', () => {
  it('sets the follow-up a week out', () => {
    expect(followUpFrom(new Date('2026-12-09T10:00:00Z'))).toBe('2026-12-16T10:00:00.000Z');
  });

  it('fills the nudge from the role, company and applied date', () => {
    expect(nudgeText('SRE', 'Example Cloud', '2026-11-30T12:00:00Z')).toBe(
      'Hello, I applied for the SRE role at Example Cloud on 30 November and wanted to check where things stand. I am still very interested. Thank you for your time.',
    );
    expect(nudgeText('SRE', 'Example Cloud', null)).toContain('the SRE role at Example Cloud and wanted');
  });
});
