import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { generate, lit } from '../tools/import-backup/lib';

// A synthetic stand-in for the Rust app's backup: same table shapes, invented rows.
function fakeBackup(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE sources (id TEXT, company TEXT, provider TEXT, careers_url TEXT, board_id TEXT, enabled INTEGER, notes TEXT, last_scanned_at TEXT, last_error TEXT, created_at TEXT, options_json TEXT);
    CREATE TABLE jobs (id TEXT, canonical_key TEXT, url TEXT, company TEXT, title TEXT, location TEXT, workplace_type TEXT, yoe_min INTEGER, salary_min INTEGER, salary_max INTEGER, salary_currency TEXT, posted_at TEXT, source_type TEXT, source_id TEXT, jd_text TEXT, triage_status TEXT, created_at TEXT, updated_at TEXT, archived_at TEXT, fit_id TEXT, fit_score REAL, fit_verdict TEXT, fit_json TEXT);
    CREATE TABLE applications (id TEXT, job_id TEXT, stage TEXT, applied_at TEXT, next_followup_at TEXT, followup_count INTEGER, notes TEXT, gmail_thread_id TEXT, linear_issue_id TEXT, updated_at TEXT);
    CREATE TABLE job_events (id TEXT, job_id TEXT, kind TEXT, from_value TEXT, to_value TEXT, created_at TEXT, fit_id TEXT);
    CREATE TABLE passkeys (id TEXT, secret TEXT);
    CREATE TABLE mail_threads (id TEXT, body TEXT);
  `);
  db.exec(`
    INSERT INTO sources VALUES ('s1','Acme','greenhouse','https://example.com/acme','acme',1,NULL,NULL,NULL,'2026-12-01T00:00:00.000Z',NULL);
    INSERT INTO jobs VALUES ('j1','k1','https://example.com/1','Acme','Platform Engineer I','Remote','remote',1,90000,110000,'USD','2026-12-01','ats_board','s1','It''s a job; "quoted" text
with a newline and a NUL' || char(0) || 'byte','shortlisted','2026-12-01T00:00:00.000Z','2026-12-02T00:00:00.000Z',NULL,'fit1',77.5,'strong','{"score":77}');
    INSERT INTO jobs VALUES ('j2','k2','https://example.com/2','Beta','SRE I',NULL,'somewhere',NULL,NULL,NULL,NULL,NULL,'weird_type',NULL,NULL,'odd_status','2026-12-03T00:00:00.000Z','2026-12-03T00:00:00.000Z',NULL,NULL,NULL,NULL,NULL);
    INSERT INTO applications VALUES ('a1','j1','applied','2026-12-04',NULL,0,'a note','THREAD-SECRET','LIN-123','2026-12-04T00:00:00.000Z');
    INSERT INTO applications VALUES ('a2','missing','applied',NULL,NULL,0,NULL,NULL,NULL,'2026-12-04T00:00:00.000Z');
    INSERT INTO job_events VALUES ('e1','j1','triage','pending_triage','shortlisted','2026-12-02T00:00:00.000Z','fit1');
    INSERT INTO job_events VALUES ('e2','missing','triage',NULL,'skipped','2026-12-02T00:00:00.000Z',NULL);
    INSERT INTO passkeys VALUES ('p1','PASSKEY-SECRET');
    INSERT INTO mail_threads VALUES ('m1','MAIL-BODY-SECRET');
  `);
  return db;
}

function d1(): DatabaseSync {
  const dir = join(import.meta.dirname, '../migrations');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of readdirSync(dir)
    .filter((x) => x.endsWith('.sql'))
    .sort()) {
    db.exec(readFileSync(join(dir, f), 'utf8'));
  }
  return db;
}

describe('import of the earlier app backup', () => {
  it('quotes values safely', () => {
    expect(lit("it's")).toBe("'it''s'");
    expect(lit(null)).toBe('NULL');
    expect(lit(5)).toBe('5');
    expect(lit('a\u0000b')).toBe("'ab'");
  });

  it('loads into the real D1 schema and keeps what it should', () => {
    const { sql, report } = generate(fakeBackup());
    const db = d1();
    db.exec(sql);
    expect(report).toMatchObject({
      sources: 1,
      jobs: 2,
      applications: 1,
      events: 1,
      skippedOrphanApplications: 1,
      skippedOrphanEvents: 1,
    });
    const j1 = db.prepare("SELECT * FROM jobs WHERE id = 'j1'").get() as Record<string, unknown>;
    // Quotes and newlines survive. Some SQLite builds cut text at an embedded NUL when reading the
    // fixture, so assert the prefix and that no NUL reaches D1 rather than the exact tail.
    expect(String(j1.jd_text)).toMatch(/^It's a job; "quoted" text\nwith a newline and a NUL/);
    expect(String(j1.jd_text)).not.toContain('\u0000');
    expect(j1.triage_status).toBe('shortlisted');
    expect(j1.content_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(j1.first_seen_at).toBe('2026-12-01T00:00:00.000Z');
    expect(db.prepare('SELECT count(*) AS n FROM applications').get()).toEqual({ n: 1 });
    expect(db.prepare('SELECT count(*) AS n FROM job_events').get()).toEqual({ n: 1 });
  });

  it('recomputes scores instead of importing them', () => {
    const db = d1();
    db.exec(generate(fakeBackup()).sql);
    expect(db.prepare('SELECT count(*) AS n FROM jobs WHERE fit_score IS NOT NULL').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT count(*) AS n FROM fit_results').get()).toEqual({ n: 0 });
  });

  it('maps unknown enum values to safe defaults and counts them', () => {
    const { report } = generate(fakeBackup());
    const db = d1();
    db.exec(generate(fakeBackup()).sql);
    expect(
      db.prepare("SELECT source_type, triage_status, workplace_type FROM jobs WHERE id = 'j2'").get(),
    ).toEqual({
      source_type: 'discovery',
      triage_status: 'pending_scoring',
      workplace_type: 'unknown',
    });
    expect(report.unknownValuesMapped).toBe(3);
  });

  it('leaves integrations, passkeys, mail and the Gmail and Linear ids behind', () => {
    const { sql } = generate(fakeBackup());
    for (const secret of ['THREAD-SECRET', 'LIN-123', 'PASSKEY-SECRET', 'MAIL-BODY-SECRET']) {
      expect(sql).not.toContain(secret);
    }
    expect(sql).not.toMatch(/passkeys|mail_threads|integration_config|gmail_thread_id|linear_issue_id/);
  });

  it('is safe to run twice', () => {
    const { sql } = generate(fakeBackup());
    const db = d1();
    db.exec(sql);
    db.exec(sql);
    expect(db.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 2 });
    expect(db.prepare('SELECT count(*) AS n FROM applications').get()).toEqual({ n: 1 });
  });

  it('keeps every statement under the D1 statement limit by trimming huge posting text', () => {
    const src = fakeBackup();
    src.prepare("UPDATE jobs SET jd_text = ? WHERE id = 'j1'").run('x'.repeat(200_000));
    const { sql, report } = generate(src);
    expect(report.truncatedPostingText).toBe(1);
    for (const line of sql.split('\n')) expect(line.length).toBeLessThan(100_000);
  });

  it('the CLI opens the backup read-only, prints counts only, and refuses to write inside a repo', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'import-test-'));
    try {
      const file = join(tmp, 'backup.db');
      const real = new DatabaseSync(file);
      real.exec(`CREATE TABLE sources (id TEXT, company TEXT, provider TEXT, careers_url TEXT, board_id TEXT, enabled INTEGER, notes TEXT, last_scanned_at TEXT, last_error TEXT, created_at TEXT, options_json TEXT);
        CREATE TABLE jobs (id TEXT, canonical_key TEXT, url TEXT, company TEXT, title TEXT, location TEXT, workplace_type TEXT, salary_min INTEGER, salary_max INTEGER, salary_currency TEXT, posted_at TEXT, source_type TEXT, source_id TEXT, jd_text TEXT, triage_status TEXT, created_at TEXT, updated_at TEXT, archived_at TEXT);
        CREATE TABLE applications (id TEXT, job_id TEXT, stage TEXT, applied_at TEXT, next_followup_at TEXT, followup_count INTEGER, notes TEXT, updated_at TEXT);
        CREATE TABLE job_events (id TEXT, job_id TEXT, kind TEXT, from_value TEXT, to_value TEXT, created_at TEXT);
        INSERT INTO jobs VALUES ('j1','k1','https://example.com/1','Acme','SECRET-TITLE',NULL,NULL,NULL,NULL,NULL,NULL,'manual',NULL,NULL,'pending_triage','2026-12-01T00:00:00.000Z','2026-12-01T00:00:00.000Z',NULL);`);
      real.close();
      const cli = join(import.meta.dirname, '../tools/import-backup/cli.ts');
      const out = join(tmp, 'out.sql');
      const stdout = execFileSync(process.execPath, [cli, file, out], { encoding: 'utf8' });
      expect(stdout).not.toContain('SECRET-TITLE');
      expect(JSON.parse(stdout).jobs).toBe(1);
      expect(readFileSync(out, 'utf8')).toContain('SECRET-TITLE');
      const bad = spawnSync(
        process.execPath,
        [cli, file, join(import.meta.dirname, 'should-not-exist.sql')],
        { encoding: 'utf8' },
      );
      expect(bad.status).toBe(2);
      expect(bad.stderr).toContain('refusing to write personal data inside a git repository');
      writeFileSync(join(tmp, 'keep'), '');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
