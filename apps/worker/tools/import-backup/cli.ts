/**
 * Usage (from worker/):
 *   node tools/import-backup/cli.ts <backup.db> <output.sql>
 *
 * Opens the backup READ-ONLY, writes SQL for D1, prints counts only (never values).
 * The output holds personal data, so it refuses to write inside a git repository.
 * Load it in chunks with `cf d1 query <database-id>` (docs/runbooks/import.md), after a restore
 * point (`cf d1 time-travel get-bookmark <database-id>`), then delete the file.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { generate } from './lib.ts';

function insideGitRepo(path: string): boolean {
  let dir = dirname(resolve(path));
  for (;;) {
    if (existsSync(resolve(dir, '.git'))) return true;
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

const [src, out] = process.argv.slice(2);
if (!src || !out) {
  console.error('usage: node tools/import-backup/cli.ts <backup.db> <output.sql>');
  process.exit(2);
}
if (!existsSync(src)) {
  console.error('backup file not found');
  process.exit(2);
}
if (insideGitRepo(out)) {
  console.error('refusing to write personal data inside a git repository; choose a path outside it');
  process.exit(2);
}

const db = new DatabaseSync(src, { readOnly: true });
try {
  const { sql, report } = generate(db);
  writeFileSync(out, sql, { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
} finally {
  db.close();
}
