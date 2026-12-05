import { startLocalServer } from './server.js';

let stopServer: (() => Promise<void>) | null = null;

export async function setup(): Promise<void> {
  const started = await startLocalServer();
  process.env.E2E_BASE_URL = started.url;
  stopServer = started.stop;
}

export async function teardown(): Promise<void> {
  if (stopServer) {
    await stopServer();
    stopServer = null;
  }
}
