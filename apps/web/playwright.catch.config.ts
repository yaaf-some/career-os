import { defineConfig, devices } from '@playwright/test';
import config from './playwright.config';

// Actual Worker routes with synthetic local database. Never the demo or live backend.
const port = 4193;
export default defineConfig({
  ...config,
  testDir: './e2e-catch',
  projects: [
    { name: 'iPhone 390', use: { ...devices['iPhone 17 Pro'], viewport: { width: 390, height: 844 } } },
    { name: 'iPhone CI 402', use: { ...devices['iPhone 17 Pro'] } },
    {
      name: 'Desktop 1440',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        launchOptions: process.platform === 'darwin' ? { args: ['--use-gl=angle', '--use-angle=metal'] } : {},
      },
    },
    {
      name: 'Desktop 1920',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1920, height: 1080 },
        launchOptions: process.platform === 'darwin' ? { args: ['--use-gl=angle', '--use-angle=metal'] } : {},
      },
    },
  ],
  use: { ...config.use, baseURL: `http://127.0.0.1:${port}`, serviceWorkers: 'block' },
  workers: 1,
  webServer: {
    command: `(cd ../worker && ../web/node_modules/.bin/vite build --ssr test/grounded-fixture.ts --outDir dist --emptyOutDir=false) && ./node_modules/.bin/vite build --config e2e-catch/vite.config.ts --outDir dist/catch-test --emptyOutDir && ./node_modules/.bin/vite preview --config e2e-catch/vite.config.ts --outDir dist/catch-test --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
