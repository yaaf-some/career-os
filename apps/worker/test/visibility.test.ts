import { describe, expect, it } from 'vitest';
import { FREQUENT_CRON, requestScan, runDiscoveryTick } from '../src/discovery';
import { locationVerdict, MIN_MATCH_SCORE } from '../src/lib/visibility';
import { makeClient } from './api-helpers';
import { FakeD1 } from './d1';

describe('location relevance for Northridge, Los Angeles', () => {
  const verdict = (l: string | null) => locationVerdict(l);
  it('drops places clearly elsewhere', () => {
    for (const l of [
      'Waltham, MA',
      'Boston, MA, United States',
      'Massachusetts',
      'Washington, DC',
      'Washington, D.C.',
      'Seattle, WA',
      'New York, NY',
      'Austin, TX',
      'Portland, OR 97201',
      'San Francisco, CA',
      'Fresno, CA',
      'San Diego, CA',
      'London, UK',
      'Toronto, ON, Canada',
      'Bengaluru, India',
      'Remote - Canada',
      'Remote, EMEA',
      'Remote, MA',
      'Waltham, MA; Boston, MA',
      'Berlin, Germany or Remote - Europe',
    ])
      expect(verdict(l), l).toBe('drop');
  });
  it('keeps remote (US or global), Los Angeles and nearby counties', () => {
    for (const l of [
      'Remote',
      'Remote, US',
      'Remote - United States',
      'Remote Global',
      'Remote - Worldwide',
      'Remote (California)',
      'Remote - North America',
      'Los Angeles, CA',
      'Northridge, CA',
      'Sherman Oaks, California',
      'Santa Monica, CA',
      'Costa Mesa, CA',
      'Irvine, CA',
      'Thousand Oaks, CA',
      'Waltham, MA; Los Angeles, CA',
      'Boston, MA or Remote',
      'El Segundo, CA',
    ])
      expect(verdict(l), l).toBe('keep');
  });
  it('keeps and does not silently drop what is missing or ambiguous', () => {
    for (const l of [
      null,
      '',
      'Hybrid',
      'United States',
      'Multiple locations',
      'Example City, ST',
      'California',
    ])
      expect(verdict(l), String(l)).toBe('unclear');
  });
});

describe('hidden from the lists, kept in D1', () => {
  const add = (
    c: Awaited<ReturnType<typeof makeClient>>,
    id: string,
    score: number | null,
    location: string | null,
    type = 'ats_board',
    triage = 'pending_triage',
  ) =>
    c.db.sqlite
      .prepare(
        "INSERT INTO jobs (id, canonical_key, url, company, title, location, source_type, triage_status, fit_score) VALUES (?, ?, ?, 'Co', ?, ?, ?, ?, ?)",
      )
      .run(id, `k${id}`, `https://e.example/${id}`, `Role ${id}`, location, type, triage, score);

  it('hides scored postings under the cutoff and Massachusetts, not the rest', async () => {
    const c = await makeClient();
    add(c, 'high', MIN_MATCH_SCORE, 'Los Angeles, CA');
    add(c, 'low', MIN_MATCH_SCORE - 1, 'Los Angeles, CA');
    add(c, 'filtered', 0, null);
    add(c, 'unread', null, null);
    add(c, 'ma', 90, 'Waltham, MA');
    add(c, 'dc', 90, 'Washington, DC');
    add(c, 'costa', 90, 'Costa Mesa, CA');
    add(c, 'multi', 90, 'Waltham, MA; Los Angeles, CA');
    add(c, 'manual-low', 10, null, 'manual');
    add(c, 'shortlisted-low', 10, null, 'ats_board', 'shortlisted');
    const res = await c.get('/api/jobs');
    const ids = res.json.jobs.map((j: { id: string }) => j.id).sort();
    expect(ids).toEqual(['costa', 'high', 'manual-low', 'multi', 'shortlisted-low', 'unread']);
    expect(res.json.total).toBe(6);
    // Nothing was deleted: the rows are still there.
    expect((c.db.sqlite.prepare('SELECT count(*) AS n FROM jobs').get() as { n: number }).n).toBe(10);
    const today = await c.get('/api/today');
    expect(today.json.openingsTotal).toBe(5); // high, multi, unread, manual-low, costa
  });
});

describe('discovery never saves an excluded location', () => {
  it('skips a Massachusetts posting', async () => {
    const d1 = new FakeD1();
    const db = d1.asD1();
    d1.sqlite
      .prepare(
        'INSERT INTO sources (id, company, provider, careers_url, board_id, enabled) VALUES (?, ?, ?, ?, ?, 1)',
      )
      .run(
        's1',
        'Example Co',
        'greenhouse',
        'https://careers.example.com/greenhouse/example-co',
        'example-co',
      );
    d1.sqlite
      .prepare("UPDATE source_policy SET enabled = 1, terms_status = 'read' WHERE provider = 'greenhouse'")
      .run();
    const now = new Date('2026-12-09T06:00:00.000Z');
    await requestScan(db, { now });
    const gh = (id: number, name: string) => ({
      id,
      title: `Role ${id}`,
      updated_at: '2026-12-01T10:00:00-05:00',
      absolute_url: `https://boards.greenhouse.io/example-co/jobs/${id}`,
      location: { name },
      content: 'text',
    });
    const fetcher = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/jobs'))
        return new Response(JSON.stringify({ jobs: [gh(1, 'Waltham, MA'), gh(2, 'Remote, US')] }), {
          headers: { 'content-type': 'application/json' },
        });
      return new Response(JSON.stringify({ content: 'text' }), {
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    const outcome = await runDiscoveryTick({ DB: db } as never, FREQUENT_CRON, now, fetcher);
    expect(outcome?.inserted).toBe(1);
    const rows = d1.sqlite.prepare('SELECT location FROM jobs').all();
    expect(rows).toEqual([{ location: 'Remote, US' }]);
  });
});
