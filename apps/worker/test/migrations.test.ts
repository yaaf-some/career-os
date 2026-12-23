import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, '../migrations');
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort();

function migrated() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of files) db.exec(readFileSync(join(dir, f), 'utf8'));
  return db;
}

describe('D1 migrations', () => {
  it('have unique, strictly increasing four-digit prefixes', () => {
    // Gaps are allowed: 0006 is reserved for a branch that is not merged yet, and a
    // migration number must never be reused once it has shipped.
    const prefixes = files.map((f) => Number(f.slice(0, 4)));
    expect(files.every((f) => /^\d{4}_/.test(f))).toBe(true);
    prefixes.forEach((n, i) => {
      expect(n).toBeGreaterThan(i === 0 ? 0 : (prefixes[i - 1] as number));
    });
  });

  it('apply cleanly to an empty database', () => {
    const tables = migrated()
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['jobs', 'applications', 'sources', 'audit_log']));
  });

  it('enforce constraints and cascades', () => {
    const db = migrated();
    db.exec(
      "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('j1','k1','https://example.com/1','Acme','Engineer','manual')",
    );
    db.exec("INSERT INTO applications (id, job_id) VALUES ('a1','j1')");
    expect(() =>
      db.exec(
        "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('j2','k1','https://example.com/2','Acme','Eng','manual')",
      ),
    ).toThrow();
    expect(() =>
      db.exec("INSERT INTO applications (id, job_id, stage) VALUES ('a2','j1','bogus')"),
    ).toThrow();
    db.exec("DELETE FROM jobs WHERE id = 'j1'");
    expect(db.prepare('SELECT count(*) AS n FROM applications').get()).toEqual({ n: 0 });
  });
});

describe('migrating a database that already holds data (the drill, ADR-024 rule 6)', () => {
  it('keeps every existing row and gives it the new defaults', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec(readFileSync(join(dir, files[0] as string), 'utf8'));
    db.exec(
      "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('j1','k1','https://example.com/1','Acme','Engineer','manual')",
    );
    db.exec("INSERT INTO applications (id, job_id) VALUES ('a1','j1')");
    for (const f of files.slice(1)) db.exec(readFileSync(join(dir, f), 'utf8'));
    expect(db.prepare('SELECT id, title, state, role_family FROM jobs').all()).toEqual([
      { id: 'j1', title: 'Engineer', state: 'open', role_family: null },
    ]);
    expect(db.prepare('SELECT count(*) AS n FROM applications').get()).toEqual({ n: 1 });
  });
});

