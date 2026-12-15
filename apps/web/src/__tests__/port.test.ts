/** The Port's lit windows: which ones light, from what data, and that no board is left on a building. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Policy, SourceList, TemplateList, Usage } from '@/api/api';
import { ICE_LOW, litStations, STATIONS } from '../app/world/scene';

const read = (f: string) => readFileSync(join(resolve(__dirname, '../app/world'), f), 'utf8');

const none: TemplateList = { templates: [] };
const some: TemplateList = {
  templates: [{ id: 't', family: 'default', version: 1, text: 'x', createdAt: '2026-12-09T00:00:00Z' }],
};
const board = (over: Partial<SourceList['sources'][number]> = {}): SourceList => ({
  sources: [
    {
      id: 's1',
      company: 'Example Cloud',
      provider: 'greenhouse',
      careers_url: 'https://example.com/careers',
      enabled: true,
      last_scanned_at: '2026-12-13T09:00:00Z',
      last_error: null,
      matched_count: 0,
      ...over,
    },
  ],
  filtered_audit: [],
});
const allowed: Policy = { policies: [{ provider: 'greenhouse', enabled: true, terms_status: 'read' }] };
const unread: Policy = { policies: [{ provider: 'greenhouse', enabled: false, terms_status: 'unclear' }] };
const usage = (value: number, limit = 100, lines: string[] = []): Usage =>
  ({
    freePlan: [{ key: 'ai.neurons', value, limit }],
    credentials: { checkedAt: '2026-12-15T06:00:00.000Z', lines },
  }) as unknown as Usage;
const base = { accentLabel: 'Cobalt', unread: 0 };

describe('which Port windows are lit', () => {
  it('lights nothing while the data is still loading', () => {
    expect(litStations(base)).toEqual({});
  });

  it('lights the Sail loft and the Writing desk when there is no template, and says why', () => {
    const lit = litStations({ ...base, cvTemplates: none, templates: none });
    expect(Object.keys(lit).sort()).toEqual(['cover', 'cv']);
    expect(lit.cv).toMatch(/CV template/);
    expect(lit.cover).toMatch(/cover-note template/);
    expect(litStations({ ...base, cvTemplates: some, templates: some })).toEqual({});
  });

  it('lights each template window on its own', () => {
    expect(Object.keys(litStations({ ...base, cvTemplates: none, templates: some }))).toEqual(['cv']);
    expect(Object.keys(litStations({ ...base, cvTemplates: some, templates: none }))).toEqual(['cover']);
  });

  it('lights the Net rack for a board that is on, allowed and never scanned, not for one scanned, off or not allowed', () => {
    const ok = { policy: allowed };
    expect(Object.keys(litStations({ ...base, ...ok, sources: board({ last_scanned_at: null }) }))).toEqual([
      'scan',
    ]);
    expect(litStations({ ...base, ...ok, sources: board() })).toEqual({});
    expect(
      litStations({ ...base, ...ok, sources: board({ last_scanned_at: null, enabled: false }) }),
    ).toEqual({});
    // A scan could not read it: the provider is off or its terms are unread, or the policy is still loading.
    expect(litStations({ ...base, policy: unread, sources: board({ last_scanned_at: null }) })).toEqual({});
    expect(litStations({ ...base, sources: board({ last_scanned_at: null }) })).toEqual({});
  });

  it('lights the Sorting table for postings not read yet, with the count', () => {
    expect(litStations({ ...base, unread: 1 }).read).toBe('1 posting is not read yet');
    expect(litStations({ ...base, unread: 3 }).read).toBe('3 postings are not read yet');
    expect(litStations(base).read).toBeUndefined();
  });

  it('lights the Ice house only when the allowance is nearly used', () => {
    expect(litStations({ ...base, usage: usage(10) }).usage).toBeUndefined();
    expect(litStations({ ...base, usage: usage(100 * (1 - ICE_LOW) - 1) }).usage).toBeUndefined();
    expect(litStations({ ...base, usage: usage(100 * (1 - ICE_LOW)) }).usage).toMatch(/20% of today's/);
    expect(litStations({ ...base, usage: usage(100) }).usage).toMatch(/0% of today's/);
  });

  it('lights the Ice house for the daily key check, ahead of the allowance', () => {
    expect(litStations({ ...base, usage: usage(10, 100, ['a']) }).usage).toBe('1 key needs you');
    expect(litStations({ ...base, usage: usage(100, 100, ['a', 'b']) }).usage).toBe('2 keys need you');
  });

  it('never lights the buildings that keep no alert: the Chart room, Lamp room and Tackle shed', () => {
    const lit = litStations({
      ...base,
      cvTemplates: none,
      templates: none,
      sources: board({ last_scanned_at: null }),
      policy: allowed,
      unread: 4,
      usage: usage(100),
    });
    expect(Object.keys(lit).sort()).toEqual(['cover', 'cv', 'read', 'scan', 'usage']);
    for (const quiet of ['boards', 'lamp', 'facts'] as const) expect(lit[quiet]).toBeUndefined();
  });
});

describe('the Port carries no boards', () => {
  it('draws no sign, and gives every building a touch area and a plain button', () => {
    const port = read('Port.tsx');
    expect(port).not.toContain('w-sign');
    expect(port).toContain('w-bld');
    expect(port).toContain('className="vh"');
    // All eight buildings are in the list the keyboard and VoiceOver use.
    expect(STATIONS).toHaveLength(8);
  });

  it('opens a building on an inked page, not a bottom sheet with a Close button', () => {
    const logs = read('Logbooks.tsx');
    const start = logs.indexOf('export function StationLog');
    const station = logs.slice(start, logs.indexOf('\n}\n', start));
    expect(station).toContain('<InkedPage');
    expect(station).not.toContain('<Sheet');
  });
});
