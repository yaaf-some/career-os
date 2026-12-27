import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { supervise } from './process-group.mjs';

const dummy = `const {spawn}=require('node:child_process');const fs=require('node:fs');
const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
child.once('spawn',()=>{fs.writeFileSync(process.argv[1],String(child.pid));if(process.argv[2]==='normal'){child.once('exit',()=>process.exit(0));child.kill('SIGTERM');}else if(process.argv[2]==='signal')process.kill(process.pid,'SIGTERM');else process.exit(Number(process.argv[2]));});`;
function cleanOwnedPid(pid) {
  if (!pid) return;
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}
async function check(mode, expected) {
  const dir = mkdtempSync(join(tmpdir(), 'career-workerd-process-test-')),
    marker = join(dir, 'pid');
  let pid;
  try {
    const result = await supervise(process.execPath, ['-e', dummy, marker, mode], {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin' },
      stdio: 'ignore',
      timeoutMs: 5000,
    });
    pid = Number(readFileSync(marker, 'utf8'));
    assert(Number.isSafeInteger(pid) && pid > 0);
    assert.equal(result.exitCode, expected.exitCode);
    assert.equal(result.leakedDescendants, expected.leaked);
    if (expected.signal) assert.equal(result.signal, expected.signal);
    // PID disappears after the OS reaps the killed orphan. Check actual process, not just return status.
    let running = true;
    for (let i = 0; i < 100 && running; i++) {
      try {
        process.kill(pid, 0);
        await new Promise((r) => setTimeout(r, 20));
      } catch (e) {
        if (e.code !== 'ESRCH') throw e;
        running = false;
        pid = undefined;
      }
    }
    assert.equal(running, false, 'owned harmless descendant still running');
  } finally {
    cleanOwnedPid(pid);
    rmSync(dir, { recursive: true });
  }
}
test('normal runner reaps descendant before returning success', () =>
  check('normal', { exitCode: 0, leaked: false }));
test('crashed nonzero runner cannot orphan its descendant', () => check('7', { exitCode: 1, leaked: true }));
test('runner killed by signal cannot orphan descendant', () =>
  check('signal', { exitCode: 1, leaked: true, signal: 'SIGTERM' }));
test('zero exit with leaked descendant fails instead of green', () =>
  check('0', { exitCode: 1, leaked: true }));
