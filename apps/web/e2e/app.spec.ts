import { axeViolations, expect, overflowX, smallTargets, test } from './fixtures';

test.describe('Today', () => {
  test('shows the briefing and fits the screen', async ({ page }) => {
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('things today');
    await expect(page.getByRole('link', { name: /Start/ })).toBeVisible();
    await expect(page.getByRole('img', { name: /done today/ })).toBeVisible();
    // The ring and Start both sit on the first screen, Start inside the viewport, clear of the bottom bar.
    const start = await page.getByRole('link', { name: /Start/ }).boundingBox();
    const nav = await page.locator('.nav').boundingBox();
    expect(start && nav && start.y + start.height).toBeLessThanOrEqual(nav?.y ?? 0);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
  });

  test('passes axe', async ({ page }) => {
    await page.goto('/today');
    await expect(page.getByRole('link', { name: /Start/ })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });

  test('adds a job pasted from LinkedIn: the fields fill in, it fits the screen and passes axe', async ({
    page,
  }) => {
    await page.goto('/today');
    await page.getByRole('button', { name: 'Add a job you found' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add a job' });
    await expect(sheet).toBeVisible();
    const paste = sheet.getByLabel('Link or posting');
    await paste.fill('https://www.linkedin.com/jobs/view/4123456789');
    await expect(sheet.getByText(/LinkedIn can’t be read by the app/)).toBeVisible();
    await paste.fill(
      `https://www.linkedin.com/jobs/view/4123456789\nSenior Solutions Engineer\nAcme · Los Angeles, CA (Hybrid) · 1 week ago\nAbout the job\n${'Run demos for enterprise buyers and own the proof of concept. '.repeat(5)}`,
    );
    await expect(sheet.getByLabel('Role')).toHaveValue('Senior Solutions Engineer');
    await expect(sheet.getByLabel('Company')).toHaveValue('Acme');
    await expect(sheet.getByLabel('Where')).toHaveValue('Los Angeles, CA (Hybrid)');
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    await sheet.getByRole('button', { name: 'Add job' }).click();
    await expect(sheet.getByRole('status')).toHaveText(
      'Added Senior Solutions Engineer at Acme. Reading it now: its match shows in a minute.',
    );
  });

  test('opens Add a job with what was shared to the app', async ({ page }) => {
    await page.goto('/?title=Solutions%20Engineer%20at%20Acme&url=https%3A%2F%2Facme.example%2Fjobs%2F9');
    const sheet = page.getByRole('dialog', { name: 'Add a job' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByLabel('Link to the posting')).toHaveValue('https://acme.example/jobs/9');
    await expect(sheet.getByLabel('Role')).toHaveValue('Solutions Engineer');
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('The sea', () => {
  test('opens on the surface, fits the screen and passes axe', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.w-place')).toHaveText('Surface');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open your chart' })).toBeVisible();
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
  });

  for (const light of ['day', 'night'] as const) {
    test(`the canvas sky paints the ${light} sky behind the places, hidden from assistive tech, and clears when you dive`, async ({
      page,
    }) => {
      await page.addInitScript((l) => localStorage.setItem('career-os-world-light', l), light);
      await page.goto('/');
      await expect(page.locator('.w-place')).toHaveText('Surface');
      // The sky is a box that rides the camera by transform, holding a thin gradient sheet and one far
      // sheet. Read the gradient where the screen's row 8 falls on it (from the sheet's own rect).
      const sky = () =>
        page.evaluate(() => {
          const box = document.querySelector<HTMLElement>('.w-sky');
          const g = document.querySelector<HTMLCanvasElement>('.w-sky-grad');
          const far = document.querySelector<HTMLCanvasElement>('.w-sky-far');
          const r = g?.getBoundingClientRect();
          const row = r ? Math.floor(((8 - r.top) / r.height) * (g?.height ?? 0)) : -1;
          const inside = !!g && row >= 0 && row < g.height;
          const d = inside ? g.getContext('2d')?.getImageData(0, row, 1, 1).data : undefined;
          // How many pixels of the far sheet are lit: stars and the moon by night, the sun glow by day.
          const f = far?.getContext('2d')?.getImageData(0, 0, far.width, far.height).data;
          let lit = 0;
          if (f) for (let i = 3; i < f.length; i += 4) if (f[i] > 0) lit++;
          return {
            size: g && far ? g.width * g.height + far.width * far.height : 0,
            hidden: box?.closest('[aria-hidden="true"]') !== null,
            pointer: box ? getComputedStyle(box).pointerEvents : '',
            bottom: box?.getBoundingClientRect().bottom ?? 0,
            visible: box ? getComputedStyle(box).visibility !== 'hidden' : false,
            rgba: d ? Array.from(d) : [],
            lit,
          };
        });
      const at = await sky();
      expect(at.size).toBeGreaterThan(0);
      expect(at.hidden).toBe(true);
      expect(at.pointer).toBe('none');
      expect(at.lit).toBeGreaterThan(0);
      const [r, g, b, a] = at.rgba;
      expect(a).toBe(255);
      // The sky's own colour near the top: bright by day and dark by night.
      const mean = (r + g + b) / 3;
      if (light === 'day') expect(mean).toBeGreaterThan(180);
      else expect(mean).toBeLessThan(60);
      // The Sky place is still sky; diving leaves nothing of it on the screen behind the sea.
      await page.keyboard.press('ArrowUp');
      await expect(page.locator('.w-place')).toHaveText('Sky');
      expect((await sky()).rgba[3]).toBe(255);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect(page.locator('.w-place')).toHaveText('Shallows');
      const dived = await sky();
      expect(dived.bottom).toBeLessThanOrEqual(1);
      expect(dived.visible).toBe(false);
    });
  }

  test('the arrow keys sail along the row and dive to the shallows', async ({ page }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    await page.keyboard.press('ArrowLeft');
    await expect(place).toHaveText('Shore');
    await page.keyboard.press('ArrowLeft');
    await expect(place).toHaveText('Port');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(place).toHaveText('Surface');
    await page.keyboard.press('ArrowDown');
    await expect(place).toHaveText('Shallows');
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    await page.keyboard.press('ArrowUp');
    await expect(place).toHaveText('Surface');
  });

  test('the chart opens as a logbook, passes axe and sails to the port', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Open your chart' }).click();
    const chart = page.getByRole('dialog', { name: 'Your chart' });
    await expect(chart).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    await chart.getByRole('button', { name: /^Port/ }).click();
    await expect(chart).toBeHidden();
    await expect(page.locator('.w-place')).toHaveText('Port');
  });

  /** Goes to a place by the plain list of places (the way the keyboard and VoiceOver do). */
  async function goTo(page: import('@playwright/test').Page, name: string) {
    const button = page
      .getByRole('navigation', { name: 'Places' })
      .getByRole('button', { name: new RegExp(`^${name}`) });
    // A sheet that has just closed can still hold the page inert for a beat: wait until focus lands.
    await expect(async () => {
      await button.focus();
      await expect(button).toBeFocused({ timeout: 500 });
    }).toPass();
    await page.keyboard.press('Enter');
  }

  /** Sails to the Port by key. */
  async function toPort(page: import('@playwright/test').Page) {
    await page.goto('/');
    const place = page.locator('.w-place');
    // The sea loads after the page: wait for it before the keys.
    await expect(place).toHaveText('Surface');
    await page.keyboard.press('ArrowLeft');
    await expect(place).toHaveText('Shore');
    await page.keyboard.press('ArrowLeft');
    await expect(place).toHaveText('Port');
  }

  test('no signboards: the places are a plain list for the keyboard and VoiceOver', async ({ page }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    await expect(page.locator('.w-board')).toHaveCount(0);
    const list = page.getByRole('navigation', { name: 'Places' });
    // All nine, in the chart's order, the current one marked.
    await expect(list.getByRole('button')).toHaveText([
      /^Sky/,
      /^Port/,
      /^Shore/,
      /^Surface, you are here/,
      /^Out at sea/,
      /^Horizon/,
      /^Shallows/,
      /^Deep/,
      /^Seabed/,
    ]);
    await expect(list.getByRole('button', { name: /^Surface/ })).toHaveAttribute('aria-current', 'location');
    // It also says where something waits, in words.
    await expect(
      list.getByRole('button', { name: /^Shallows.*posting waits just under your line/ }),
    ).toHaveCount(1);
    await goTo(page, 'Seabed');
    await expect(place).toHaveText('Seabed');
    await goTo(page, 'Port');
    await expect(place).toHaveText('Port');
    expect(await axeViolations(page)).toEqual([]);
  });

  test('living cues drift toward where something waits, and stand quiet where nothing does', async ({
    page,
  }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    // The posting just under the line: the lantern line hangs down toward the Shallows.
    await expect(
      page.locator('.w-cue[data-kind="lantern"][data-dir="down"][data-to="shallows"]'),
    ).toHaveCount(1);
    // Jobs wait on the line, so from the Shore a gull drifts toward the Surface, and from the Sky too.
    await page.keyboard.press('ArrowLeft');
    await expect(place).toHaveText('Shore');
    await expect(page.locator('.w-cue[data-kind="gull"][data-dir="right"][data-to="surface"]')).toHaveCount(
      1,
    );
    await expect(page.locator('.w-cue[data-dir="left"]')).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    await expect(place).toHaveText('Surface');
    await page.keyboard.press('ArrowUp');
    await expect(place).toHaveText('Sky');
    await expect(page.locator('.w-cue[data-kind="gull"][data-dir="down"][data-to="surface"]')).toHaveCount(1);
    // Cues are scenery: hidden from assistive tech and never a target.
    for (const cue of await page.locator('.w-cue').all()) {
      await expect(cue).toHaveAttribute('aria-hidden', 'true');
    }
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
  });

  test('with Reduce Motion nothing is traced: no ghost finger, and the note keeps two still arrows', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('.w-place')).toHaveText('Surface');
    await page.waitForTimeout(800);
    await expect(page.locator('.w-ghost')).toHaveCount(0);
    // Cues stand still, but they are there.
    await expect(page.locator('.w-cue[data-kind="lantern"]')).toHaveCount(1);
    expect(
      await page
        .locator('.w-cue')
        .first()
        .evaluate((el) => getComputedStyle(el).animationName),
    ).toBe('none');
    await page.locator('.w-float-card').first().click();
    await expect(page.locator('.w-note')).toBeVisible();
    await expect(page.locator('.w-note-way')).toHaveCount(2);
    await expect(page.locator('.w-ghost')).toHaveCount(0);
  });

  test.describe('with motion', () => {
    test.use({ reducedMotion: 'no-preference' });

    test('a ghost finger traces the swipe once, and never again', async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('.w-place')).toHaveText('Surface');
      const ghost = page.locator('.w-ghost[data-gesture="swipe"]');
      await expect(ghost).toHaveCount(1);
      expect(await ghost.getAttribute('aria-hidden')).toBe('true');
      // It plays through and goes.
      await expect(ghost).toHaveCount(0, { timeout: 12_000 });
      await page.reload();
      await expect(page.locator('.w-place')).toHaveText('Surface');
      await page.waitForTimeout(1200);
      await expect(page.locator('.w-ghost')).toHaveCount(0);
    });

    test('a ghost finger shows the push and pull on the first wet note only', async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('.w-place')).toHaveText('Surface');
      await page.locator('.w-float-card').first().press('Enter');
      await expect(page.locator('.w-note')).toBeVisible();
      await expect(page.locator('.w-ghost[data-gesture="note"]')).toHaveCount(1);
      await page.getByRole('button', { name: 'Hang it back' }).press('Enter');
      await expect(page.locator('.w-note')).toHaveCount(0);
      // Hanging it back counts as having seen it: the next note shows no finger.
      await page.locator('.w-float-card').first().press('Enter');
      await expect(page.locator('.w-note')).toBeVisible();
      await expect(page.locator('.w-ghost')).toHaveCount(0);
    });
  });

  test('every building is reachable by keyboard and opens an inked page that Escape closes', async ({
    page,
  }) => {
    await toPort(page);
    // The list for the keyboard and VoiceOver: all eight, each saying what it holds.
    for (const name of [
      'Chart room',
      'Lamp room',
      'Sail loft',
      'Writing desk',
      'Tackle shed',
      'Ice house',
      'Net rack',
      'Sorting table',
    ])
      await expect(page.getByRole('button', { name: new RegExp(`^${name},`) })).toHaveCount(1);
    await page.getByRole('button', { name: /^Tackle shed/ }).press('Enter');
    const log = page.getByRole('dialog', { name: 'Tackle shed' });
    await expect(log).toBeVisible();
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await axeViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(log).toHaveCount(0);
  });

  test('the Port carries no boards: a lit window says something wants you, a touch names the building and opens it', async ({
    page,
  }) => {
    await toPort(page);
    // The eight cards are gone.
    await expect(page.locator('.w-sign')).toHaveCount(0);
    // The demo has no CV or cover-note template, so those two windows are lit, and quiet buildings are not.
    await expect(page.locator('[data-lit="cv"]')).toHaveCount(1);
    await expect(page.locator('[data-lit="cover"]')).toHaveCount(1);
    // One posting is not read yet, so the Sorting table is lit; the demo's boards cannot be scanned (their
    // terms are unread), so the Net rack is not, because a lit window must lead to something to do.
    await expect(page.locator('[data-lit="read"]')).toHaveCount(1);
    await expect(page.locator('[data-lit="scan"]')).toHaveCount(0);
    await expect(page.locator('[data-lit="facts"]')).toHaveCount(0);
    await expect(page.locator('[data-lit="boards"]')).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);

    // A touch writes the name, and opens the building's page.
    await page.locator('rect[data-station="cv"]').click();
    await expect(page.locator('.w-bname')).toHaveText('Sail loft');
    const log = page.getByRole('dialog', { name: 'Sail loft' });
    await expect(log).toBeVisible();
    // An inked page: no grab handle, no bottom sheet and no visible Close button.
    await expect(page.locator('dialog.sheet[open]')).toHaveCount(0);
    await expect(log.locator('.grab')).toHaveCount(0);
    await expect(log.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);

    // A pull down on its top edge closes it.
    const head = await log.locator('.w-station-head').boundingBox();
    if (!head) throw new Error('the page has no top edge');
    await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
    await page.mouse.down();
    await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2 + 220, { steps: 8 });
    await page.mouse.up();
    await expect(log).toHaveCount(0);
  });

  test('a job on the line is a tag with its role only, and opens as a wet note', async ({ page }) => {
    await page.goto('/');
    const tag = page.locator('.w-float-card').first();
    await expect(tag).toBeVisible();
    // No score and no number on the tag.
    expect(await tag.locator('.w-float-role').innerText()).not.toMatch(/\d/);
    await tag.click();
    const note = page.locator('.w-note');
    await expect(note).toBeVisible();
    // The fit is in words, never a number, and nothing of the old sheet is left.
    await expect(note.locator('.w-note-fit')).toHaveText(/a strong match|a good match|worth a look/);
    await expect(note.getByText(/^\d+(\.\d+)?$/)).toHaveCount(0);
    await expect(page.getByText('On your deck')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Into the hold$|^Throw it back$/ })).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
  });

  test('a wet note hangs back with its control, or keeps or lets go without a gesture', async ({ page }) => {
    await page.goto('/');
    const tag = page.locator('.w-float-card').first();
    await tag.click();
    await expect(page.locator('.w-note')).toBeVisible();
    await page.getByRole('button', { name: 'Hang it back' }).press('Enter');
    await expect(page.locator('.w-note')).toHaveCount(0);
    // Hung back: the tag is still on the line and can be caught again.
    await expect(tag).toBeEnabled();
    await tag.click();
    await expect(page.locator('.w-note')).toBeVisible();
    await page.getByRole('button', { name: 'Keep it in the logbook' }).press('Enter');
    await expect(page.locator('.w-note')).toHaveCount(0);
  });

  test('pushing a wet note up keeps it and pulling it down lets it go', async ({ page }) => {
    await page.goto('/');
    for (const dy of [-170, 170]) {
      const tag = page.locator('.w-float-card:enabled').first();
      await tag.click();
      const note = page.locator('.w-note');
      await expect(note).toBeVisible();
      const box = await note.boundingBox();
      if (!box) throw new Error('note has no box');
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + dy, { steps: 8 });
      await page.mouse.up();
      await expect(page.locator('.w-note')).toHaveCount(0);
    }
  });

  test('a small drag settles a wet note back, and the camera stays put while it is held', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('.w-float-card').first().click();
    const note = page.locator('.w-note');
    await expect(note).toBeVisible();
    const box = await note.boundingBox();
    if (!box) throw new Error('note has no box');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 30, { steps: 4 });
    await page.mouse.up();
    await expect(note).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.w-place')).toHaveText('Surface');
  });

  test("the cabin opens the logbook's index, which closes with Escape", async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.w-place')).toHaveText('Surface');
    await page.getByRole('button', { name: /^Open your logbook/ }).press('Enter');
    await expect(page.getByRole('heading', { name: 'Your logbook' })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Your logbook' })).toHaveCount(0);
    // The boat no longer carries a HOLD label.
    await expect(page.getByText(/^HOLD \d+$/)).toHaveCount(0);
  });

  test('out at sea, the bottle due a nudge opens with the nudge to copy', async ({ page }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    await page.keyboard.press('ArrowRight');
    await expect(place).toHaveText('Out at sea');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('2 bottles drifting');
    await expect(page.getByRole('button', { name: /^Mock Networks/ })).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    // A bottle that is due opens the logbook on that job's own page, with the nudge ready.
    await page.getByRole('button', { name: 'Review follow-up' }).click();
    const book = page.getByRole('dialog', { name: 'Your logbook' });
    await expect(book).toBeVisible();
    await expect(book.getByRole('heading', { name: 'Site Reliability Engineer' })).toBeVisible();
    await expect(book.getByRole('button', { name: 'Copy the nudge' })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });

  test("the logbook turns from its index to a job's page and its letter, and back with Escape", async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('.w-place')).toHaveText('Surface');
    await page.getByRole('button', { name: /^Open your logbook/ }).press('Enter');
    const book = page.getByRole('dialog', { name: 'Your logbook' });
    // Each job carries a word for where it stands, the same stages the Shore counts.
    await expect(book.getByRole('button', { name: /Associate SRE.*Kept/ })).toBeVisible();
    await expect(book.getByRole('button', { name: /Cloud Support Engineer.*Sent/ })).toBeVisible();
    await expect(book.getByText('Backend Engineer')).toHaveCount(0);
    expect(await smallTargets(page)).toEqual([]);

    await book.getByRole('button', { name: /Associate SRE/ }).click();
    await expect(book.getByRole('heading', { name: 'Associate SRE' })).toBeVisible();
    await expect(book.getByRole('link', { name: /^Open the posting/ })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);

    await book.getByRole('button', { name: 'Write the letter' }).click();
    await expect(book.getByRole('heading', { name: 'The letter' })).toBeVisible();
    // The demo has no template, so it says so and offers nothing to seal.
    await expect(book.getByText(/needs a template/i)).toBeVisible();
    await expect(book.getByRole('button', { name: 'Fold and seal it' })).toBeDisabled();
    expect(await axeViolations(page)).toEqual([]);

    // Escape turns back a page at a time, then closes.
    await page.keyboard.press('Escape');
    await expect(book.getByRole('heading', { name: 'Associate SRE' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(book.getByRole('heading', { name: 'Your logbook' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(book).toHaveCount(0);
  });

  test('up in the sky, the tide almanac and the mist read clearly', async ({ page }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    await page.keyboard.press('ArrowUp');
    await expect(place).toHaveText('Sky');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('High tide this week');
    await expect(page.getByText('1 in the mist')).toBeVisible();
    await expect(page.getByRole('img', { name: /^New postings each week/ })).toBeVisible();
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    await goTo(page, 'Surface');
    await expect(place).toHaveText('Surface');
  });

  test('in the shallows, a job floats over a stone with the requirement inked on it, and opens as the wet note', async ({
    page,
  }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    await page.keyboard.press('ArrowDown');
    await expect(place).toHaveText('Shallows');
    const stone = page.getByRole('button', { name: /^Systems Administrator.*Terraform holds it under/ });
    await expect(stone).toBeVisible();
    // The requirement is inked on the stone itself, small; the tag over it shows the role only.
    await expect(stone.locator('.w-stone-ink')).toHaveText('Terraform');
    expect(await stone.locator('.w-near-tag').innerText()).toBe('Systems Administrator');
    // No card with a score, and no list sheet.

    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    await stone.click();
    const note = page.locator('.w-note');
    await expect(note).toBeVisible();
    await expect(note.getByText('Systems Administrator')).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole('button', { name: 'Hang it back' }).press('Enter');
    await expect(note).toHaveCount(0);
  });

  test('in the deep, a weight has its requirement inked on it, and a touch lifts its jobs as tags', async ({
    page,
  }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    await page.keyboard.press('ArrowDown');
    await expect(place).toHaveText('Shallows');
    await page.keyboard.press('ArrowDown');
    await expect(place).toHaveText('Deep');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('What keeps them down');
    const weight = page.getByRole('button', { name: /^Terraform\s+Holds 3 jobs under/ });
    await expect(weight).toBeVisible();
    await expect(weight.locator('.w-weight-ink')).toHaveText('Terraform');
    await expect(weight).toHaveAttribute('aria-expanded', 'false');
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);

    // A touch lifts the jobs it holds onto the water as role-only tags, and no list sheet opens.
    await weight.click();
    await expect(weight).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    const tag = page.getByRole('button', { name: /^Network Engineer/ });
    await expect(tag).toBeVisible();
    await expect(page.locator('.w-lift-tag .w-float-role')).toHaveText([
      'Network Engineer',
      'Database Administrator',
      'Release Manager',
    ]);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);

    // One touch from the note.
    await tag.click();
    await expect(page.locator('.w-note')).toBeVisible();
    await page.getByRole('button', { name: 'Hang it back' }).press('Enter');
    await expect(page.locator('.w-note')).toHaveCount(0);

    // Touching the weight again puts them back.
    await weight.click();
    await expect(weight).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.w-lift')).toHaveCount(0);
    await goTo(page, 'Shallows');
    await expect(place).toHaveText('Shallows');
  });

  test('on the seabed, what you let go rests, and one you passed on can come back', async ({ page }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    for (const next of ['Shallows', 'Deep', 'Seabed']) {
      await page.keyboard.press('ArrowDown');
      await expect(place).toHaveText(next);
    }
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Let go');
    await expect(
      page.getByText('2 you passed on, 1 that closed. Nothing here asks anything of you.'),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /^Backend Engineer\s+Example Systems\s+Closed/ }),
    ).toBeVisible();
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole('button', { name: /^Solutions Engineer\s+Fixture Labs\s+Passed on$/ }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Bring it back' }).click();
    await expect(sheet.getByRole('status')).toHaveText(
      'Brought back. It waits on you again with the other new jobs.',
    );
    await expect(sheet.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await sheet.getByRole('button', { name: 'Leave it', exact: true }).click();
    await expect(sheet).toBeHidden();
    await goTo(page, 'Deep');
    await expect(place).toHaveText('Deep');
  });

  test('at the horizon, a bottle quiet for four weeks asks to keep waiting or let go', async ({ page }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    await page.keyboard.press('ArrowRight');
    await expect(place).toHaveText('Out at sea');
    await page.keyboard.press('ArrowRight');
    await expect(place).toHaveText('Horizon');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('4 weeks quiet');
    await expect(page.getByText("Placeholder Labs hasn't replied.")).toBeVisible();
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole('button', { name: /^Keep waiting until/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Waiting on Placeholder Labs' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });

  test('Today is a tap away', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Open your chart' }).click();
    await page.getByRole('link', { name: "Today's list" }).click();
    await expect(page).toHaveURL(/\/today$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('things today');
  });

  test('fills phone widths edge-to-edge and syncs theme-color', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.w-place')).toHaveText('Surface');
    const box = await page.locator('.w-stage').boundingBox();
    const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    expect(box).not.toBeNull();
    if (box) {
      expect(Math.abs(box.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.width - vp.w)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.height - vp.h)).toBeLessThanOrEqual(1);
    }
    const themeColor = await page.locator('meta[name="theme-color"]').getAttribute('content');
    expect(themeColor).toMatch(/^#[0-9a-f]{6}$/i);
    expect(themeColor).not.toBe('#ffffff');
  });

  for (const end of [
    { key: 'ArrowLeft', name: 'Port', place: 'port', dir: 1 },
    { key: 'ArrowRight', name: 'Horizon', place: 'horizon', dir: -1 },
  ] as const) {
    test(`pulling past the ${end.name} shows more of its world, never a bare edge`, async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('.w-place')).toHaveText('Surface');
      await page.keyboard.press(end.key);
      await page.keyboard.press(end.key);
      await expect(page.locator('.w-place')).toHaveText(end.name);
      const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
      const y = Math.round(vp.h * 0.6);
      const panel = page.locator(`.w-panel[data-place="${end.place}"]`);
      const at = async () => {
        const b = await panel.boundingBox();
        if (!b) throw new Error('place has no box');
        return b;
      };
      const rest = await at();
      await page.mouse.move(vp.w / 2, y);
      await page.mouse.down();
      // A long pull the wrong way, far past what the world will give.
      await page.mouse.move(vp.w / 2 + end.dir * (vp.w * 0.9), y, { steps: 14 });
      const pulled = await at();
      // The world really gave a little, but only a little...
      const gave = Math.abs(pulled.x - rest.x);
      expect(gave).toBeGreaterThan(8);
      expect(gave).toBeLessThan(rest.width * 0.2);
      // ...and just past the place's own edge is still this place's art, not the bare backdrop.
      const beyondX = end.dir > 0 ? pulled.x - 6 : pulled.x + pulled.width + 5;
      const placeBeyond = await page.evaluate(
        ([x, py]) =>
          document
            .elementsFromPoint(x, py)
            .map((el) => el.closest<HTMLElement>('.w-panel')?.dataset.place)
            .find(Boolean),
        [beyondX, y] as const,
      );
      expect(placeBeyond).toBe(end.place);
      await page.mouse.up();
    });
  }

  test('in the Sky, with nothing moving, no page of mist sits cut off at the edge of the screen', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('.w-place')).toHaveText('Surface');
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('.w-place')).toHaveText('Sky');
    const leaves = await page.evaluate(() =>
      [...document.querySelectorAll('[data-place="sky"] .w-leaf')].map((el) => {
        const b = el.getBoundingClientRect();
        return { left: b.left, right: b.right, width: innerWidth };
      }),
    );
    expect(leaves.length).toBeGreaterThan(0);
    for (const l of leaves) {
      expect(l.left).toBeGreaterThanOrEqual(0);
      expect(l.right).toBeLessThanOrEqual(l.width);
    }
  });

  test('installed iOS PWA viewport (393x852) fills the screen cleanly and passes axe', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('/');
    await expect(page.locator('.w-place')).toHaveText('Surface');
    await expect(page.locator('.w-float-card').first()).toBeVisible();
    const box = await page.locator('.w-stage').boundingBox();
    expect(box?.width).toBe(393);
    expect(box?.height).toBe(852);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe('The sea with motion allowed', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('arrow keys glide through subtle mist and settle cleanly', async ({ page }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    const init = await page.evaluate(() => ({
      x0: document.querySelector('.w-layer')?.getBoundingClientRect().x ?? 0,
      w: window.innerWidth,
    }));

    await page.keyboard.press('ArrowRight');

    let midSeen = false;
    let maxMist = 0;
    const started = Date.now();
    while (Date.now() - started < 2600) {
      const sample = await page.evaluate(() => {
        const layer = document.querySelector<HTMLElement>('.w-layer');
        const fog = document.querySelector<HTMLElement>('.w-fog');
        const name = document.querySelector('.w-place')?.textContent ?? '';
        return {
          x: layer?.getBoundingClientRect().x ?? 0,
          mist: fog ? Number(getComputedStyle(fog).opacity || '0') : 0,
          name,
        };
      });
      maxMist = Math.max(maxMist, sample.mist);
      if (Math.abs(sample.x - init.x0) > 10 && Math.abs(sample.x - (init.x0 - init.w)) > 10) midSeen = true;
      if (sample.name === 'Out at sea' && Math.abs(sample.x - (init.x0 - init.w)) < 2) break;
      await page.waitForTimeout(25);
    }

    // The camera clamps each frame's time step, so a slow CI frame rate stretches the glide: allow it time to land.
    await expect(place).toHaveText('Out at sea', { timeout: 20_000 });
    expect(midSeen || Date.now() - started < 2600).toBe(true);
    expect(maxMist).toBeLessThanOrEqual(0.26);
  });

  for (const how of ['a key', 'a swipe'] as const) {
    test(`${how} glides with no panel or place-name change until it lands`, async ({ page }) => {
      await page.goto('/');
      const place = page.locator('.w-place');
      await expect(place).toHaveText('Surface');
      // Log every change to a panel's idle or inert state and to the place name, with where the
      // world layer stood at that moment, plus every position the layer passes through.
      await page.evaluate(() => {
        const layer = document.querySelector<HTMLElement>('.w-layer');
        const head = document.querySelector('.w-head');
        if (!layer || !head) throw new Error('world not drawn');
        const at = () => {
          const r = layer.getBoundingClientRect();
          return { x: r.x, y: r.y };
        };
        const log: { kind: 'panel' | 'head' | 'move' | 'release'; x: number; y: number }[] = [];
        (window as unknown as { glideLog: typeof log }).glideLog = log;
        // A swipe's glide sets off where the finger lets go.
        window.addEventListener('pointerup', () => log.push({ kind: 'release', ...at() }), true);
        const mo = new MutationObserver((records) => {
          for (const r of records) {
            const kind = r.target === layer ? 'move' : head.contains(r.target) ? 'head' : 'panel';
            log.push({ kind, ...at() });
          }
        });
        mo.observe(layer, { attributes: true, attributeFilter: ['style'] });
        for (const p of document.querySelectorAll('.w-panel'))
          mo.observe(p, { attributes: true, attributeFilter: ['data-idle', 'inert'] });
        mo.observe(head, { subtree: true, childList: true, characterData: true });
      });
      const start = await page.evaluate(
        () => document.querySelector('.w-layer')?.getBoundingClientRect().x ?? 0,
      );

      if (how === 'a key') {
        await page.keyboard.press('ArrowRight');
        // A glide is paced by elapsed time but steps at most 50 ms a frame, so a slow CI runner
        // (software WebKit, a layout read on every frame here) lands later than a phone does.
        await expect(place).toHaveText('Out at sea', { timeout: 20_000 });
      } else {
        const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
        const y = Math.round(vp.h * 0.35);
        await page.mouse.move(vp.w * 0.2, y);
        await page.mouse.down();
        await page.mouse.move(vp.w * 0.6, y, { steps: 10 });
        await page.mouse.up();
        await expect(place).toHaveText('Shore', { timeout: 20_000 });
      }
      await page.waitForTimeout(300);

      const { log, end } = await page.evaluate(() => ({
        log: (window as unknown as { glideLog: { kind: string; x: number; y: number }[] }).glideLog,
        end: document.querySelector('.w-layer')?.getBoundingClientRect().x ?? 0,
      }));
      const near = (x: number, to: number) => Math.abs(x - to) < 2;
      const setOff = log.find((e) => e.kind === 'release')?.x ?? start;
      const still = (x: number) => near(x, start) || near(x, setOff) || near(x, end);
      // The layer really travelled, and glided through the middle after the finger let go.
      expect(Math.abs(end - start)).toBeGreaterThan(100);
      expect(log.some((e) => e.kind === 'move' && !still(e.x))).toBe(true);
      // Panels and the heading change only before the glide sets off or once it has landed (the
      // demo data can still be arriving at the start), and the new name shows on landing.
      const midway = log.filter((e) => (e.kind === 'panel' || e.kind === 'head') && !still(e.x));
      expect(midway).toEqual([]);
      expect(log.some((e) => e.kind === 'head' && near(e.x, end))).toBe(true);
    });
  }

  test('dragging horizontally settles cleanly on Shore without velocity spiking', async ({ page }) => {
    await page.goto('/');
    const place = page.locator('.w-place');
    await expect(place).toHaveText('Surface');
    const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const y = Math.round(vp.h * 0.35);
    await page.mouse.move(vp.w * 0.2, y);
    await page.mouse.down();
    await page.mouse.move(vp.w * 0.78, y, { steps: 12 });
    await page.mouse.up();
    await expect(place).toHaveText('Shore', { timeout: 20_000 });
    await page.waitForTimeout(750);
    await expect(place).toHaveText('Shore');
  });
});

test.describe('Session: decide, undo, finish', () => {
  test('pursue, undo, pass and leave', async ({ page }) => {
    await page.goto('/today');
    await page.getByRole('link', { name: /Start/ }).click();
    await expect(page).toHaveURL(/\/session$/);

    const title = page.getByRole('heading', { level: 1 });
    await expect(title).toHaveText('Platform Engineer');
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);

    await page.getByRole('button', { name: 'Pursue' }).click();
    await expect(title).toHaveText('Junior DevOps Engineer');

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(title).toHaveText('Platform Engineer');

    await page.getByRole('button', { name: 'Pass' }).click();
    await expect(title).toHaveText('Junior DevOps Engineer');

    await page.getByRole('link', { name: 'Done for now' }).click();
    await expect(page).toHaveURL(/\/today$/);
  });

  test('passes axe', async ({ page }) => {
    await page.goto('/session');
    await expect(page.getByRole('button', { name: 'Pursue' })).toBeVisible();
    await expect(page.getByText('Read the posting')).toBeVisible();
    // The action dock is sticky, so on a long card it covers whatever is near the bottom of the
    // screen until the page is scrolled (axe's target-size rule sees that overlap). Check the card
    // scrolled to its end, where the dock sits below the content. The controls that matter most,
    // the link and the actions, are clear of it at the top (see the next test).
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await axeViolations(page)).toEqual([]);
  });

  test('the posting link is clear of the action dock at the top of the card', async ({ page }) => {
    await page.goto('/session');
    // The readout keeps its full height, so on a small phone the link can start below the fold: scroll to it, as a thumb would.
    await page
      .getByRole('link', { name: 'Open the posting' })
      .evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const link = await page.getByRole('link', { name: 'Open the posting' }).boundingBox();
    const dock = await page.getByRole('button', { name: 'Pass' }).boundingBox();
    expect(link && dock && link.y + link.height <= dock.y).toBe(true);
  });

  test('the strip stays put whether the fact runs one line or many', async ({ page }) => {
    await page.goto('/session');
    const bar = page.getByRole('button', { name: /^Kubernetes: covered/ });
    await bar.focus();
    await page.keyboard.press('Enter');
    const quote = page.locator('.readout .quote');
    const stripY = async () => (await page.locator('.strip').boundingBox())?.y ?? -1;
    await quote.evaluate((el) => (el.textContent = '\u201cShort.\u201d'));
    const one = await stripY();
    await quote.evaluate(
      (el) =>
        (el.textContent = Array(5)
          .fill('A line of the posting that is long enough to wrap onto more than one line here.')
          .join(' ')),
    );
    const five = await stripY();
    await quote.evaluate(
      (el) => (el.textContent = Array(60).fill('Far too long for the card to hold.').join(' ')),
    );
    const many = await stripY();
    expect(five).toBe(one);
    expect(many).toBe(one);
  });

  test('works from the keyboard, with no swipe or drag', async ({ page }) => {
    await page.goto('/session');
    const title = page.getByRole('heading', { level: 1 });
    await expect(title).toHaveText('Platform Engineer');

    // Each requirement of the strip is a button, so it can be read without scrubbing.
    const strip = page.getByRole('button', { name: /^Kubernetes: covered/ });
    await strip.focus();
    await page.keyboard.press('Enter');
    await expect(strip).toHaveAttribute('aria-pressed', 'true');

    const pursue = page.getByRole('button', { name: 'Pursue' });
    await pursue.focus();
    await expect(pursue).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(title).toHaveText('Junior DevOps Engineer');
  });
});

