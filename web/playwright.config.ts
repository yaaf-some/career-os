import { defineConfig, devices } from '@playwright/test';

// WebKit only: on iPhone every browser is WebKit, so Safari is the one target
// (docs/design/rebuild-goal.md). The suite runs against a demo build
// (VITE_DEMO_MODE=true), which answers from fixed data, so it needs no Worker,
// no Access session and never touches real data.
const PORT = 4173;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    // The app switches its entrance animations off under reduced motion; axe would otherwise sample mid-fade.
    reducedMotion: 'reduce',
  },
  projects: [
    { name: 'iPhone 15 Pro', use: { ...devices['iPhone 15 Pro'] } },
    { name: 'iPhone 15 Pro Max', use: { ...devices['iPhone 15 Pro Max'] } },
  ],
  webServer: {
    command: `npx vite build --outDir dist-demo --emptyOutDir && npx vite preview --outDir dist-demo --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    env: { VITE_DEMO_MODE: 'true' },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
