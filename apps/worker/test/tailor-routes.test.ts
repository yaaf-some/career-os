/**
 * Tailoring's API (ADR-026, slice 2): templates, settings, cover-note drafts, approval, and the
 * re-checks that run on approval and on marking sent. Every fact, job and template here is
 * SYNTHETIC placeholder data (AGENTS.md rule 1).
 */
import { describe, expect, it } from 'vitest';
import { EXTRACT_ENGINE_VERSION } from '../src/extract/signals';
import { type Client, makeClient } from './api-helpers';

const TEMPLATE =
  'Dear {{company}} team,\n{{why_company}}\n- {{bullets}}\n{{closing}}\nApplying for {{title}}.';
const WHY = 'Example Co builds tooling I want to work on.';
const CLOSING = 'Happy to talk.';
const EXPECTED_TEXT = [
  'Dear Example Co team,',
  WHY,
  '- Ran Linux servers for a staging stack',
  '- Wrote Terraform modules for a staging stack',
  CLOSING,
  'Applying for Platform Engineer.',
].join('\n');
const SERVICES = JSON.stringify({ 'widget-id.access': 'widget', 'operator-id.access': 'operator' });

let urlCounter = 0;

async function seedFact(
  c: Client,
  id: string,
  statement: string,
  kind: string,
  tags: string[],
  uses = ['scoring', 'cover'],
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

/** Two citable facts: a production Linux fact (must) and a project Terraform fact (nice). */
async function seedBank(c: Client) {
  await seedFact(c, 'f-linux', 'Ran Linux servers for a staging stack', 'production', ['linux']);
  await seedFact(c, 'f-tf', 'Wrote Terraform modules for a staging stack', 'project', ['iac', 'terraform']);
}

/** A shortlisted job with the two requirements above. Returns its id. */
async function seedJob(c: Client, opts: { shortlist?: boolean; company?: string } = {}) {
  urlCounter += 1;
  const { job } = (
    await c.post('/api/jobs', {
      url: `https://example.com/jobs/${urlCounter}`,
      title: 'Platform Engineer',
      company: opts.company ?? 'Example Co',
      addAnyway: true,
    })
  ).json;
  await c.db
    .prepare('UPDATE jobs SET jd_text = ? WHERE id = ?')
    .bind('Linux administration. Terraform.', job.id)
    .run();
  if (opts.shortlist !== false) await c.post(`/api/triage/${job.id}`, { action: 'shortlist' });
  await c.db
    .prepare(
      'INSERT INTO job_requirements (id, job_id, engine_version, level, skill, years, quote, char_offset) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
    )
    .bind(`${job.id}-r1`, job.id, EXTRACT_ENGINE_VERSION, 'must', 'Linux', 'Linux administration', 0)
    .run();
  await c.db
    .prepare(
      'INSERT INTO job_requirements (id, job_id, engine_version, level, skill, years, quote, char_offset) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
    )
    .bind(`${job.id}-r2`, job.id, EXTRACT_ENGINE_VERSION, 'nice', 'Terraform', 'Terraform', 40)
    .run();
  return job.id as string;
}

/** A client with the bank, a default template and a shortlisted job. */
async function ready() {
  const c = await makeClient({ serviceClients: SERVICES });
  await seedBank(c);
  await c.put('/api/tailor/templates', { family: 'default', text: TEMPLATE });
  const jobId = await seedJob(c);
  return { c, jobId };
}

const compose = (c: Client, id: string, over: Partial<{ whyCompany: string; closing: string }> = {}) =>
  c.post(`/api/jobs/${id}/draft`, { whyCompany: WHY, closing: CLOSING, ...over });

const row = (c: Client, id: string) =>
  c.db.sqlite
    .prepare('SELECT status, superseded, approved_at, frozen_at, text FROM tailor_drafts WHERE id = ?')
    .get(id) as
    | {
        status: string;
        superseded: number;
        approved_at: string | null;
        frozen_at: string | null;
        text: string;
      }
    | undefined;

const stage = (c: Client, id: string) =>
  (c.db.sqlite.prepare('SELECT stage FROM applications WHERE job_id = ?').get(id) as { stage: string }).stage;

describe('current source evidence', () => {
  it('does not compose from vanished requirements or delete the previous legitimate draft', async () => {
    const { c, jobId } = await ready();
    const original = await compose(c, jobId);
    expect(original.status).toBe(200);
    await c.db.prepare('UPDATE jobs SET jd_text = ? WHERE id = ?').bind('A different opening.', jobId).run();
    const rejected = await compose(c, jobId);
    expect(rejected.status).not.toBe(200);
    const retained = await c.get(`/api/jobs/${jobId}/draft`);
    expect(retained.status).toBe(200);
    expect(retained.json.id).toBe(original.json.id);
    expect(retained.json.text).toBe(original.json.text);
    const prep = await c.get(`/api/jobs/${jobId}/prep`);
    expect(JSON.stringify(prep.json)).not.toContain('Linux administration');
    expect(JSON.stringify(prep.json)).not.toContain('Terraform');
  });
});

describe('tailoring templates', () => {
  it('lists nothing until a template is saved, then the current version per family', async () => {
    const c = await makeClient();
    expect((await c.get('/api/tailor/templates')).json).toEqual({ templates: [] });
    const first = await c.put('/api/tailor/templates', { family: 'default', text: TEMPLATE });
    expect(first).toMatchObject({ status: 200, json: { family: 'default', version: 1 } });
    const second = await c.put('/api/tailor/templates', { family: 'default', text: `${TEMPLATE}\n` });
    expect(second.json).toMatchObject({ family: 'default', version: 2 });
    const { templates } = (await c.get('/api/tailor/templates')).json;
    expect(templates).toEqual([
      expect.objectContaining({ family: 'default', version: 2, text: `${TEMPLATE}\n` }),
    ]);
    // Append-only: version 1 is still there.
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM tailor_templates').get()).toEqual({ n: 2 });
  });

  it('refuses a template that does not parse, names the parse error, and stores nothing', async () => {
    const c = await makeClient();
    const unknown = await c.put('/api/tailor/templates', {
      family: 'default',
      text: 'Hi {{nope}} {{bullets}}',
    });
    expect(unknown).toMatchObject({ status: 400, json: { code: 'template_unknown_slot' } });
    const missing = await c.put('/api/tailor/templates', { family: 'default', text: 'Hi {{company}}' });
    expect(missing).toMatchObject({ status: 400, json: { code: 'template_bullets_slot' } });
    const twice = await c.put('/api/tailor/templates', {
      family: 'default',
      text: '{{bullets}} {{bullets}}',
    });
    expect(twice.status).toBe(400);
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM tailor_templates').get()).toEqual({ n: 0 });
  });

  it('refuses an unknown family, a blank text, and a write without the client header', async () => {
    const c = await makeClient();
    expect((await c.put('/api/tailor/templates', { family: 'sales', text: TEMPLATE })).status).toBe(400);
    expect((await c.put('/api/tailor/templates', { family: 'default', text: '' })).status).toBe(400);
    const csrf = await c.call(
      'PUT',
      '/api/tailor/templates',
      { family: 'default', text: TEMPLATE },
      { 'x-careeros-client': 'other' },
    );
    expect(csrf).toMatchObject({ status: 403, json: { code: 'CSRF_REJECTED' } });
  });
});

describe('tailoring settings', () => {
  it('reads the defaults until the owner saves settings', async () => {
    const c = await makeClient();
    expect((await c.get('/api/tailor/settings')).json).toEqual({
      bannedPhrases: [],
      baselineFactIds: [],
      maxBullets: 4,
    });
  });

  it('saves banned phrases, the baseline in order, and the bullet limit; the audit row holds counts only', async () => {
    const c = await makeClient();
    await seedBank(c);
    const res = await c.put('/api/tailor/settings', {
      bannedPhrases: ['world class'],
      baselineFactIds: ['f-tf', 'f-linux'],
      maxBullets: 3,
    });
    expect(res).toMatchObject({
      status: 200,
      json: { bannedPhrases: ['world class'], baselineFactIds: ['f-tf', 'f-linux'], maxBullets: 3 },
    });
    expect((await c.get('/api/tailor/settings')).json.baselineFactIds).toEqual(['f-tf', 'f-linux']);
    const audit = c.db.sqlite
      .prepare("SELECT detail_json AS d FROM audit_log WHERE action = 'tailor.settings'")
      .all() as { d: string }[];
    expect(audit).toHaveLength(1);
    expect(audit[0]!.d).not.toContain('world class');
  });

  it('refuses a baseline fact that is not in the bank, or is retired (400, naming the fact)', async () => {
    const c = await makeClient();
    await seedBank(c);
    const unknown = await c.put('/api/tailor/settings', {
      bannedPhrases: [],
      baselineFactIds: ['f-nope'],
      maxBullets: 4,
    });
    expect(unknown).toMatchObject({ status: 400, json: { code: 'UNKNOWN_FACT', factId: 'f-nope' } });
    await c.post('/api/facts/f-linux/retire', { reason: 'Retired for the test' });
    const retired = await c.put('/api/tailor/settings', {
      bannedPhrases: [],
      baselineFactIds: ['f-linux'],
      maxBullets: 4,
    });
    expect(retired).toMatchObject({ status: 400, json: { code: 'UNKNOWN_FACT', factId: 'f-linux' } });
  });

  it('refuses a bullet limit outside 1 to 12, a repeated baseline fact, and a blank banned phrase', async () => {
    const c = await makeClient();
    await seedBank(c);
    expect(
      (await c.put('/api/tailor/settings', { bannedPhrases: [], baselineFactIds: [], maxBullets: 0 })).status,
    ).toBe(400);
    expect(
      (await c.put('/api/tailor/settings', { bannedPhrases: [], baselineFactIds: [], maxBullets: 13 }))
        .status,
    ).toBe(400);
    expect(
      (
        await c.put('/api/tailor/settings', {
          bannedPhrases: [],
          baselineFactIds: ['f-linux', 'f-linux'],
          maxBullets: 4,
        })
      ).status,
    ).toBe(400);
    expect(
      (await c.put('/api/tailor/settings', { bannedPhrases: ['  '], baselineFactIds: [], maxBullets: 4 }))
        .status,
    ).toBe(400);
  });
});

describe('cover-note drafts', () => {
  it('keeps and drafts only the selected job ID when two roles have the same title', async () => {
    const c = await makeClient();
    await seedBank(c);
    await c.put('/api/tailor/templates', { family: 'default', text: TEMPLATE });
    const picked = await seedJob(c, { shortlist: false, company: 'Example Co' });
    const other = await seedJob(c, { shortlist: false, company: 'Fixture Labs' });

    const list = (await c.get('/api/jobs')).json.jobs;
    expect(list).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: picked, title: 'Platform Engineer', company: 'Example Co' }),
        expect.objectContaining({ id: other, title: 'Platform Engineer', company: 'Fixture Labs' }),
      ]),
    );
    expect(await c.post(`/api/triage/${picked}`, { action: 'shortlist' })).toMatchObject({
      status: 200,
      json: { status: 'shortlisted' },
    });
    const tracker = (await c.get('/api/tracker')).json.entries;
    expect(tracker).toEqual([
      expect.objectContaining({
        jobId: picked,
        title: 'Platform Engineer',
        company: 'Example Co',
        stage: 'shortlisted',
      }),
    ]);
    expect((await c.get(`/api/jobs/${other}`)).json.application).toBeNull();

    const draft = await compose(c, picked);
    expect(draft).toMatchObject({ status: 200, json: { jobId: picked, text: EXPECTED_TEXT } });
    expect((await c.get(`/api/jobs/${picked}/draft`)).json).toMatchObject({
      id: draft.json.id,
      jobId: picked,
      text: EXPECTED_TEXT,
    });
    expect((await c.get(`/api/jobs/${other}/draft`)).status).toBe(404);
  });

  it('composes from the job, cites verified facts, stores a draft and reads it back', async () => {
    const { c, jobId } = await ready();
    const res = await compose(c, jobId);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      jobId,
      kind: 'cover',
      status: 'draft',
      text: EXPECTED_TEXT,
      templateVersion: 1,
      templateFamily: 'default',
    });
    expect(res.json.bullets.map((b: { factId: string }) => b.factId)).toEqual(['f-linux', 'f-tf']);
    expect(res.json.bullets[0]).toMatchObject({
      versionId: 'f-linux-v1',
      answers: { skill: 'Linux', level: 'must' },
    });
    expect((await c.get(`/api/jobs/${jobId}/draft`)).json).toMatchObject({
      id: res.json.id,
      text: EXPECTED_TEXT,
    });
  });

  it('a second compose supersedes the first, and the audit trail holds ids and counts, never text', async () => {
    const { c, jobId } = await ready();
    const first = (await compose(c, jobId)).json;
    const second = (await compose(c, jobId)).json;
    expect(second.id).not.toBe(first.id);
    expect((await c.get(`/api/jobs/${jobId}/draft`)).json.id).toBe(second.id);
    expect(row(c, first.id)?.superseded).toBe(1);
    expect(row(c, second.id)?.superseded).toBe(0);
    const audit = c.db.sqlite
      .prepare("SELECT detail_json AS d FROM audit_log WHERE action = 'tailor.compose'")
      .all() as { d: string }[];
    expect(audit).toHaveLength(2);
    for (const a of audit) {
      expect(a.d).not.toContain('Ran Linux');
      expect(a.d).not.toContain(WHY);
    }
  });

  it('refuses a blank owner paragraph with a 422 that names the slot, and stores nothing', async () => {
    const { c, jobId } = await ready();
    const res = await compose(c, jobId, { whyCompany: '   ' });
    expect(res).toMatchObject({ status: 422, json: { code: 'owner_input_empty', slot: 'why_company' } });
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM tailor_drafts').get()).toEqual({ n: 0 });
  });

  it('refuses a draft whose text contains a banned phrase (422)', async () => {
    const { c, jobId } = await ready();
    await c.put('/api/tailor/settings', {
      bannedPhrases: ['happy to talk'],
      baselineFactIds: [],
      maxBullets: 4,
    });
    const res = await compose(c, jobId);
    expect(res).toMatchObject({ status: 422, json: { code: 'banned_phrase', phrase: 'happy to talk' } });
  });

  it('refuses with 409 when the owner has no default template yet', async () => {
    const c = await makeClient();
    await seedBank(c);
    const jobId = await seedJob(c);
    expect(await compose(c, jobId)).toMatchObject({ status: 409, json: { code: 'TEMPLATE_MISSING' } });
  });

  it('uses the role family template for a customer-facing job, and falls back to the default otherwise', async () => {
    const { c, jobId } = await ready();
    await c.put('/api/tailor/templates', {
      family: 'customer_facing',
      text: 'Hello {{company}}.\n- {{bullets}}\n{{closing}}',
    });
    c.db.sqlite.prepare("UPDATE jobs SET role_family = 'customer_facing' WHERE id = ?").run(jobId);
    const cf = (await compose(c, jobId)).json;
    expect(cf).toMatchObject({ templateFamily: 'customer_facing', templateVersion: 1 });
    expect(cf.text.startsWith('Hello Example Co.\n- Ran Linux servers')).toBe(true);
    c.db.sqlite.prepare("UPDATE jobs SET role_family = 'platform' WHERE id = ?").run(jobId);
    expect((await compose(c, jobId)).json).toMatchObject({ templateFamily: 'default' });
  });

  it('a retired baseline fact is skipped, so it does not stop every compose', async () => {
    const { c, jobId } = await ready();
    await seedFact(c, 'f-base', 'Wrote runbooks for the on-call rota', 'production', ['runbooks'], ['cover']);
    await c.put('/api/tailor/settings', { bannedPhrases: [], baselineFactIds: ['f-base'], maxBullets: 4 });
    await c.post('/api/facts/f-base/retire', { reason: 'Retired for the test' });
    const res = await compose(c, jobId);
    expect(res.status).toBe(200);
    expect(res.json.bullets.map((b: { factId: string }) => b.factId)).toEqual(['f-linux', 'f-tf']);
  });

  it('answers 404 for a missing job, a job with no draft, and approval with no draft', async () => {
    const { c, jobId } = await ready();
    expect(await compose(c, 'no-such-job')).toMatchObject({ status: 404 });
    expect((await c.get('/api/jobs/no-such-job/draft')).status).toBe(404);
    expect((await c.get(`/api/jobs/${jobId}/draft`)).status).toBe(404);
    expect((await c.post(`/api/jobs/${jobId}/draft/approve`)).status).toBe(404);
    expect((await c.post('/api/jobs/no-such-job/draft/approve')).status).toBe(404);
  });
});

