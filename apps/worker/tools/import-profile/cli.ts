/**
 * Usage (from worker/):
 *   node tools/import-profile/cli.ts <career-folder> <output.sql>
 *
 * Reads <career-folder>/profile/skills.yml and targeting.yml, writes SQL for D1 (the
 * fact bank and the scoring config), and prints counts only, never values. The output
 * holds personal data, so it refuses to write inside a git repository.
 * Take a restore point first (D1 time travel), load the file, then delete it.
 * Runbook: docs/runbooks/import.md, "The profile".
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { generateProfileSql } from './lib.ts';

function insideGitRepo(path: string): boolean {
  let dir = dirname(resolve(path));
  for (;;) {
    if (existsSync(resolve(dir, '.git'))) return true;
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

const [folder, out] = process.argv.slice(2);
if (!folder || !out) {
  console.error('usage: node tools/import-profile/cli.ts <career-folder> <output.sql>');
  process.exit(2);
}
const skillsPath = join(folder, 'profile', 'skills.yml');
const targetingPath = join(folder, 'profile', 'targeting.yml');
if (!existsSync(skillsPath) || !existsSync(targetingPath)) {
  console.error('profile/skills.yml or profile/targeting.yml not found in that folder');
  process.exit(2);
}
if (insideGitRepo(out)) {
  console.error('refusing to write personal data inside a git repository; choose a path outside it');
  process.exit(2);
}

try {
  const { sql, report } = generateProfileSql(
    parse(readFileSync(skillsPath, 'utf8')),
    parse(readFileSync(targetingPath, 'utf8')),
  );
  writeFileSync(out, sql, { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
} catch (err) {
  // A schema error names the field, never its value.
  console.error(err instanceof Error ? err.message.slice(0, 2000) : 'import failed');
  process.exit(1);
}