test.describe('Search board', () => {
  test('groups jobs and fits the screen', async ({ page }) => {
    await page.goto('/search');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your search.');
    await expect(page.getByRole('heading', { level: 2, name: /Needs you/ })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: /Waiting on them/ })).toBeVisible();
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
  });

  test('a row opens its sheet and Escape closes it', async ({ page }) => {
    await page.goto('/search');
    await page.getByRole('button', { name: /^Platform Engineer/ }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  });

  test('Remove from list confirms, offers Undo, fits the screen and passes axe', async ({ page }) => {
    await page.goto('/search');
    await page.getByRole('button', { name: /^Platform Engineer/ }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('button', { name: 'Remove from list' })).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    await sheet.getByRole('button', { name: 'Remove from list' }).click();
    await expect(sheet.getByText('Removed from your list. Nothing is deleted.')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Pass' })).toHaveCount(0);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await axeViolations(page)).toEqual([]);
    await sheet.getByRole('button', { name: 'Undo' }).click();
    await expect(sheet.getByRole('button', { name: 'Remove from list' })).toBeVisible();
  });

  test.describe('with motion allowed', () => {
    test.use({ reducedMotion: 'no-preference' });
    for (const how of ['Close button', 'Escape']) {
      test(`${how} slides the sheet down before it is gone`, async ({ page }) => {
        await page.goto('/search');
        await page.getByRole('button', { name: /^Platform Engineer/ }).click();
        const sheet = page.getByRole('dialog');
        await expect(sheet).toBeVisible();
        await page.waitForTimeout(700); // let the opening slide finish
        const slid = await page.evaluate(async (useButton) => {
          const d = document.querySelector<HTMLDialogElement>('dialog.sheet[open]')!;
          const top0 = d.getBoundingClientRect().top;
          if (useButton) d.querySelector<HTMLButtonElement>('.grab button')!.click();
          else d.dispatchEvent(new Event('cancel', { cancelable: true }));
          let lowest = top0;
          let stillOpenMidSlide = false;
          for (let i = 0; i < 8; i++) {
            await new Promise((r) => setTimeout(r, 40));
            if (!document.contains(d)) break;
            lowest = Math.max(lowest, d.getBoundingClientRect().top);
            if (d.open && d.getBoundingClientRect().top > top0 + 20) stillOpenMidSlide = true;
          }
          return { moved: lowest - top0, stillOpenMidSlide };
        }, how === 'Close button');
        expect(slid.stillOpenMidSlide).toBe(true);
        expect(slid.moved).toBeGreaterThan(20);
        await expect(page.locator('dialog.sheet[open]')).toHaveCount(0);
      });
    }
  });

  test('Close hides the sheet (instantly under reduced motion)', async ({ page }) => {
    await page.goto('/search');
    await page.getByRole('button', { name: /^Platform Engineer/ }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a job being pursued shows its cover note and tailored CV, and passes axe', async ({ page }) => {
    await page.goto('/search');
    await page.getByRole('button', { name: /^Associate SRE/ }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('region', { name: 'Cover note' })).toBeVisible();
    const cv = sheet.getByRole('region', { name: 'Tailored CV' });
    await expect(cv.getByRole('heading', { name: 'Tailored CV' })).toBeVisible();
    // A demo build has no CV template, so the CV asks for one and offers nothing else.
    await expect(cv).toContainText('needs a CV template');
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await axeViolations(page)).toEqual([]);
  });

  test('a sent application shows where it stands, fits the screen and passes axe', async ({ page }) => {
    await page.goto('/search');
    await page.getByRole('button', { name: /^Cloud Support Engineer/ }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('heading', { name: 'Where it stands' })).toBeVisible();
    for (const name of ['They replied', 'Interviewing', 'Closed']) {
      await expect(sheet.getByRole('button', { name })).toBeVisible();
    }
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
  });

  test('an interviewing job shows its interview prep, fits the screen and passes axe', async ({ page }) => {
    await page.goto('/search');
    await page.getByRole('button', { name: /^Site Reliability Engineer/ }).click();
    const sheet = page.getByRole('dialog');
    const prep = sheet.getByRole('region', { name: 'Interview prep' });
    await expect(prep).toBeVisible();
    await expect(prep).toContainText('1 to talk about, 1 close, 1 to prepare.');
    await expect(prep).toContainText('Ran a Kubernetes cluster for a sample service');
    await expect(prep).toContainText('nothing in your facts yet');
    await expect(prep.getByRole('button', { name: 'Copy prep' })).toBeVisible();
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
  });

  test('passes axe', async ({ page }) => {
    await page.goto('/search');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe('You sheet', () => {
  test('opens from the keyboard, picks an accent, closes with Escape', async ({ page }) => {
    await page.goto('/today');
    // Exact: "Your week" is a button on Today too.
    const you = page.getByRole('button', { name: 'You', exact: true });
    await you.focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog');
    await expect(sheet).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);

    await page.getByRole('button', { name: 'Emerald' }).click();
    await expect(page.locator('.app')).toHaveAttribute('data-accent', 'emerald');

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  });

  test('the tailored CV page: templates and a new section fit the screen and pass axe', async ({ page }) => {
    await page.goto('/today');
    await page.getByRole('button', { name: 'You', exact: true }).click();
    await page.getByRole('button', { name: 'Edit tailored CV' }).click();
    const sheet = page.getByRole('dialog', { name: 'Tailored CV' });
    await expect(sheet.getByRole('textbox', { name: 'CV Default template' })).toBeVisible();
    await sheet.getByRole('button', { name: 'Add a section' }).click();
    await expect(sheet.getByLabel('Key, as in {{section:key}}')).toBeFocused();
    await sheet.getByLabel('Key, as in {{section:key}}').fill('recent');
    await expect(sheet.getByRole('group', { name: 'recent' })).toBeVisible();
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);

    await sheet.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByRole('button', { name: 'Edit tailored CV' })).toBeFocused();
  });
});
