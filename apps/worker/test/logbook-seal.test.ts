/**
 * The web logbook's seal, run against the real routes: write the letter, write it again from changed
 * words, write the CV, approve both, mark the job sent, read what was kept, then undo. This is the exact
 * order `apps/web/src/app/world/Logbook.tsx` uses. SYNTHETIC placeholder data only (AGENTS.md rule 1).
 */
import { describe, expect, it } from 'vitest';
import { EXTRACT_ENGINE_VERSION } from '../src/extract/signals';
import { makeClient } from './api-helpers';

const COVER = 'Dear {{company}} team,\n{{why_company}}\n- {{bullets}}\n{{closing}}\nApplying for {{title}}.';
const CV = 'Sam Example\nFor {{title}} at {{company}}\nExample Org\n- {{section:recent}}';
const SERVICES = JSON.stringify({ 'widget-id.access': 'widget', 'operator-id.access': 'operator' });

async function ready() {
  const c = await makeClient({ serviceClients: SERVICES });
  for (const [id, statement, kind, tags] of [
    ['f-linux', 'Ran Linux servers for a staging stack', 'production', ['linux']],
    ['f-tf', 'Wrote Terraform modules for a staging stack', 'project', ['iac', 'terraform']],
  ] as const) {
    await c.db.prepare('INSERT INTO facts (id) VALUES (?)').bind(id).run();
    await c.db
      .prepare(
        `INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
         VALUES (?, ?, 1, ?, ?, ?, 'verified', ?)`,
      )
      .bind(`${id}-v1`, id, statement, JSON.stringify(tags), kind, JSON.stringify(['scoring', 'cover', 'cv']))
      .run();
  }
  expect((await c.put('/api/tailor/templates', { family: 'default', text: COVER })).status).toBe(200);
  expect((await c.put('/api/tailor/cv/templates', { family: 'default', text: CV })).status).toBe(200);
  expect(
    (
      await c.put('/api/tailor/cv/settings', {
        sections: [{ key: 'recent', factIds: ['f-tf', 'f-linux'], maxBullets: 2 }],
      })
    ).status,
  ).toBe(200);
  const { job } = (
    await c.post('/api/jobs', {
      url: 'https://example.com/jobs/seal',
      title: 'Platform Engineer',
      company: 'Example Co',
      addAnyway: true,
    })
  ).json;
  await c.db
    .prepare('UPDATE jobs SET jd_text = ? WHERE id = ?')
    .bind('Linux administration. Terraform.', job.id)
    .run();
  await c.post(`/api/triage/${job.id}`, { action: 'shortlist' });
  for (const [n, level, skill, quote, at] of [
    [1, 'must', 'Linux', 'Linux administration', 0],
    [2, 'nice', 'Terraform', 'Terraform', 40],
  ] as const) {
    await c.db
      .prepare(
        'INSERT INTO job_requirements (id, job_id, engine_version, level, skill, years, quote, char_offset) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
      )
      .bind(`${job.id}-r${n}`, job.id, EXTRACT_ENGINE_VERSION, level, skill, quote, at)
      .run();
  }
  return { c, jobId: job.id as string };
}

describe('the logbook seal, against the real Worker', () => {
  it('writes, writes again from changed words, approves both, marks sent, and keeps what was written', async () => {
    const { c, jobId } = await ready();

    const first = await c.post(`/api/jobs/${jobId}/draft`, {
      whyCompany: 'I like the work.',
      closing: 'Thank you.',
    });
    expect(first.status).toBe(200);
    // Change one paragraph and write again: the new words replace the unsent letter.
    const second = await c.post(`/api/jobs/${jobId}/draft`, {
      whyCompany: 'I like the team.',
      closing: 'Thank you.',
    });
    expect(second.status).toBe(200);
    expect(second.json.text).toContain('I like the team.');
    expect(second.json.text).not.toContain('I like the work.');
    const current = await c.get(`/api/jobs/${jobId}/draft`);
    expect(current.json.id).toBe(second.json.id);

    const cv = await c.post(`/api/jobs/${jobId}/cv`, {});
    expect(cv.status).toBe(200);

    // The order the page uses.
    expect((await c.post(`/api/jobs/${jobId}/draft/approve`, {})).json.status).toBe('approved');
    expect((await c.post(`/api/jobs/${jobId}/cv/approve`, {})).json.status).toBe('approved');
    const marked = await c.patch('/api/tracker', {
      jobId,
      stage: 'applied',
      nextFollowUpAt: new Date(Date.now() + 7 * 864e5).toISOString(),
    });
    expect(marked.status).toBe(200);

    // What was written is what is kept as sent.
    const keptLetter = (await c.get(`/api/jobs/${jobId}/draft`)).json;
    const keptCv = (await c.get(`/api/jobs/${jobId}/cv`)).json;
    expect(keptLetter).toMatchObject({ status: 'frozen', text: second.json.text });
    expect(keptCv).toMatchObject({ status: 'frozen', text: cv.json.text });
  });

  it('a letter that was never approved is not frozen by marking sent (the page approves first)', async () => {
    const { c, jobId } = await ready();
    await c.post(`/api/jobs/${jobId}/draft`, { whyCompany: 'Words.', closing: 'More.' });
    await c.patch('/api/tracker', { jobId, stage: 'applied' });
    expect((await c.get(`/api/jobs/${jobId}/draft`)).json.status).toBe('draft');
  });

  it('a sealed letter cannot be reopened: undoing the stage leaves it frozen, so the page offers no Undo', async () => {
    const { c, jobId } = await ready();
    await c.post(`/api/jobs/${jobId}/draft`, { whyCompany: 'Words.', closing: 'More.' });
    await c.post(`/api/jobs/${jobId}/draft/approve`, {});
    await c.patch('/api/tracker', { jobId, stage: 'applied', nextFollowUpAt: new Date().toISOString() });
    const undo = await c.patch('/api/tracker', { jobId, stage: 'shortlisted', nextFollowUpAt: null });
    expect(undo.status).toBe(200);
    expect((await c.get(`/api/jobs/${jobId}/draft`)).json.status).toBe('frozen');
    const again = await c.post(`/api/jobs/${jobId}/draft`, { whyCompany: 'New.', closing: 'More.' });
    expect(again).toMatchObject({ status: 409, json: { code: 'DRAFT_SENT' } });
    const reapprove = await c.post(`/api/jobs/${jobId}/draft/approve`, {});
    expect(reapprove).toMatchObject({ status: 409, json: { code: 'DRAFT_SENT' } });
  });

  it('a nudge: moving the next follow-up on a sent job only changes the date', async () => {
    const { c, jobId } = await ready();
    await c.patch('/api/tracker', { jobId, stage: 'applied', nextFollowUpAt: '2026-12-10T09:00:00.000Z' });
    const moved = await c.patch('/api/tracker', { jobId, nextFollowUpAt: '2026-12-21T09:00:00.000Z' });
    expect(moved.status).toBe(200);
    const row = moved.json.entries.find((e: { jobId: string }) => e.jobId === jobId);
    expect(row).toMatchObject({ stage: 'applied', nextFollowUpAt: '2026-12-21T09:00:00.000Z' });
    const back = await c.patch('/api/tracker', { jobId, nextFollowUpAt: '2026-12-10T09:00:00.000Z' });
    expect(back.json.entries.find((e: { jobId: string }) => e.jobId === jobId).nextFollowUpAt).toBe(
      '2026-12-10T09:00:00.000Z',
    );
  });
});