describe('approval', () => {
  it('approves a draft that still checks, and approving again changes nothing', async () => {
    const { c, jobId } = await ready();
    const d = (await compose(c, jobId)).json;
    const res = await c.post(`/api/jobs/${jobId}/draft/approve`);
    expect(res).toMatchObject({ status: 200, json: { id: d.id, status: 'approved' } });
    expect(res.json.approvedAt).toEqual(expect.any(String));
    const again = await c.post(`/api/jobs/${jobId}/draft/approve`);
    expect(again).toMatchObject({
      status: 200,
      json: { status: 'approved', approvedAt: res.json.approvedAt },
    });
    const audit = c.db.sqlite
      .prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'tailor.approve'")
      .get();
    expect(audit).toEqual({ n: 1 });
  });

  it('a cited fact that gained a new version after compose blocks approval (409), and the draft stays a draft', async () => {
    const { c, jobId } = await ready();
    await compose(c, jobId);
    c.db.sqlite
      .prepare(
        `INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
         VALUES ('f-linux-v2', 'f-linux', 2, 'Ran Linux servers for a staging stack', '["linux"]', 'production', 'verified', '["scoring","cover"]')`,
      )
      .run();
    const res = await c.post(`/api/jobs/${jobId}/draft/approve`);
    expect(res).toMatchObject({
      status: 409,
      json: { code: 'fact_superseded', factId: 'f-linux', versionId: 'f-linux-v1' },
    });
    expect((await c.get(`/api/jobs/${jobId}/draft`)).json.status).toBe('draft');
  });

  it('a cited fact that was retired blocks approval (409)', async () => {
    const { c, jobId } = await ready();
    await compose(c, jobId);
    await c.post('/api/facts/f-tf/retire', { reason: 'Retired for the test' });
    expect(await c.post(`/api/jobs/${jobId}/draft/approve`)).toMatchObject({
      status: 409,
      json: { code: 'fact_retired', factId: 'f-tf' },
    });
  });

  it('a phrase banned after compose blocks approval and marking sent (409)', async () => {
    const { c, jobId } = await ready();
    await compose(c, jobId);
    await c.post(`/api/jobs/${jobId}/draft/approve`);
    await c.put('/api/tailor/settings', {
      bannedPhrases: ['STAGING   stack'],
      baselineFactIds: [],
      maxBullets: 4,
    });
    expect(await c.patch('/api/tracker', { jobId, stage: 'applied' })).toMatchObject({
      status: 409,
      json: { code: 'banned_phrase' },
    });
    expect((await c.get(`/api/jobs/${jobId}/draft`)).json.status).toBe('approved');

    const second = await seedJob(c);
    await c.put('/api/tailor/settings', { bannedPhrases: [], baselineFactIds: [], maxBullets: 4 });
    await compose(c, second);
    await c.put('/api/tailor/settings', {
      bannedPhrases: ['staging stack'],
      baselineFactIds: [],
      maxBullets: 4,
    });
    expect(await c.post(`/api/jobs/${second}/draft/approve`)).toMatchObject({
      status: 409,
      json: { code: 'banned_phrase' },
    });
  });

  // The fact_versions table is append-only (a trigger refuses UPDATE). These cases drop that
  // trigger for one test to simulate a row changed out of band, which the re-check must catch.
  it.each([
    [
      'a statement edited in D1',
      "UPDATE fact_versions SET statement = 'Ran Linux servers' WHERE id = 'f-linux-v1'",
      'fact_statement_changed',
    ],
    [
      'a fact that is no longer verified',
      "UPDATE fact_versions SET status = 'draft' WHERE id = 'f-linux-v1'",
      'fact_not_verified',
    ],
    [
      'a fact no longer allowed in a cover note',
      "UPDATE fact_versions SET allowed_uses_json = '[\"scoring\"]' WHERE id = 'f-linux-v1'",
      'fact_use_not_allowed',
    ],
  ])('refuses approval on %s', async (_label, tamper, code) => {
    const { c, jobId } = await ready();
    await compose(c, jobId);
    c.db.sqlite.exec('DROP TRIGGER trg_fact_versions_no_update');
    c.db.sqlite.exec(tamper);
    const res = await c.post(`/api/jobs/${jobId}/draft/approve`);
    expect(res).toMatchObject({ status: 409, json: { code } });
    expect((await c.get(`/api/jobs/${jobId}/draft`)).json.status).toBe('draft');
  });

  it('refuses approval once the application is marked sent, and a frozen draft cannot be approved again', async () => {
    const { c, jobId } = await ready();
    await compose(c, jobId);
    await c.patch('/api/tracker', { jobId, stage: 'applied' });
    expect(await c.post(`/api/jobs/${jobId}/draft/approve`)).toMatchObject({
      status: 409,
      json: { code: 'ALREADY_SENT' },
    });

    const second = await seedJob(c);
    await compose(c, second);
    await c.post(`/api/jobs/${second}/draft/approve`);
    await c.patch('/api/tracker', { jobId: second, stage: 'applied' });
    expect(await c.post(`/api/jobs/${second}/draft/approve`)).toMatchObject({
      status: 409,
      json: { code: 'DRAFT_SENT' },
    });
  });
});

