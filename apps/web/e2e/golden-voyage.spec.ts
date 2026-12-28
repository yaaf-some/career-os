import { readdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Golden voyage identity on the shipping app, not the standalone studio hut.
 * The demo build uses fixed, fictional jobs and cannot persist writes. This check
 * exercises presentation and navigation, not D1 persistence or frame quality.
 * Use Reduce Motion so the voyage proceeds without GPU-paced ring/boat animations.
 */
const role = 'Platform Engineer';
const company = 'Example Cloud';

async function dock(page: Page) {
  await page.goto('/?renderer=webgl');
  const stage = page.locator('main.wl');
  await expect(stage).toHaveAttribute('data-dock', 'true');
  await expect(page.locator('.w-place')).toHaveText('Wheelhouse');
  // Wait for a real rendered scene; no success inferred from a fallback.
  await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
}

async function station(page: Page, id: string) {
  const target = page.locator(`button[data-station="${id}"]`);
  // The portrait camera initially hides the board (to the right) and boat (to the left).
  const turn = id === 'boat' ? 'ArrowLeft' : 'ArrowRight';
  for (let i = 0; i < 7 && !(await target.isVisible()); i++) await page.keyboard.press(turn);
  await expect(target).toBeVisible({ timeout: 60_000 });
  // The projected world anchor moves; trigger the genuine accessible keyboard action.
  await target.press('Enter');
}

async function report(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: role, exact: true })).toBeVisible();
  await expect(dialog.locator('.w-note-org')).toContainText(company);
  await expect(dialog.getByText(/Example Cloud is hiring/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Keep it in the logbook' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Write the letter' })).toHaveCount(0);
}

async function openLetter(page: Page, title: string, employer: string) {
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(dialog.locator('.w-note-org')).toContainText(employer);
  await dialog.getByRole('button', { name: 'Write the letter' }).press('Enter');
  await expect(dialog.getByRole('heading', { name: 'The letter' })).toBeVisible();
  await expect(dialog.locator('.w-note-org')).toHaveText(`${title} · ${employer}`);
  // Deliberately assert the honest missing-template state, not an invented generated letter.
  await expect(dialog.getByText('The cover note needs a template.')).toBeVisible();
  await expect(dialog.getByText('The tailored CV needs a CV template.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Back to the page' }).press('Enter');
  await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible();
}

test('golden voyage: unkept role identity survives board to report', async ({ page }) => {
  await dock(page);
  await station(page, 'board');
  const board = page.getByRole('dialog');
  // Works for both the baseline chest and the candidate job board, without conflating their meaning.
  await board.getByRole('button', { name: new RegExp(`^${role}.*${company}`) }).press('Enter');
  await report(page);
  await board.getByRole('button', { name: /^Back to the (board|inventory)$/ }).press('Enter');
  await board.getByRole('button', { name: /^Close the (board|inventory)$/ }).press('Enter');
  await expect(board).toBeHidden();
});

test('golden voyage: fishing preserves the role through its report and returns to the dock', async ({
  page,
}) => {
  await dock(page);
  // Use the shipping chart route, available without panning the dock's projected boat.
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: /^Chart/ })
    .press('Enter');
  await page
    .getByRole('dialog', { name: 'Your chart' })
    .getByRole('button', { name: /^Boat$/ })
    .press('Enter');
  const stage = page.locator('main.wl');
  await expect(stage).not.toHaveAttribute('data-dock', 'true');
  await expect(page.locator('.w-place')).toHaveText('Boat');
  await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Cast at ripples with fish' }).first().press('Enter');
  await expect(page.getByRole('dialog').getByRole('heading', { name: role, exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').locator('.w-note-org')).toHaveText(company);
  await page.getByRole('button', { name: 'Read the posting' }).press('Enter');
  await report(page);
  await page.getByRole('button', { name: 'Close the logbook' }).press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: /^Wheelhouse/ })
    .press('Enter');
  await expect(stage).toHaveAttribute('data-dock', 'true');
  await expect(page.locator('.w-place')).toHaveText('Wheelhouse');
  expect(new URL(page.url()).searchParams.has('wheelhouse')).toBe(false);
});

