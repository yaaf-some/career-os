import { spawn, type ChildProcess } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const E2E_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function resolvePort(): number {
  const raw = process.env.E2E_PORT ?? '18100';
  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0 || port === 8080 || port === 8787) {
    throw new Error(`Invalid or reserved E2E_PORT: ${raw}`);
  }
  return port;
}

export function baseUrl(host: '127.0.0.1' | 'localhost' = '127.0.0.1'): string {
  return `http://${host}:${resolvePort()}`;
}

export async function waitReadyz(url: string, timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/readyz`);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}/readyz`);
}

export async function startLocalServer(port = resolvePort()): Promise<{
  url: string;
  stop: () => Promise<void>;
}> {
  const url = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn('bash', [resolve(E2E_ROOT, 'run-local.sh'), String(port)], {
    cwd: E2E_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });

  const logs: string[] = [];
  child.stdout?.on('data', (d) => logs.push(String(d)));
  child.stderr?.on('data', (d) => logs.push(String(d)));

  let exited = false;
  child.on('exit', () => {
    exited = true;
  });

  try {
    const deadline = Date.now() + 600_000;
    while (Date.now() < deadline) {
      if (exited) {
        throw new Error(`run-local.sh exited early:\n${logs.join('')}`);
      }
      try {
        const res = await fetch(`${url}/readyz`);
        if (res.ok) break;
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch (err) {
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // ignore
      }
    }
    throw err;
  }

  return {
    url,
    stop: async () => {
      if (!child.pid || exited) return;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        return;
      }
      await new Promise<void>((resolveStop) => {
        const timer = setTimeout(() => {
          try {
            if (child.pid) process.kill(-child.pid, 'SIGKILL');
          } catch {
            // ignore
          }
          resolveStop();
        }, 5000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolveStop();
        });
      });
    },
  };
}

export interface ApiResponse<T = unknown> {
  status: number;
  ok: boolean;
  headers: Headers;
  json: () => Promise<T>;
  text: () => Promise<string>;
}

/** Calls the throwaway API with `X-CareerOS-Client: e2e`. */
export async function api(
  path: string,
  init: RequestInit & { data?: unknown; base?: string } = {},
): Promise<ApiResponse> {
  const { data, base = baseUrl(), headers, ...rest } = init;
  const finalHeaders: Record<string, string> = {
    'X-CareerOS-Client': 'e2e',
    ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(headers as Record<string, string> | undefined),
  };
  const res = await fetch(`${base}${path}`, {
    ...rest,
    headers: finalHeaders,
    body: data !== undefined ? JSON.stringify(data) : rest.body,
  });
  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    json: () => res.json(),
    text: () => res.text(),
  };
}

/** Plain fetch without automatic `X-CareerOS-Client` (for CSRF / header tests). */
export async function rawFetch(
  path: string,
  init: RequestInit & { base?: string } = {},
): Promise<Response> {
  const { base = baseUrl(), ...rest } = init;
  return fetch(`${base}${path}`, rest);
}
