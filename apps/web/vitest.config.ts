import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    pool: 'vmThreads',
    include: ['src/__tests__/**/*.test.{ts,tsx}', 'src/app/world/stage/**/*.test.ts'],
    globals: false,
    setupFiles: ['src/__tests__/setup.ts'],
    // The local gate shares a loaded Mac; 5 s flaked on tailor and localAi tests.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
