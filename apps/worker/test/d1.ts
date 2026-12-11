import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/**
 * A just-enough D1 double over Node's built-in SQLite, so route tests run the real
 * migration SQL. Batches are transactional, like D1's. It is not a full D1 emulator:
 * the Workers runtime is exercised by `wrangler deploy --dry-run` and the post-deploy smoke test.
 */
class Statement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    readonly params: SQLInputValue[] = [],
  ) {}

  bind(...values: unknown[]): Statement {
    return new Statement(this.db, this.sql, values as SQLInputValue[]);
  }

  private get returnsRows(): boolean {
    return /^\s*(SELECT|WITH)\b/i.test(this.sql);
  }

  execute(): { results: unknown[]; meta: { changes: number; last_row_id: number } } {
    const stmt = this.db.prepare(this.sql);
    if (this.returnsRows) {
      return { results: stmt.all(...this.params), meta: { changes: 0, last_row_id: 0 } };
    }
    const r = stmt.run(...this.params);
    return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  async first<T = unknown>(): Promise<T | null> {
    return (this.execute().results[0] as T | undefined) ?? null;
  }

  async all<T = unknown>() {
    const { results, meta } = this.execute();
    return { results: results as T[], success: true, meta };
  }

  async run() {
    const { meta } = this.execute();
    return { results: [], success: true, meta };
  }
}

export class FakeD1 {
  readonly sqlite = new DatabaseSync(':memory:');

  constructor() {
    this.sqlite.exec('PRAGMA foreign_keys = ON');
    const dir = join(import.meta.dirname, '../migrations');
    for (const file of readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      this.sqlite.exec(readFileSync(join(dir, file), 'utf8'));
    }
  }

  prepare(sql: string): Statement {
    return new Statement(this.sqlite, sql);
  }

  async batch(statements: Statement[]) {
    this.sqlite.exec('BEGIN');
    try {
      const out = statements.map((s) => {
        const { results, meta } = s.execute();
        return { results, success: true, meta };
      });
      this.sqlite.exec('COMMIT');
      return out;
    } catch (err) {
      this.sqlite.exec('ROLLBACK');
      throw err;
    }
  }

  asD1(): D1Database {
    return this as unknown as D1Database;
  }
}
