// Test-only, non-demo SPA build. No Cloudflare plugin, bindings, deployment or live credentials.
import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { CSP } from '../../worker/src/csp.ts';

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [react()],
  define: {
    'import.meta.env.VITE_DEMO_MODE': JSON.stringify('false'),
    'import.meta.env.VITE_HAUL_TEST': JSON.stringify('true'),
    'import.meta.env.VITE_HAUL_ART': JSON.stringify('true'),
  },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  preview: { headers: { 'Content-Security-Policy': CSP } },
});
