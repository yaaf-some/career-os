import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { CSP } from '../worker/src/csp';

// Where `npm run dev` sends API calls: the local Worker (`wrangler dev`).
const apiTarget = process.env.CAREER_OS_API_PROXY ?? 'http://127.0.0.1:8787';
const proxy = { target: apiTarget, changeOrigin: false };

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: { '/api': proxy, '/healthz': proxy },
  },
  // The e2e suite runs against `vite preview` (playwright.config.ts). Serving it under the
  // production CSP means a violation shows as a console error, which fails every test.
  preview: {
    headers: { 'Content-Security-Policy': CSP },
  },
});
