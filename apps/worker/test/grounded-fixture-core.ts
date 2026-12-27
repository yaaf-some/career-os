/** Synthetic-only fixture for real Worker report/draft routes and browser acceptance. */
import { EXTRACT_ENGINE_VERSION } from '../src/extract/signals';
import type { ProfileConfig } from '../src/scoring/adapter';

export const TITLE = 'Platform Engineer';
export const EMPLOYER = 'Fixture Harbour';
export const OTHER_EMPLOYER = 'Fixture Lighthouse';
export const SOURCE =
  'Maintain Linux servers. Ten years managing Terraform modules. Python experience is a plus.';
export const FACT = 'Maintained Linux services for a staging fleet';
export const OTHER_SOURCE = 'Run Kubernetes clusters. Go and Python experience are a plus.';
export const OTHER_FACT = 'Operated Kubernetes clusters for a test fleet';
export const TEMPLATE =
  'Dear {{company}} team,\n{{why_company}}\n- {{bullets}}\n{{closing}}\nApplying for {{title}}.';
export const WHY = 'I enjoy platform engineering and reliable delivery.';
export const CLOSING = 'Happy to discuss the staging work.';

const CONFIG: ProfileConfig = {
  version: 'grounded-fixture-1',
  weights: { stack: 100, level: 0, logistics: 0 },
  maxRequiredYears: 3,
  ownerYears: 2,
  baseFloor: 0,
  seniorTitleTerms: [],
  workTitleTerms: ['platform', 'engineer'],
  clearanceHeld: false,
  degreeHeld: false,
  excludedTitleTerms: [],
};

type FixtureResponse = { status: number; json: { job?: { id: string } } };
type FixtureClient = {
  post(path: string, body?: unknown): Promise<FixtureResponse>;
  put(path: string, body: unknown): Promise<FixtureResponse>;
};
function expectStatus(response: FixtureResponse, status: number) {
  if (response.status !== status) throw Error(`Grounded fixture expected ${status}, got ${response.status}`);
}

/** Portable synthetic fixture; caller supplies actual D1 and the authenticated route transport. */
export async function seedGroundedRoutes(db: D1Database, worker: FixtureClient) {
  await db
    .prepare('INSERT INTO config_versions (id, config_hash, body) VALUES (?, ?, ?)')
    .bind('fixture-config', 'fixture-config-hash', JSON.stringify(CONFIG))
    .run();
  for (const [key, statement, tag] of [
    ['fixture-linux', FACT, 'linux'],
    ['fixture-k8s', OTHER_FACT, 'kubernetes'],
    ['fixture-tf', 'Managed Terraform modules for a staging deployment', 'terraform'],
  ]) {
    await db.prepare('INSERT INTO facts (id) VALUES (?)').bind(key).run();
    await db
      .prepare(`INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
       VALUES (?, ?, 1, ?, ?, 'production', 'verified', '["scoring","cover"]')`)
      .bind(`${key}-v1`, key, statement, JSON.stringify(tag === 'terraform' ? [tag, 'iac'] : [tag]))
      .run();
  }
  const makeJob = async (
    company: string,
    source: string,
    requirements: readonly [string, string, 'must' | 'nice', (number | null)?][],
  ) => {
    const result = await worker.post('/api/jobs', {
      url: `https://example.com/jobs/${company === EMPLOYER ? 'harbour' : 'lighthouse'}`,
      company,
      title: TITLE,
      description: source,
      addAnyway: true,
    });
    expectStatus(result, 201);
    const id = result.json.job?.id;
    if (!id) throw Error('Grounded fixture missing job identity');
    await db.prepare('UPDATE jobs SET jd_text = ? WHERE id = ?').bind(source, id).run();
    await db
      .prepare(
        "INSERT INTO extraction_runs (job_id, engine_version, status, updated_at) VALUES (?, ?, 'complete', '2026-12-01T00:00:00.000Z')",
      )
      .bind(id, EXTRACT_ENGINE_VERSION)
      .run();
    for (const [skill, quote, level, years = null] of requirements)
      await db
        .prepare(
          'INSERT INTO job_requirements (id, job_id, engine_version, level, skill, years, quote, char_offset) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(`${id}-${skill}`, id, EXTRACT_ENGINE_VERSION, level, skill, years, quote, source.indexOf(quote))
        .run();
    return id;
  };
  const picked = await makeJob(EMPLOYER, SOURCE, [
    ['Linux', 'Maintain Linux servers', 'must'],
    ['Terraform', 'Ten years managing Terraform modules', 'must', 10],
    ['Python', 'Python experience is a plus', 'nice'],
  ]);
  const other = await makeJob(OTHER_EMPLOYER, OTHER_SOURCE, [
    ['Kubernetes', 'Run Kubernetes clusters', 'must'],
    ['Go', 'Go and Python experience are a plus', 'nice'],
    ['Python', 'Go and Python experience are a plus', 'nice'],
  ]);
  expectStatus(await worker.post('/api/score/run'), 200);
  expectStatus(await worker.put('/api/tailor/templates', { family: 'default', text: TEMPLATE }), 200);
  return { picked, other };
}