describe('marking sent', () => {
  it('freezes an approved draft in the same write as the stage change, and audits the freeze', async () => {
    const { c, jobId } = await ready();
    const d = (await compose(c, jobId)).json;
    await c.post(`/api/jobs/${jobId}/draft/approve`);
    const res = await c.patch('/api/tracker', { jobId, stage: 'applied' });
    expect(res.status).toBe(200);
    expect(stage(c, jobId)).toBe('applied');
    const frozen = row(c, d.id);
    expect(frozen).toMatchObject({ status: 'frozen' });
    expect(frozen?.frozen_at).toEqual(expect.any(String));
    expect(
      c.db.sqlite.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'tailor.freeze'").get(),
    ).toEqual({ n: 1 });
  });

  it('refuses the sent transition (409) when a cited fact was retired, and changes nothing', async () => {
    const { c, jobId } = await ready();
    const d = (await compose(c, jobId)).json;
    await c.post(`/api/jobs/${jobId}/draft/approve`);
    await c.post('/api/facts/f-linux/retire', { reason: 'Retired for the test' });
    const res = await c.patch('/api/tracker', { jobId, stage: 'applied' });
    expect(res).toMatchObject({ status: 409, json: { code: 'fact_retired', factId: 'f-linux' } });
    expect(stage(c, jobId)).toBe('shortlisted');
    expect(row(c, d.id)).toMatchObject({ status: 'approved', frozen_at: null });
  });

  it('refuses the sent transition (409) when a cited fact gained a new version', async () => {
    const { c, jobId } = await ready();
    await compose(c, jobId);
    await c.post(`/api/jobs/${jobId}/draft/approve`);
    c.db.sqlite
      .prepare(
        `INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
         VALUES ('f-tf-v2', 'f-tf', 2, 'Wrote Terraform modules for a staging stack', '["iac","terraform"]', 'project', 'verified', '["scoring","cover"]')`,
      )
      .run();
    expect(await c.patch('/api/tracker', { jobId, stage: 'applied' })).toMatchObject({
      status: 409,
      json: { code: 'fact_superseded' },
    });
    expect(stage(c, jobId)).toBe('shortlisted');
  });

  it('marks sent with no draft, and with an unapproved draft, which stays as it is', async () => {
    const { c, jobId } = await ready();
    expect((await c.patch('/api/tracker', { jobId, stage: 'applied' })).status).toBe(200);
    const other = await seedJob(c);
    const d = (await compose(c, other)).json;
    expect((await c.patch('/api/tracker', { jobId: other, stage: 'applied' })).status).toBe(200);
    expect(row(c, d.id)).toMatchObject({ status: 'draft', frozen_at: null });
  });

  it('a frozen draft cannot be changed, deleted or composed over', async () => {
    const { c, jobId } = await ready();
    const d = (await compose(c, jobId)).json;
    await c.post(`/api/jobs/${jobId}/draft/approve`);
    await c.patch('/api/tracker', { jobId, stage: 'applied' });
    expect(() => c.db.sqlite.exec(`UPDATE tailor_drafts SET text = 'changed' WHERE id = '${d.id}'`)).toThrow(
      /append-only/,
    );
    expect(() => c.db.sqlite.exec(`DELETE FROM tailor_drafts WHERE id = '${d.id}'`)).toThrow(/append-only/);
    expect(row(c, d.id)?.text).toBe(EXPECTED_TEXT);
    expect(await compose(c, jobId)).toMatchObject({ status: 409, json: { code: 'DRAFT_SENT' } });
  });
});

