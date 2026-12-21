import { defineConfig, devices } from '@playwright/test';

// WebKit for iPhone (every browser there is WebKit), plus Chromium
// for Android and desktop Chrome. The suite runs against a demo build
// (VITE_DEMO_MODE=true), which answers from fixed data, so it needs no Worker,
// no Access session and never touches real data.
const PORT = 4173;
// Match look-dev on macOS so concurrent Chromium scenes use Metal for WebGL.
// E2E_SOFTWARE_GL=1 forces SwiftShader on any machine, to reproduce a CI runner's frame rate locally.
const chromiumLaunch = process.env.E2E_SOFTWARE_GL
  ? { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu'] }
  : process.platform === 'darwin'
    ? { args: ['--use-gl=angle', '--use-angle=metal'] }
    : {};
const VIEWPORT_SMOKE =
  /opens on the Boat|stage covers|fills the stage|iOS PWA viewport|Open water|Harbour|Living solar light/;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // Cap workers at 2 so parallel Chromium WebGL2 shader compilation does not starve the main thread.
  workers: 2,
  forbidOnly: !!process.env.CI,
  // Scene starts and sailing are paced by the renderer: software GL on CI is several times slower.
  timeout: 120_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    // The app switches its entrance animations off under reduced motion; axe would otherwise sample mid-fade.
    reducedMotion: 'reduce',
  },
  projects: [
    { name: 'iPhone 17 Pro', use: { ...devices['iPhone 17 Pro'] } },
    { name: 'iPhone 17 Pro Max', use: { ...devices['iPhone 17 Pro Max'] }, grep: VIEWPORT_SMOKE },
    // Chrome engine: Android phones and desktop.
    {
      name: 'Pixel 10',
      use: { ...devices['Pixel 10'], launchOptions: chromiumLaunch },
      grep: VIEWPORT_SMOKE,
    },
    {
      name: 'Desktop Chrome',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: chromiumLaunch,
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
  webServer: {
    command: `node scripts/ensure-demo-build.mjs && pnpm exec vite preview --outDir dist-demo --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    env: { VITE_DEMO_MODE: 'true' },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
