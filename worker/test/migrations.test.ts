import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, '../migrations');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

function migrated() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of files) db.exec(readFileSync(join(dir, f), 'utf8'));
  return db;
}

describe('D1 migrations', () => {
  it('are numbered sequentially with no gaps', () => {
    files.forEach((f, i) => expect(f.startsWith(String(i + 1).padStart(4, '0') + '_')).toBe(true));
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
    db.exec("INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('j1','k1','https://example.com/1','Acme','Engineer','manual')");
    db.exec("INSERT INTO applications (id, job_id) VALUES ('a1','j1')");
    expect(() => db.exec("INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('j2','k1','https://example.com/2','Acme','Eng','manual')")).toThrow();
    expect(() => db.exec("INSERT INTO applications (id, job_id, stage) VALUES ('a2','j1','bogus')")).toThrow();
    db.exec("DELETE FROM jobs WHERE id = 'j1'");
    expect(db.prepare('SELECT count(*) AS n FROM applications').get()).toEqual({ n: 0 });
  });
});
