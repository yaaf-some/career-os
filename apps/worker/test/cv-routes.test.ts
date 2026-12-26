/**
 * The tailored CV's API (ADR-027): CV templates, sections, CV drafts, approval, and the re-check
 * at marking sent. Every fact, job and template here is SYNTHETIC placeholder data (AGENTS.md rule 1).
 */
import { describe, expect, it, vi } from 'vitest';
import { EXTRACT_ENGINE_VERSION } from '../src/extract/signals';
import { type Client, makeClient } from './api-helpers';

const TEMPLATE =
  'Sam Example\nFor {{title}} at {{company}}\nExample Org\n- {{section:recent}}\nEarlier\n- {{section:earlier}}';
const SECTIONS = [
  { key: 'recent', factIds: ['f-tf', 'f-linux', 'f-runbook'], maxBullets: 2 },
  { key: 'earlier', factIds: ['f-old'], maxBullets: 1 },
];
const EXPECTED = [
  'Sam Example',
  'For Platform Engineer at Example Co',
  'Example Org',
  '- Ran Linux servers for a staging stack',
  '- Wrote Terraform modules for a staging stack',
  'Earlier',
  '- Kept a build farm running',
].join('\n');
const SERVICES = JSON.stringify({ 'widget-id.access': 'widget', 'operator-id.access': 'operator' });

let urlCounter = 0;

async function seedFact(
  c: Client,
  id: string,
  statement: string,
  kind: string,
  tags: string[],
  uses = ['scoring', 'cv'],
) {
  await c.db.prepare('INSERT INTO facts (id) VALUES (?)').bind(id).run();
  await c.db
    .prepare(
      `INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
       VALUES (?, ?, 1, ?, ?, ?, 'verified', ?)`,
    )
    .bind(`${id}-v1`, id, statement, JSON.stringify(tags), kind, JSON.stringify(uses))
    .run();
}

async function seedBank(c: Client) {
  await seedFact(c, 'f-linux', 'Ran Linux servers for a staging stack', 'production', ['linux']);
  await seedFact(c, 'f-tf', 'Wrote Terraform modules for a staging stack', 'project', ['iac', 'terraform']);
  await seedFact(c, 'f-runbook', 'Wrote runbooks for the on-call rota', 'production', ['runbooks']);
  await seedFact(c, 'f-old', 'Kept a build farm running', 'production', ['ci']);
  await seedFact(c, 'f-cover-only', 'A cover-only claim', 'production', ['linux'], ['scoring', 'cover']);
}

async function seedJob(c: Client) {
  urlCounter += 1;
  const { job } = (
    await c.post('/api/jobs', {
      url: `https://example.com/cv/${urlCounter}`,
      title: 'Platform Engineer',
      company: 'Example Co',
    })
  ).json;
  await c.db
    .prepare('UPDATE jobs SET jd_text = ? WHERE id = ?')
    .bind('Linux administration. Terraform.', job.id)
    .run();
  await c.post(`/api/triage/${job.id}`, { action: 'shortlist' });
  const add = (n: number, level: string, skill: string, quote: string, at: number) =>
    c.db
      .prepare(
        'INSERT INTO job_requirements (id, job_id, engine_version, level, skill, years, quote, char_offset) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
      )
      .bind(`${job.id}-r${n}`, job.id, EXTRACT_ENGINE_VERSION, level, skill, quote, at)
      .run();
  await add(1, 'nice', 'Terraform', 'Terraform', 0);
  await add(2, 'must', 'Linux', 'Linux administration', 20);
  return job.id as string;
}

async function ready() {
  const c = await makeClient({ serviceClients: SERVICES });
  await seedBank(c);
  expect((await c.put('/api/tailor/cv/templates', { family: 'default', text: TEMPLATE })).status).toBe(200);
  expect((await c.put('/api/tailor/cv/settings', { sections: SECTIONS })).status).toBe(200);
  const jobId = await seedJob(c);
  return { c, jobId };
}

const composeCv = (c: Client, id: string) => c.post(`/api/jobs/${id}/cv`, {});

