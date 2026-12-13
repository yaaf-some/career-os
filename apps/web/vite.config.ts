import { fileURLToPath, URL } from 'node:url';
import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { CSP } from '../worker/src/csp.ts';

// The Worker plugin reads ./cloudflare.config.ts (ADR-042). It runs the Worker and the SPA
// together for `pnpm dev`, and `cf build` runs it for the release build. The demo build behind
// the e2e suite (VITE_DEMO_MODE=true) answers from fixed data and stays a plain static bundle.
const withWorker = process.env.VITE_DEMO_MODE !== 'true';

export default defineConfig({
  plugins: [react(), ...(withWorker ? [cloudflare({ remoteBindings: false })] : [])],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: { port: 5173 },
  // The e2e suite runs against `vite preview` (playwright.config.ts). Serving it under the
  // production CSP means a violation shows as a console error, which fails every test.
  preview: {
    headers: { 'Content-Security-Policy': CSP },
  },
});
