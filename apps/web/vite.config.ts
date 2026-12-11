import { fileURLToPath, URL } from 'node:url';
import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { CSP } from '../worker/src/csp';

// Where split dev (`CAREER_OS_USE_PROXY=true`) sends API calls: the local Worker (`wrangler dev`).
const apiTarget = process.env.CAREER_OS_API_PROXY ?? 'http://127.0.0.1:8787';
const proxy = { target: apiTarget, changeOrigin: false };

export default defineConfig(({ command }) => {
  const useCloudflareDev =
    command === 'serve' &&
    process.env.VITE_DEMO_MODE !== 'true' &&
    process.env.CAREER_OS_USE_PROXY !== 'true';

  return {
    plugins: [
      react(),
      ...(useCloudflareDev
        ? [
            cloudflare({
              configPath: '../worker/wrangler.jsonc',
              persistState: { path: '../worker/.wrangler/state' },
              remoteBindings: false,
            }),
          ]
        : []),
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: useCloudflareDev
      ? { port: 5173 }
      : {
          port: 5173,
          proxy: { '/api': proxy, '/healthz': proxy },
        },
    // The e2e suite runs against `vite preview` (playwright.config.ts). Serving it under the
    // production CSP means a violation shows as a console error, which fails every test.
    preview: {
      headers: { 'Content-Security-Policy': CSP },
    },
  };
});
