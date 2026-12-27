import { spawn } from 'node:child_process';

// Internal trusted-local supervisor. Every child starts its own Unix process group; the
// group is also stopped when the runner unexpectedly fails without handling its children.
export async function supervise(command, args, { cwd, env, stdio = 'inherit', timeoutMs = 180000 }) {
  const child = spawn(command, args, { cwd, env, stdio, detached: true });
  let interrupted = false;
  let hardStop;
  const signalGroup = (signal) => {
    if (!child.pid) return false;
    try {
      process.kill(-child.pid, signal);
      return true;
    } catch (error) {
      if (error.code === 'ESRCH') return false;
      throw error;
    }
  };
  function interrupt() {
    if (interrupted) return;
    interrupted = true;
    if (signalGroup('SIGTERM')) hardStop = setTimeout(() => signalGroup('SIGKILL'), 3000);
  }
  const watchdog = setTimeout(interrupt, timeoutMs);
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const result = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (status, signal) => resolve({ status, signal }));
    });
    // Parent exit does not prove its child processes are gone. Kill any leftover members even
    // on a zero exit; a supposedly successful runner that leaked children cannot pass.
    const leakedDescendants = signalGroup(0);
    if (leakedDescendants) signalGroup('SIGKILL');
    return {
      ...result,
      interrupted,
      leakedDescendants,
      exitCode: interrupted || leakedDescendants ? 1 : (result.status ?? 1),
    };
  } catch (error) {
    signalGroup('SIGKILL');
    throw error;
  } finally {
    clearTimeout(watchdog);
    clearTimeout(hardStop);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}