describe('roles: the operator and the widget cannot reach tailoring', () => {
  it('the operator is refused every tailoring path, and still reads the rest of /api', async () => {
    const { c, jobId } = await ready();
    await compose(c, jobId);
    const op = (method: string, path: string, body?: unknown) =>
      c.asService('operator-id.access', method, path, body);
    expect((await op('GET', '/api/tailor/templates')).status).toBe(403);
    expect((await op('GET', '/api/tailor/settings')).status).toBe(403);
    expect(
      (await op('PUT', '/api/tailor/settings', { bannedPhrases: [], baselineFactIds: [], maxBullets: 4 }))
        .status,
    ).toBe(403);
    expect((await op('GET', `/api/jobs/${jobId}/draft`)).status).toBe(403);
    expect((await op('POST', `/api/jobs/${jobId}/draft`, { whyCompany: WHY, closing: CLOSING })).status).toBe(
      403,
    );
    expect((await op('POST', `/api/jobs/${jobId}/draft/approve`)).status).toBe(403);
    expect((await op('GET', '/api/jobs')).status).toBe(200);
  });

  it('the widget is refused tailoring too', async () => {
    const { c, jobId } = await ready();
    const w = (method: string, path: string) => c.asService('widget-id.access', method, path);
    expect((await w('GET', '/api/tailor/settings')).status).toBe(403);
    expect((await w('GET', `/api/jobs/${jobId}/draft`)).status).toBe(403);
    expect((await w('GET', '/api/today')).status).toBe(200);
  });
});