test('golden voyage: the logbook draft belongs to its existing kept role', async ({ page }) => {
  await dock(page);
  await station(page, 'desk');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Associate SRE/ })
    .press('Enter');
  await openLetter(page, 'Associate SRE', 'Sample Systems');
});

/** The owner's explicit complaint: a board is not a sea chest. Red until fixed. */
test('golden voyage: the Wheelhouse job board is not a sea chest', async ({ page }) => {
  await dock(page);
  await station(page, 'board');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Sea chest' })).toHaveCount(0);
  await expect(dialog.getByRole('heading', { name: 'Job board' })).toBeVisible();
});

/** S9-24/25 are not implemented; a fresh haul must not pretend an opening was caught. */
test('golden voyage: a fresh dock haul does not invent a catch', async ({ page }) => {
  await dock(page);
  await expect(page.locator('button[data-station="haul"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Haul' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('dock menu exposes Board and Cast off before a wharf can load', async ({ page }) => {
  // Hold the model response so the projected buttons cannot yet be attached to anything.
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/models/wheelhouse-dock*.glb', async (route) => {
    await held;
    await route.continue();
  });
  try {
    await page.goto('/?renderer=webgl');
    const stage = page.locator('main.wl');
    await expect(stage).toHaveAttribute('data-shown', 'fallback');
    await expect(page.locator('.wl-dock-hit:visible')).toHaveCount(0);
    await expect(page.locator('nav[aria-label="Places"] [aria-current="location"]')).toHaveText('Wheelhouse');
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await menu.press('Enter');
    const actions = page.getByRole('dialog', { name: 'Menu' });
    await actions.getByRole('button', { name: 'Board' }).press('Enter');
    await expect(page.getByRole('dialog', { name: 'Job board' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await menu.press('Enter');
    await actions.getByRole('button', { name: 'Cast off' }).press('Enter');
    await expect(stage).not.toHaveAttribute('data-dock', 'true');
    await expect(page.locator('.w-place')).toHaveText('Boat');
    release();
    await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
    await expect(page.locator('.wl-stage canvas')).toHaveCount(1);
  } finally {
    release();
  }
});

test('direct dock boat tap reaches sea and truthful live canvas state', async ({ page, hasTouch }) => {
  await dock(page);
  const boat = page.locator('button[data-station="boat"]');
  for (let i = 0; i < 4 && !(await boat.isVisible()); i++) {
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(120);
  }
  await expect(boat).toBeVisible();
  if (hasTouch) await boat.tap();
  else await boat.click();
  const stage = page.locator('main.wl');
  await expect(stage).not.toHaveAttribute('data-dock', 'true');
  await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
  await expect(page.locator('.wl-stage canvas')).toHaveCount(1);
  await expect(page.locator('.w-place')).toHaveText('Boat');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.press('Enter');
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Chart' }).press('Enter');
  await page
    .getByRole('dialog', { name: 'Your chart' })
    .getByRole('button', { name: 'Wheelhouse' })
    .press('Enter');
  await expect(stage).toHaveAttribute('data-dock', 'true');
  await expect(menu).toBeFocused();
});

test('an unreadable wharf does not expose stations on empty water', async ({ page }) => {
  const rejected = page.waitForEvent('console', {
    predicate: (m) => m.text().includes('wheelhouse dock GLB did not load'),
  });
  await page.route('**/models/wheelhouse-dock*.glb', (route) =>
    route.fulfill({ status: 200, body: 'invalid GLB' }),
  );
  await page.goto('/?renderer=webgl');
  await rejected;
  const stage = page.locator('main.wl');
  await expect(stage).not.toHaveAttribute('data-loading', 'true');
  await expect(stage).toHaveAttribute('data-shown', 'fallback');
  await expect(page.locator('.wl-stage canvas')).toHaveCount(0);
  await expect(page.locator('.wl-dock-hit:visible')).toHaveCount(0);
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Board' }).press('Enter');
  await expect(page.getByRole('dialog', { name: 'Job board' })).toBeVisible();
});

test('a different valid model cannot stand in for the wharf', async ({ page }) => {
  const rejected = page.waitForEvent('console', {
    predicate: (m) => m.text().includes('wheelhouse dock GLB did not load'),
  });
  const wrongModel = readdirSync(new URL('../public/models/', import.meta.url)).find((name) =>
    name.startsWith('fittings.'),
  );
  expect(wrongModel).toBeTruthy();
  await page.route('**/models/wheelhouse-dock*.glb', async (route) => {
    const response = await route.fetch({
      url: new URL('/models/' + wrongModel, route.request().url()).href,
    });
    await route.fulfill({ response });
  });
  await page.goto('/?renderer=webgl');
  await rejected;
  const stage = page.locator('main.wl');
  await expect(stage).not.toHaveAttribute('data-loading', 'true');
  await expect(stage).toHaveAttribute('data-shown', 'fallback');
  await expect(page.locator('.wl-stage canvas')).toHaveCount(0);
  await expect(page.locator('.wl-dock-hit:visible')).toHaveCount(0);
});

test('a real dock WebGL context loss returns focused projected action to Menu', async ({ page }) => {
  await dock(page);
  const boat = page.locator('button[data-station="boat"]');
  for (let i = 0; i < 4 && !(await boat.isVisible()); i++) {
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(120);
  }
  await boat.focus();
  await expect(boat).toBeFocused();
  await page.locator('.wl-stage canvas').evaluate((canvas: HTMLCanvasElement) => {
    const ext = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if (!ext) throw new Error('WEBGL_lose_context unavailable');
    ext.loseContext();
  });
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'fallback');
  await expect(page.getByRole('button', { name: 'Continue without 3D' })).toBeFocused();
  await expect(page.locator('.wl-dock-hit:visible')).toHaveCount(0);
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeFocused();
});

test('abandoned held wharf loads abort before allocating a graphics context', async ({ page }) => {
  await page.addInitScript(() => {
    // Exercise browsers without WebGPU even on a Mac that exposes it. The WebGL-only
    // path must not create a throwaway capability-probe context before a held fetch.
    for (let target: object | null = navigator; target; target = Object.getPrototypeOf(target)) {
      if (Object.hasOwn(target, 'gpu')) Reflect.deleteProperty(target, 'gpu');
    }
    if ('gpu' in navigator) throw new Error('Could not simulate a WebGL-only browser');
    const stats = { started: 0, aborted: 0, contexts: 0 };
    Object.assign(window, { dockStartupProbe: stats });
    const realFetch = window.fetch;
    window.fetch = (input, init) => {
      if (String(input).includes('wheelhouse-dock')) {
        stats.started++;
        init?.signal?.addEventListener(
          'abort',
          () => {
            stats.aborted++;
          },
          { once: true },
        );
      }
      return realFetch(input, init);
    };
    const realContext = HTMLCanvasElement.prototype.getContext;
    const graphics = new WeakSet<HTMLCanvasElement>();
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, id: string, ...rest) {
      const context = Reflect.apply(realContext, this, [id, ...rest]);
      if (context && /webgl|webgpu/.test(id) && !graphics.has(this)) {
        graphics.add(this);
        stats.contexts++;
      }
      return context;
    } as typeof realContext;
  });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/models/wheelhouse-dock*.glb', async (route) => {
    await held;
    await route.continue().catch(() => {});
  });
  const probe = () =>
    page.evaluate(
      () => Reflect.get(window, 'dockStartupProbe') as { started: number; aborted: number; contexts: number },
    );
  const menu = async (name: string) => {
    await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
    await page
      .getByRole('dialog', { name: 'Menu' })
      .getByRole('button', { name, exact: true })
      .press('Enter');
  };
  try {
    await page.goto('/?renderer=webgl');
    await expect.poll(async () => (await probe()).started).toBe(1);
    expect((await probe()).contexts).toBe(0);
    for (let n = 1; n <= 2; n++) {
      await page.getByRole('button', { name: 'Continue without 3D' }).press('Enter');
      await menu('Cast off');
      await expect.poll(async () => (await probe()).aborted).toBe(n);
      await expect(page.locator('main.wl:not([data-dock])')).toHaveAttribute('data-shown', 'live', {
        timeout: 60_000,
      });
      const prior = (await probe()).contexts;
      await menu('Wheelhouse');
      await expect.poll(async () => (await probe()).started).toBe(n + 1);
      await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'fallback');
      expect((await probe()).contexts).toBe(prior);
    }
  } finally {
    release();
  }
});
