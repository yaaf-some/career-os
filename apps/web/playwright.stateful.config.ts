import { defineConfig } from '@playwright/test';
import config from './playwright.config';

// Deliberately separate from the default stateless demo suite. Network stays on loopback.
const port = 4191;
export default defineConfig({
  ...config,
  testDir: './e2e-stateful',
  projects: config.projects?.filter((project) => project.name === 'iPhone 17 Pro'),
  use: {
    ...config.use,
    baseURL: `http://127.0.0.1:${port}`,
    serviceWorkers: 'block',
  },
  workers: 1,
  webServer: {
    command: `pnpm --filter @career-os/worker exec vite build --ssr test/api-helpers.ts --outDir dist --emptyOutDir=false && pnpm exec vite build --config e2e-stateful/vite.config.ts --outDir dist/stateful-test --emptyOutDir && pnpm exec vite preview --config e2e-stateful/vite.config.ts --outDir dist/stateful-test --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
