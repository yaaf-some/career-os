import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeD1 } from './d1';
import type { Env } from '../src/env';
import { AUDIT_FORMAT, MAX_DAYS_PER_RUN, objectKey, runAuditExport, sha256Hex, verifyAuditChain } from '../src/audit/export';

/** An R2 bucket in memory, with the lock's rule: a key once written is never written again. */
class FakeR2 {
  readonly objects = new Map<string, { body: string; customMetadata: Record<string, string> }>();
  puts = 0;

  async head(key: string) {
    const o = this.objects.get(key);
    return o ? { key, customMetadata: o.customMetadata } : null;
  }

  async get(key: string) {
    const o = this.objects.get(key);
    return o ? { key, customMetadata: o.customMetadata, text: async () => o.body } : null;
  }

  async put(key: string, body: string, opts: { customMetadata: Record<string, string> }) {
    if (this.objects.has(key)) throw new Error('ObjectLockedByBucketPolicy');
    this.puts++;
    this.objects.set(key, { body, customMetadata: opts.customMetadata });
    return { key };
  }
}

function setup(withBucket = true) {
  const d1 = new FakeD1();
  const r2 = new FakeR2();
  const env = { DB: d1.asD1(), ...(withBucket ? { AUDIT_ARCHIVE: r2 } : {}) } as unknown as Env;
  const insert = d1.sqlite.prepare('INSERT INTO audit_log (id, actor, action, target, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  return { d1, r2, env, insert };
}

const at = (iso: string) => new Date(iso);

describe('the daily audit export', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('writes each closed day once, oldest first, with a header that names the previous hash', async () => {
    const { r2, env, insert, d1 } = setup();
    insert.run('b', 'owner', 'job.triage', 'j1', '{"to":"keep"}', '2026-12-09T10:00:00.000Z');
    insert.run('a', 'owner', 'job.add', 'j1', null, '2026-12-09T09:00:00.000Z');
    insert.run('c', 'operator', 'extract.operator', 'j2', null, '2026-12-10T23:59:59.999Z');
    insert.run('d', 'owner', 'job.add', 'j3', null, '2026-12-11T00:10:00.000Z');

    const out = await runAuditExport(env, at('2026-12-11T00:30:00.000Z'));
    expect(out).toEqual({ exported: ['2026-12-09', '2026-12-10'], stoppedFor: null });

    const first = r2.objects.get(objectKey('2026-12-09'))!.body.trim().split('\n');
    expect(JSON.parse(first[0]!)).toEqual({ format: AUDIT_FORMAT, day: '2026-12-09', prev: null, rows: 2 });
    expect(first.slice(1).map((l) => JSON.parse(l).id)).toEqual(['a', 'b']);

    const firstHash = await sha256Hex(r2.objects.get(objectKey('2026-12-09'))!.body);
    const second = r2.objects.get(objectKey('2026-12-10'))!;
    expect(JSON.parse(second.body.split('\n')[0]!)).toMatchObject({ day: '2026-12-10', prev: firstHash, rows: 1 });
    expect(second.customMetadata).toEqual({ sha256: await sha256Hex(second.body), prev: firstHash });
    // Today is not closed, so its row waits for tomorrow's run.
    expect(r2.objects.has(objectKey('2026-12-11'))).toBe(false);
    expect(d1.sqlite.prepare('SELECT day, rows, prev_sha256 IS NULL AS first FROM audit_exports ORDER BY day').all()).toEqual([
      { day: '2026-12-09', rows: 2, first: 1 },
      { day: '2026-12-10', rows: 1, first: 0 },
    ]);
  });

  it('continues the chain the next night, and gives an empty day its own file so there is no gap', async () => {
    const { r2, env, insert } = setup();
    insert.run('a', 'owner', 'job.add', 'j1', null, '2026-12-09T09:00:00.000Z');
    await runAuditExport(env, at('2026-12-10T00:30:00.000Z'));
    const out = await runAuditExport(env, at('2026-12-12T00:30:00.000Z'));
    expect(out.exported).toEqual(['2026-12-10', '2026-12-11']);
    expect(JSON.parse(r2.objects.get(objectKey('2026-12-11'))!.body.split('\n')[0]!)).toMatchObject({ rows: 0 });
    expect(await verifyAuditChain(env)).toEqual({ checked: 3, ok: true, brokenAt: null });
  });

  it('does nothing a second time the same night', async () => {
    const { r2, env, insert } = setup();
    insert.run('a', 'owner', 'job.add', 'j1', null, '2026-12-09T09:00:00.000Z');
    await runAuditExport(env, at('2026-12-10T00:30:00.000Z'));
    expect(await runAuditExport(env, at('2026-12-10T00:31:00.000Z'))).toEqual({ exported: [], stoppedFor: null });
    expect(r2.puts).toBe(1);
  });

  it(`catches up at most ${MAX_DAYS_PER_RUN} days a night`, async () => {
    const { env, insert } = setup();
    insert.run('a', 'owner', 'job.add', 'j1', null, '2026-11-01T09:00:00.000Z');
    const out = await runAuditExport(env, at('2026-12-11T00:30:00.000Z'));
    expect(out.exported).toHaveLength(MAX_DAYS_PER_RUN);
    expect(out.exported[0]).toBe('2026-11-01');
  });

  it('records a file an earlier run wrote but did not record, without writing it again', async () => {
    const { r2, env, insert, d1 } = setup();
    insert.run('a', 'owner', 'job.add', 'j1', null, '2026-12-09T09:00:00.000Z');
    await runAuditExport(env, at('2026-12-10T00:30:00.000Z'));
    d1.sqlite.exec('DELETE FROM audit_exports');
    expect(await runAuditExport(env, at('2026-12-10T00:30:00.000Z'))).toEqual({ exported: ['2026-12-09'], stoppedFor: null });
    expect(r2.puts).toBe(1);
  });

  it('stops, and logs only the day, when a row of an exported day was changed afterwards', async () => {
    const { env, insert, d1 } = setup();
    insert.run('a', 'owner', 'job.add', 'j1', null, '2026-12-09T09:00:00.000Z');
    await runAuditExport(env, at('2026-12-10T00:30:00.000Z'));
    d1.sqlite.exec("UPDATE audit_log SET action = 'job.remove'");
    d1.sqlite.exec('DELETE FROM audit_exports');
    expect(await runAuditExport(env, at('2026-12-10T00:30:00.000Z'))).toEqual({ exported: [], stoppedFor: 'chain_mismatch' });
    const logged = (console.log as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(logged).toContain(JSON.stringify({ event: 'audit_chain_mismatch', day: '2026-12-09' }));
  });

  it('stops before extending a chain whose last file no longer matches its hash', async () => {
    const { r2, env, insert } = setup();
    insert.run('a', 'owner', 'job.add', 'j1', null, '2026-12-09T09:00:00.000Z');
    await runAuditExport(env, at('2026-12-10T00:30:00.000Z'));
    r2.objects.get(objectKey('2026-12-09'))!.body += '{"id":"forged"}\n';
    expect(await runAuditExport(env, at('2026-12-12T00:30:00.000Z'))).toEqual({ exported: [], stoppedFor: 'chain_mismatch' });
    expect(await verifyAuditChain(env)).toEqual({ checked: 1, ok: false, brokenAt: '2026-12-09' });
  });

  it('skips the export when the Worker has no bucket bound', async () => {
    const { env, insert } = setup(false);
    insert.run('a', 'owner', 'job.add', 'j1', null, '2026-12-09T09:00:00.000Z');
    expect(await runAuditExport(env, at('2026-12-10T00:30:00.000Z'))).toEqual({ exported: [], stoppedFor: 'no_bucket' });
    expect(await verifyAuditChain(env)).toEqual({ checked: 0, ok: false, brokenAt: null });
  });

  it('exports nothing before the first audit row exists', async () => {
    const { env } = setup();
    expect(await runAuditExport(env, at('2026-12-10T00:30:00.000Z'))).toEqual({ exported: [], stoppedFor: null });
  });
});