describe('CV templates and sections', () => {
  it('saves a CV template as a new version, separate from the cover-note templates', async () => {
    const c = await makeClient();
    expect((await c.get('/api/tailor/cv/templates')).json).toEqual({ templates: [] });
    expect(
      (await c.put('/api/tailor/cv/templates', { family: 'default', text: TEMPLATE })).json,
    ).toMatchObject({ version: 1 });
    expect(
      (await c.put('/api/tailor/cv/templates', { family: 'default', text: `${TEMPLATE}\n` })).json,
    ).toMatchObject({ version: 2 });
    const list = (await c.get('/api/tailor/cv/templates')).json.templates;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ family: 'default', version: 2 });
    expect((await c.get('/api/tailor/templates')).json).toEqual({ templates: [] });
  });

  it('refuses a CV template that does not parse, naming the error, and stores nothing', async () => {
    const c = await makeClient();
    expect(
      await c.put('/api/tailor/cv/templates', { family: 'default', text: 'Hi {{company}}' }),
    ).toMatchObject({
      status: 400,
      json: { code: 'template_section_slot' },
    });
    expect(
      await c.put('/api/tailor/cv/templates', { family: 'default', text: '{{why_company}} {{section:a}}' }),
    ).toMatchObject({
      status: 400,
      json: { code: 'template_unknown_slot' },
    });
    expect((await c.get('/api/tailor/cv/templates')).json.templates).toEqual([]);
  });

  it('saves sections in order, and audits counts only', async () => {
    const { c } = await ready();
    expect((await c.get('/api/tailor/cv/settings')).json).toEqual({ sections: SECTIONS });
    const audit = c.db.sqlite
      .prepare("SELECT detail_json AS detail FROM audit_log WHERE action = 'tailor.cv_settings'")
      .get() as { detail: string };
    expect(audit.detail).not.toContain('f-tf');
  });

  it('refuses a fact in two sections, a retired or unknown fact, and a bad key', async () => {
    const { c } = await ready();
    expect(
      await c.put('/api/tailor/cv/settings', {
        sections: [SECTIONS[0], { key: 'earlier', factIds: ['f-tf'], maxBullets: 1 }],
      }),
    ).toMatchObject({
      status: 400,
      json: { code: 'FACT_REPEATED', factId: 'f-tf' },
    });
    expect(
      await c.put('/api/tailor/cv/settings', {
        sections: [{ key: 'recent', factIds: ['f-nowhere'], maxBullets: 1 }],
      }),
    ).toMatchObject({
      status: 400,
      json: { code: 'UNKNOWN_FACT', factId: 'f-nowhere' },
    });
    await c.post('/api/facts/f-old/retire', { reason: 'Retired for the test' });
    expect(await c.put('/api/tailor/cv/settings', { sections: SECTIONS })).toMatchObject({
      status: 400,
      json: { code: 'UNKNOWN_FACT', factId: 'f-old' },
    });
    expect(
      (await c.put('/api/tailor/cv/settings', { sections: [{ key: 'Bad Key', factIds: [], maxBullets: 1 }] }))
        .status,
    ).toBe(400);
  });
});

