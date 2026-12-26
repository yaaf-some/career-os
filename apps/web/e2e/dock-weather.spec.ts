import type { Page } from '@playwright/test';
import { dockBoatWaterPose } from '../src/app/world/stage/engine/boatController';
import { expect, test } from './fixtures';

type DockFrame = {
  time: number;
  day: number;
  waterSwell: number;
  sampleSwell: number;
  sampleBoost: number;
  hullY: number;
  boatX: number;
  boatZ: number;
  yaw: number;
  roll: number;
  pitch: number;
  sky: number[];
  rainVisible: boolean;
  rainStrength: number;
  rainNearZ: number;
  lightningVisible: boolean;
  haulWet: boolean;
};

async function frame(page: Page): Promise<DockFrame> {
  const attr = await page.locator('.wl-stage').getAttribute('data-dock-weather');
  if (!attr) throw new Error('No rendered dock weather data');
  return JSON.parse(attr);
}

async function boot(page: Page, query = '') {
  await page.goto('/?renderer=webgl&debug' + query);
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
  await expect(page.locator('.wl-stage')).toHaveAttribute('data-dock-weather', /waterSwell/);
}

function checkHull(f: DockFrame) {
  expect(f.waterSwell).toBeCloseTo(f.sampleSwell, 10);
  const pose = dockBoatWaterPose(
    { x: f.boatX, z: f.boatZ, yaw: f.yaw },
    f.time,
    f.sampleSwell,
    f.sampleBoost,
  );
  expect(f.hullY).toBeCloseTo(pose.y, 10);
  expect(f.pitch).toBeCloseTo(pose.pitch, 10);
  expect(f.roll).toBeCloseTo(pose.roll, 10);
}

test('moving dock remains calm through former flash cycles, rain follows real swell input', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const probe = { frames: 0, rain: false, flash: false, wet: false, time: 0 };
    Object.assign(window, { dockWeatherProbe: probe });
    new MutationObserver((records) => {
      for (const record of records) {
        const value = (record.target as HTMLElement).getAttribute('data-dock-weather');
        if (!value) continue;
        const data = JSON.parse(value);
        probe.frames++;
        probe.rain ||= data.rainVisible;
        probe.flash ||= data.lightningVisible;
        probe.wet ||= data.haulWet;
        probe.time = Math.max(probe.time, data.time);
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-dock-weather'] });
  });
  await boot(page);
  await expect(page.locator('main.wl')).toHaveAttribute('data-weather', 'calm');
  // This crosses two former flashes on the actual moving frame clock, not a screenshot at rest.
  await expect.poll(async () => (await frame(page)).time, { timeout: 60_000 }).toBeGreaterThan(10.9);
  const observed = await page.evaluate(() => Reflect.get(window, 'dockWeatherProbe'));
  expect(observed).toMatchObject({ rain: false, flash: false, wet: false });
  expect(observed.frames).toBeGreaterThan(5);
  checkHull(await frame(page));
  const swell = page.getByRole('slider', { name: /^Swell/ });
  await swell.fill('100');
  await expect.poll(async () => (await frame(page)).rainStrength, { timeout: 30_000 }).toBeGreaterThan(0.9);
  const storm = await frame(page);
  expect(storm).toMatchObject({ rainVisible: true, lightningVisible: false, haulWet: false });
  expect(storm.rainNearZ).toBeLessThan(-4.44);
  checkHull(storm);
  await swell.fill('0');
  await expect.poll(async () => (await frame(page)).rainVisible).toBe(false);
});

test('still dock respects Chart hour and storm input without motion or preview flash', async ({ page }) => {
  await page.clock.install({ time: new Date() });
  await boot(page, '&lightning=1');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const light = async (name: string) => {
    await menu.press('Enter');
    await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Chart' }).press('Enter');
    const chart = page.getByRole('dialog', { name: 'Your chart' });
    await chart.getByRole('button', { name, exact: true }).press('Enter');
    await chart.getByRole('button', { name: 'Close the chart' }).press('Enter');
  };
  await page.getByRole('button', { name: 'Hide diagnostics' }).click();
  await light('Day');
  await expect.poll(async () => (await frame(page)).day).toBe(1);
  const day = await frame(page);
  await light('Dusk');
  await expect.poll(async () => (await frame(page)).day).toBe(0.32);
  const dusk = await frame(page);
  await light('Night');
  await expect.poll(async () => (await frame(page)).day).toBe(0);
  const night = await frame(page);
  expect(day.sky).not.toEqual(dusk.sky);
  expect(dusk.sky).not.toEqual(night.sky);
  expect(day.sampleBoost).toBe(1);
  expect(night.sampleBoost).toBe(1.55);
  checkHull(day);
  checkHull(night);
  // Demo follow-up dates are relative to boot. Advance the existing fixture clock,
  // not its scores or records, so the real weatherOf policy reaches overdue swell.
  await page.clock.fastForward(9 * 24 * 60 * 60 * 1000);
  await expect(page.locator('main.wl')).toHaveAttribute('data-weather', 'swell');
  await expect.poll(async () => (await frame(page)).waterSwell).toBe(1);
  const stillStorm = await frame(page);
  expect(stillStorm).toMatchObject({ rainVisible: false, lightningVisible: false, haulWet: false, time: 0 });
  checkHull(stillStorm);
  await page.waitForTimeout(250);
  expect(await frame(page)).toEqual(stillStorm);
});

test('actual weather reaches full swell even with one visual frame per second', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await boot(page);
  // Leave plenty of space for the separate browser-clock RPC on a loaded CI runner.
  // The starting sample is taken after pausing, so this jump is not part of the 1 Hz proof.
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 60_000));
  const start = await frame(page);
  const swell = page.getByRole('slider', { name: /^Swell/ });
  await swell.fill('100');
  // fastForward runs due animation callbacks once, simulating sparse GPU
  // frames without changing the actual scene, shader or fixed physics clamp.
  for (let i = 0; i < 3; i++) await page.clock.fastForward(1000);
  const storm = await frame(page);
  expect(storm.time - start.time).toBeGreaterThanOrEqual(2.8);
  expect(storm.rainStrength).toBeGreaterThan(0.9);
  expect(storm.rainVisible).toBe(true);
  expect(storm.lightningVisible).toBe(false);
});