describe('interview prep', () => {
  it('returns each requirement with the facts to talk about, and writes nothing', async () => {
    const { c, jobId } = await ready();
    const before = c.db.sqlite.prepare('SELECT count(*) AS n FROM audit_log').get();
    const res = await c.get(`/api/jobs/${jobId}/prep`);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      company: 'Example Co',
      title: 'Platform Engineer',
      counts: { talk: 2, near: 0, prepare: 0 },
    });
    expect(res.json.items[0]).toEqual({
      skill: 'Linux',
      level: 'must',
      quote: 'Linux administration',
      state: 'talk',
      why: null,
      facts: [
        { factId: 'f-linux', versionId: 'f-linux-v1', statement: 'Ran Linux servers for a staging stack' },
      ],
    });
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM audit_log').get()).toEqual(before);
  });

  it('is a 404 for an unknown job and owner only', async () => {
    const { c, jobId } = await ready();
    expect((await c.get('/api/jobs/nope/prep')).status).toBe(404);
    expect((await c.asService('operator-id.access', 'GET', `/api/jobs/${jobId}/prep`)).status).toBe(403);
    expect((await c.asService('widget-id.access', 'GET', `/api/jobs/${jobId}/prep`)).status).toBe(403);
  });

  it('drops a fact once it is retired', async () => {
    const { c, jobId } = await ready();
    await c.post('/api/facts/f-linux/retire', { reason: 'Retired for the test' });
    const res = await c.get(`/api/jobs/${jobId}/prep`);
    expect(res.json.items[0]).toMatchObject({ state: 'prepare', facts: [] });
  });
});