describe('ADR-024 data model', () => {
  const job =
    "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('j1','k1','https://example.com/1','Acme','Engineer','manual')";
  const cfg = "INSERT INTO config_versions (id, config_hash, body) VALUES ('c1','h1','{}')";
  const fit = (extra: string) =>
    `INSERT INTO fit_results (id, job_id, facts_hash, config_hash, engine_version, verdict, ${extra}`;

  it('keeps existing jobs valid and adds the new job columns with safe defaults', () => {
    const db = migrated();
    db.exec(job);
    expect(db.prepare('SELECT state, role_family, content_hash FROM jobs').get()).toEqual({
      state: 'open',
      role_family: null,
      content_hash: null,
    });
    expect(() => db.exec("UPDATE jobs SET role_family = 'bogus'")).toThrow();
    expect(() => db.exec("UPDATE jobs SET state = 'bogus'")).toThrow();
  });

  it('fit_results: a drop names its rule and has no score; a score has a score and no rule', () => {
    const db = migrated();
    db.exec(job);
    db.exec(cfg);
    db.exec(fit("primary_rule) VALUES ('r1','j1','f','h1',1,'drop','pay')"));
    db.exec(fit("score) VALUES ('r2','j1','f','h1',1,'score',8845)"));
    expect(() => db.exec(fit("score) VALUES ('r3','j1','f','h1',1,'drop',100)"))).toThrow();
    expect(() => db.exec(fit("primary_rule) VALUES ('r4','j1','f','h1',1,'drop',NULL)"))).toThrow();
    expect(() => db.exec(fit("primary_rule) VALUES ('r5','j1','f','h1',1,'score','pay')"))).toThrow();
    expect(() => db.exec(fit("score) VALUES ('r6','j1','f','h1',1,'score',10001)"))).toThrow();
  });

  it('fit_results is append-only and refers to a real config version', () => {
    const db = migrated();
    db.exec(job);
    db.exec(cfg);
    db.exec(fit("score) VALUES ('r1','j1','f','h1',1,'score',5000)"));
    expect(() => db.exec('UPDATE fit_results SET score = 9000')).toThrow(/append-only/);
    expect(() => db.exec(fit("score) VALUES ('r2','j1','f','missing',1,'score',5000)"))).toThrow();
  });

  it('job_current_fit returns the newest result per job', () => {
    const db = migrated();
    db.exec(job);
    db.exec(cfg);
    db.exec(fit("score, created_at) VALUES ('r1','j1','f','h1',1,'score',1000,'2026-12-01T00:00:00.000Z')"));
    db.exec(fit("score, created_at) VALUES ('r2','j1','f','h1',1,'score',2000,'2026-12-02T00:00:00.000Z')"));
    expect(db.prepare('SELECT id, score FROM job_current_fit').all()).toEqual([{ id: 'r2', score: 2000 }]);
  });

  it('deleting a job removes its signals and fit results', () => {
    const db = migrated();
    db.exec(job);
    db.exec(cfg);
    db.exec(
      "INSERT INTO job_signals (job_id, kind, phrase, char_offset, engine_version) VALUES ('j1','runbooks','maintain runbooks',10,1)",
    );
    db.exec(fit("score) VALUES ('r1','j1','f','h1',1,'score',5000)"));
    db.exec("DELETE FROM jobs WHERE id = 'j1'");
    expect(db.prepare('SELECT count(*) AS n FROM job_signals').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT count(*) AS n FROM fit_results').get()).toEqual({ n: 0 });
  });

  it('fact_versions is append-only, versioned, and a retirement needs a reason', () => {
    const db = migrated();
    db.exec("INSERT INTO facts (id) VALUES ('f1')");
    const v = (n: number, extra = '') =>
      `INSERT INTO fact_versions (id, fact_id, version, statement, kind, status${extra ? ', ' + extra.split('|')[0] : ''}) VALUES ('v${n}','f1',${n},'Ran a lab','lab','verified'${extra ? ', ' + extra.split('|')[1] : ''})`;
    db.exec(v(1));
    db.exec(v(2));
    expect(() => db.exec(v(2))).toThrow();
    expect(() => db.exec("UPDATE fact_versions SET statement = 'x'")).toThrow(/append-only/);
    expect(() => db.exec(v(3, 'retired|1'))).toThrow();
    db.exec(v(3, "retired, retired_reason|1, 'superseded by a verified fact'"));
    expect(db.prepare('SELECT version FROM facts_current').all()).toEqual([{ version: 3 }]);
  });

  it('fact status and kind are constrained', () => {
    const db = migrated();
    db.exec("INSERT INTO facts (id) VALUES ('f1')");
    expect(() =>
      db.exec(
        "INSERT INTO fact_versions (id, fact_id, version, statement, kind, status) VALUES ('v1','f1',1,'x','lab','maybe')",
      ),
    ).toThrow();
    expect(() =>
      db.exec(
        "INSERT INTO fact_versions (id, fact_id, version, statement, kind, status) VALUES ('v1','f1',1,'x','hobby','verified')",
      ),
    ).toThrow();
  });

  it('open_questions: an answer and its date come together', () => {
    const db = migrated();
    db.exec("INSERT INTO open_questions (id, question) VALUES ('q1','Which cloud?')");
    expect(() => db.exec("UPDATE open_questions SET answer = 'AWS'")).toThrow();
    db.exec("UPDATE open_questions SET answer = 'AWS', answered_at = '2026-12-09T00:00:00.000Z'");
  });

  it('document_versions is append-only and numbered per document', () => {
    const db = migrated();
    db.exec("INSERT INTO documents (id, kind) VALUES ('d1','resume')");
    const dv = (id: string, n: number) =>
      `INSERT INTO document_versions (id, document_id, version, r2_key, content_hash) VALUES ('${id}','d1',${n},'docs/d1/${n}','hash${n}')`;
    db.exec(dv('a', 1));
    expect(() => db.exec(dv('b', 1))).toThrow();
    expect(() => db.exec("UPDATE document_versions SET r2_key = 'x'")).toThrow(/append-only/);
    expect(() => db.exec("INSERT INTO documents (id, kind, state) VALUES ('d2','resume','bogus')")).toThrow();
  });

  it('company names are unique regardless of case', () => {
    const db = migrated();
    db.exec("INSERT INTO companies (id, name) VALUES ('c1','Acme')");
    expect(() => db.exec("INSERT INTO companies (id, name) VALUES ('c2','ACME')")).toThrow();
  });

  it('a source ships disabled, and a forbidden source can never be enabled', () => {
    const db = migrated();
    db.exec("INSERT INTO source_policy (id, provider) VALUES ('s1','example')");
    expect(db.prepare('SELECT enabled, terms_status, bulk_storage_allowed FROM source_policy').get()).toEqual(
      {
        enabled: 0,
        terms_status: 'unclear',
        bulk_storage_allowed: 0,
      },
    );
    expect(() =>
      db.exec(
        "INSERT INTO source_policy (id, provider, enabled, terms_status) VALUES ('s2','other',1,'forbidden')",
      ),
    ).toThrow();
    expect(() => db.exec("INSERT INTO source_policy (id, provider) VALUES ('s3','example')")).toThrow();
  });

  it('fetch_tasks start queued; usage_daily keeps one row per day and metric', () => {
    const db = migrated();
    db.exec("INSERT INTO fetch_tasks (id, kind) VALUES ('t1','feed')");
    expect(db.prepare('SELECT state, attempts FROM fetch_tasks').get()).toEqual({
      state: 'queued',
      attempts: 0,
    });
    expect(() => db.exec("UPDATE fetch_tasks SET state = 'bogus'")).toThrow();
    db.exec("INSERT INTO usage_daily (day, metric, value) VALUES ('2026-12-09','requests',3)");
    expect(() =>
      db.exec("INSERT INTO usage_daily (day, metric, value) VALUES ('2026-12-09','requests',4)"),
    ).toThrow();
    expect(() =>
      db.exec("INSERT INTO usage_daily (day, metric, value) VALUES ('2026-12-09','rows',-1)"),
    ).toThrow();
  });
});

describe('sea_chest_finds migration (0022)', () => {
  it('defaults to sealed, allows all five states, rejects bogus states, and cascades deletes', () => {
    const db = migrated();
    for (let i = 0; i < 6; i++) {
      db.exec(
        `INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('cj${i}','ck${i}','https://example.com/c${i}','Acme','Eng','manual')`,
      );
    }
    db.exec("INSERT INTO sea_chest_finds (job_id) VALUES ('cj0')");
    expect(db.prepare("SELECT state FROM sea_chest_finds WHERE job_id = 'cj0'").get()).toEqual({
      state: 'sealed',
    });
    for (const [i, state] of ['sealed', 'opened', 'chased', 'kept', 'thrown_back'].entries()) {
      db.exec(`INSERT INTO sea_chest_finds (job_id, state) VALUES ('cj${i + 1}', '${state}')`);
    }
    expect(() => db.exec("UPDATE sea_chest_finds SET state = 'bogus' WHERE job_id = 'cj0'")).toThrow();
    expect(db.prepare('SELECT count(*) AS n FROM sea_chest_finds').get()).toEqual({ n: 6 });

    db.exec("DELETE FROM jobs WHERE id = 'cj0'");
    expect(db.prepare('SELECT count(*) AS n FROM sea_chest_finds').get()).toEqual({ n: 5 });
  });
});
