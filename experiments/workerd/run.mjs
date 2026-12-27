// Optional trusted-local gate. Never install or download anything, or inherit auth/config env into runtime.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { supervise } from './process-group.mjs';

const args = process.argv.slice(2);
if (
  args.length !== 4 ||
  args[0] !== '--workerd' ||
  args[2] !== '--python' ||
  !isAbsolute(args[1]) ||
  !isAbsolute(args[3])
) {
  throw Error(
    'Usage: node experiments/workerd/run.mjs --workerd /absolute/verified/workerd --python /absolute/python3',
  );
}
const repo = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
const tmp = realpathSync(tmpdir());
const relativeTemp = relative(repo, tmp);
assert(relativeTemp === '..' || relativeTemp.startsWith('../'), 'temporary root must be outside checkout');
const workerd = realpathSync(args[1]);
const python = realpathSync(args[3]);
assert(statSync(workerd).isFile() && statSync(python).isFile(), 'explicit local executables required');
const scratch = mkdtempSync(join(tmp, 'career-workerd-'));
const home = join(scratch, 'home'),
  temp = join(scratch, 'tmp');
mkdirSync(home, { mode: 0o700 });
mkdirSync(temp, { mode: 0o700 });
const env = {
  PATH: '/usr/bin:/bin',
  HOME: home,
  TMPDIR: temp,
  LANG: 'C',
  TZ: 'UTC',
  XDG_CACHE_HOME: join(home, '.cache'),
};
console.log(`Synthetic-only local evidence: ${scratch}`);
const result = await supervise(
  process.execPath,
  [fileURLToPath(new URL('runner.mjs', import.meta.url)), scratch, workerd, python],
  { cwd: repo, env },
);
if (result.leakedDescendants) console.error('Workerd gate cleaned up leaked runner descendants');
process.exitCode = result.exitCode;
