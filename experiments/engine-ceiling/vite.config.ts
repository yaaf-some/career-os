import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const resolve = (_root: string, p: string) => fileURLToPath(new URL(p, import.meta.url));
const __dirname = '.';

// Multi-page build: one page per engine so each bundle is measured on its own.
export default defineConfig({
  base: './',
  server: { host: true, fs: { allow: [fileURLToPath(new URL('../..', import.meta.url))] } },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        three: resolve(__dirname, 'three.html'),
        babylon: resolve(__dirname, 'babylon.html'),
        lite: resolve(__dirname, 'lite.html'),
      },
    },
  },
});