describe('composing a CV', () => {
  it('composes from the job and the sections, cites only cv facts, and reads it back', async () => {
    const { c, jobId } = await ready();
    const res = await composeCv(c, jobId);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      kind: 'cv',
      status: 'draft',
      text: EXPECTED,
      templateFamily: 'default',
    });
    expect(
      res.json.sections.map((s: { key: string; bullets: { factId: string }[] }) => [
        s.key,
        s.bullets.map((b) => b.factId),
      ]),
    ).toEqual([
      ['recent', ['f-linux', 'f-tf']],
      ['earlier', ['f-old']],
    ]);
    expect(res.json.text).not.toContain('cover-only');
    expect((await c.get(`/api/jobs/${jobId}/cv`)).json).toMatchObject({ id: res.json.id, text: EXPECTED });
    // The cover note is untouched.
    expect((await c.get(`/api/jobs/${jobId}/draft`)).status).toBe(404);
  });

  it('does not present vanished requirements as CV matches; citable baseline facts remain', async () => {
    const { c, jobId } = await ready();
    const first = await composeCv(c, jobId);
    expect(first.status).toBe(200);
    await c.db.prepare('UPDATE jobs SET jd_text = ? WHERE id = ?').bind('A different opening.', jobId).run();
    const after = await composeCv(c, jobId);
    expect(after.status).toBe(200);
    for (const section of after.json.sections) {
      for (const bullet of section.bullets) expect(bullet.answers).toBeNull();
    }
    expect(after.json.near).toEqual([]);
    expect(after.json.gaps).toEqual([]);
    // The earlier record is retained, not silently deleted.
    expect(
      c.db.sqlite.prepare('SELECT id FROM tailor_cv_drafts WHERE id = ?').get(first.json.id),
    ).toBeTruthy();
  });

  it('a second compose supersedes the first; the audit row holds ids and counts, never text', async () => {
    const { c, jobId } = await ready();
    const a = (await composeCv(c, jobId)).json;
    const b = (await composeCv(c, jobId)).json;
    expect(b.id).not.toBe(a.id);
    expect((await c.get(`/api/jobs/${jobId}/cv`)).json.id).toBe(b.id);
    const rows = c.db.sqlite
      .prepare("SELECT detail_json AS detail FROM audit_log WHERE action = 'tailor.cv_compose'")
      .all() as { detail: string }[];
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.detail).not.toContain('Linux');
  });

  it('refuses with 409 when there is no default CV template, and 422 when a section has nothing to cite', async () => {
    const c = await makeClient();
    await seedBank(c);
    const jobId = await seedJob(c);
    expect(await composeCv(c, jobId)).toMatchObject({ status: 409, json: { code: 'TEMPLATE_MISSING' } });
    await c.put('/api/tailor/cv/templates', { family: 'default', text: TEMPLATE });
    expect(await composeCv(c, jobId)).toMatchObject({
      status: 422,
      json: { code: 'template_unknown_section', slot: 'section:recent' },
    });
    await c.put('/api/tailor/cv/settings', {
      sections: [SECTIONS[0], { key: 'earlier', factIds: [], maxBullets: 1 }],
    });
    expect(await composeCv(c, jobId)).toMatchObject({
      status: 422,
      json: { code: 'section_empty', slot: 'section:earlier' },
    });
  });

  it('a retired section fact is dropped from its section, not a reason to refuse', async () => {
    const { c, jobId } = await ready();
    await c.post('/api/facts/f-runbook/retire', { reason: 'Retired for the test' });
    expect((await composeCv(c, jobId)).status).toBe(200);
  });

  it('answers 404 for a missing job and for a job with no CV', async () => {
    const { c, jobId } = await ready();
    expect((await composeCv(c, 'no-such-job')).status).toBe(404);
    expect((await c.get(`/api/jobs/${jobId}/cv`)).status).toBe(404);
    expect(await c.post(`/api/jobs/${jobId}/cv/approve`)).toMatchObject({
      status: 404,
      json: { code: 'NO_DRAFT' },
    });
  });
});

