import { defineConfig, devices } from '@playwright/test';

// WebKit for iPhone (every browser there is WebKit, docs/design/rebuild-goal.md), plus Chromium
// for Android and desktop Chrome. The suite runs against a demo build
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
    // Chrome engine: Android phones and desktop.
    { name: 'Pixel 7', use: { ...devices['Pixel 7'] } },
    { name: 'Desktop Chrome', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: `pnpm exec vite build --outDir dist-demo --emptyOutDir && pnpm exec vite preview --outDir dist-demo --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    env: { VITE_DEMO_MODE: 'true' },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