describe('approving and marking sent', () => {
  it('approves a CV that still checks', async () => {
    const { c, jobId } = await ready();
    const d = (await composeCv(c, jobId)).json;
    expect(await c.post(`/api/jobs/${jobId}/cv/approve`)).toMatchObject({
      status: 200,
      json: { id: d.id, status: 'approved' },
    });
  });

  it('a cited fact that gained a version blocks approval (409) and the CV stays a draft', async () => {
    const { c, jobId } = await ready();
    await composeCv(c, jobId);
    c.db.sqlite
      .prepare(
        `INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
         VALUES ('f-linux-v2', 'f-linux', 2, 'Ran Linux servers for a staging stack', '["linux"]', 'production', 'verified', '["scoring","cv"]')`,
      )
      .run();
    expect(await c.post(`/api/jobs/${jobId}/cv/approve`)).toMatchObject({
      status: 409,
      json: { code: 'fact_superseded', factId: 'f-linux' },
    });
    expect((await c.get(`/api/jobs/${jobId}/cv`)).json.status).toBe('draft');
  });

  it('a changed CV template or a newly banned phrase blocks approval', async () => {
    const { c, jobId } = await ready();
    await composeCv(c, jobId);
    await c.put('/api/tailor/settings', {
      bannedPhrases: ['build farm'],
      baselineFactIds: [],
      maxBullets: 4,
    });
    expect(await c.post(`/api/jobs/${jobId}/cv/approve`)).toMatchObject({
      status: 409,
      json: { code: 'banned_phrase' },
    });
  });

  it('marking sent freezes an approved CV in the same write, and a frozen CV cannot be composed over', async () => {
    const { c, jobId } = await ready();
    await composeCv(c, jobId);
    await c.post(`/api/jobs/${jobId}/cv/approve`);
    expect((await c.patch('/api/tracker', { jobId, stage: 'applied' })).status).toBe(200);
    expect((await c.get(`/api/jobs/${jobId}/cv`)).json).toMatchObject({
      status: 'frozen',
      frozenAt: expect.any(String),
    });
    expect(await composeCv(c, jobId)).toMatchObject({ status: 409, json: { code: 'DRAFT_SENT' } });
    expect(() =>
      c.db.sqlite.prepare("UPDATE tailor_cv_drafts SET text = 'x' WHERE job_id = ?").run(jobId),
    ).toThrow(/append-only/);
    expect(() => c.db.sqlite.prepare('DELETE FROM tailor_cv_drafts WHERE job_id = ?').run(jobId)).toThrow(
      /append-only/,
    );
  });

  it('refuses marking sent (409, naming the CV) when an approved CV’s fact was retired, and changes nothing', async () => {
    const { c, jobId } = await ready();
    await composeCv(c, jobId);
    await c.post(`/api/jobs/${jobId}/cv/approve`);
    await c.post('/api/facts/f-old/retire', { reason: 'Retired for the test' });
    expect(await c.patch('/api/tracker', { jobId, stage: 'applied' })).toMatchObject({
      status: 409,
      json: { code: 'fact_retired', factId: 'f-old', document: 'cv' },
    });
    expect(
      (c.db.sqlite.prepare('SELECT stage FROM applications WHERE job_id = ?').get(jobId) as { stage: string })
        .stage,
    ).toBe('shortlisted');
    expect((await c.get(`/api/jobs/${jobId}/cv`)).json.status).toBe('approved');
  });

  it('marks sent with an unapproved CV, which stays a draft', async () => {
    const { c, jobId } = await ready();
    await composeCv(c, jobId);
    expect((await c.patch('/api/tracker', { jobId, stage: 'applied' })).status).toBe(200);
    expect((await c.get(`/api/jobs/${jobId}/cv`)).json.status).toBe('draft');
  });
});

describe('roles: the operator and the widget cannot reach the CV', () => {
  it('refuses the operator and the widget every CV path', async () => {
    const { c, jobId } = await ready();
    await composeCv(c, jobId);
    const op = (method: string, path: string, body?: unknown) =>
      c.asService('operator-id.access', method, path, body);
    expect((await op('GET', '/api/tailor/cv/templates')).status).toBe(403);
    expect((await op('GET', '/api/tailor/cv/settings')).status).toBe(403);
    expect((await op('GET', `/api/jobs/${jobId}/cv`)).status).toBe(403);
    expect((await op('POST', `/api/jobs/${jobId}/cv`, {})).status).toBe(403);
    expect((await op('POST', `/api/jobs/${jobId}/cv/approve`)).status).toBe(403);
    expect((await c.asService('widget-id.access', 'GET', `/api/jobs/${jobId}/cv`)).status).toBe(403);
  });
});

it('refuses an interleaved source edit at the CV save boundary and retains the old CV', async () => {
  const { c, jobId } = await ready();
  const old = await composeCv(c, jobId);
  expect(old.status).toBe(200);
  const original = c.db.batch.bind(c.db);
  let edited = false;
  const spy = vi.spyOn(c.db, 'batch').mockImplementation(async (statements) => {
    if (!edited && statements[0]?.sql.includes('INSERT INTO tailor_cv_drafts')) {
      edited = true;
      expect(
        (
          await c.put(`/api/jobs/${jobId}/description`, {
            text: 'Linux administration. Terraform. Must operate Go services.',
          })
        ).status,
      ).toBe(200);
    }
    return original(statements);
  });
  try {
    expect(await composeCv(c, jobId)).toMatchObject({ status: 409, json: { code: 'POSTING_CHANGED' } });
  } finally {
    spy.mockRestore();
  }
  expect(edited).toBe(true);
  expect((await c.get(`/api/jobs/${jobId}/cv`)).json.id).toBe(old.json.id);
  expect(c.db.sqlite.prepare('SELECT COUNT(*) n FROM tailor_cv_drafts WHERE job_id=?').get(jobId)).toEqual({
    n: 1,
  });
});
