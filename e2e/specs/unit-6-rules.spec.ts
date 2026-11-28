import { expect, test, type Page } from '@playwright/test';

// Unit 6: targeting and skills forms, YAML import, history and rescoring.

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`scoring and search rules (${scheme})`, async ({ page, request }, info) => {
    // Leave the shared database as the other specs expect it.
    const revert = async () => {
      for (const kind of ['targeting', 'skills']) {
        expect((await request.delete(`/api/rules/${kind}/saved`)).ok()).toBeTruthy();
      }
    };
    await revert();
    await page.emulateMedia({ colorScheme: scheme });
    const shot = (name: string) =>
      page.screenshot({
        path: `artifacts/unit-6/${info.project.name}-${scheme}-${name}.png`,
        animations: 'disabled',
      });

    await page.goto('/settings');
    const card = page.getByTestId('scoring-rules-card');
    await expect(card.getByText('From targeting.yml')).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await noSidewaysScroll(page);
    await shot('1-overview');

    // Import: preview first, with what would be lost.
    await card.getByRole('button', { name: 'Import from my YAML files' }).click();
    const preview = card.getByTestId('import-preview');
    await expect(preview.getByText('primary_roles', { exact: true })).toBeVisible();
    await expect(preview.getByText('Not found in your data folder.')).toBeVisible();
    await preview.scrollIntoViewIfNeeded();
    await noSidewaysScroll(page);
    await shot('2-import-preview');
    await preview.getByRole('button', { name: 'Import targeting' }).click();
    await expect(card.getByText('Saved in the app')).toBeVisible();

    // Edit: chips, weights that must total 100, location policy.
    const roles = card.getByRole('textbox', { name: 'Main role titles' });
    await roles.fill('Example Platform Engineer');
    await roles.press('Enter');
    await card.getByRole('button', { name: /^Score weights/ }).click();
    await card.getByRole('slider', { name: 'Role and stack weight' }).fill('60');
    const saveBar = page.getByTestId('rules-save-bar');
    await expect(saveBar.getByText(/must total 100/)).toBeVisible();
    await expect(saveBar.getByRole('button', { name: 'Save targeting' })).toBeDisabled();
    await card.getByRole('slider', { name: 'Role and stack weight' }).scrollIntoViewIfNeeded();
    await noSidewaysScroll(page);
    // The save bar stays on screen, above the phone's tab bar.
    await expect(saveBar).toBeInViewport();
    await shot('3-weights');
    await card.getByRole('button', { name: 'Balance to 100' }).click();

    await card.getByRole('button', { name: /^Locations/ }).click();
    const metro = card.getByRole('textbox', { name: 'Metro areas for hybrid or on-site' });
    await metro.fill('Example City');
    await metro.press('Enter');
    await card.getByRole('switch', { name: 'Remote roles in the US' }).click();
    await metro.scrollIntoViewIfNeeded();
    await noSidewaysScroll(page);
    await shot('4-locations');

    // A half-typed entry is kept when Save is pressed.
    await card.getByRole('button', { name: /^Search filters/ }).click();
    await card.getByRole('textbox', { name: 'Excluded fields' }).fill('Example field');
    await saveBar.getByRole('button', { name: 'Save targeting' }).click();
    await expect(saveBar).toBeHidden();
    const saved = await (await request.get('/api/rules')).json();
    expect(saved.targeting.rules.location_policy).toMatchObject({
      remote_us: false,
      metro_hybrid_or_onsite: ['Example City'],
    });
    expect(saved.targeting.rules.scanner_filters.excluded_domains).toEqual(['Example field']);
    await card.getByRole('textbox', { name: 'Excluded fields' }).scrollIntoViewIfNeeded();
    await shot('5-filters');

    // Skills by category.
    await card.getByRole('radio', { name: /^Skills/ }).click();
    await card.getByRole('button', { name: 'Add category' }).first().click();
    await card.getByRole('textbox', { name: 'Strong production: name of category 1' }).fill('Platform');
    const skill = card.getByRole('textbox', { name: 'Strong production: skills in Platform' });
    await skill.fill('Kubernetes');
    await skill.press('Enter');
    await skill.scrollIntoViewIfNeeded();
    await noSidewaysScroll(page);
    await shot('6-skills');
    await saveBar.getByRole('button', { name: 'Save skills' }).click();
    await expect(saveBar).toBeHidden();

    // History and YAML copy.
    await card.getByRole('radio', { name: /^Targeting/ }).click();
    await card.getByRole('button', { name: 'History' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('In use')).toBeVisible();
    await shot('7-history');
    await dialog.getByRole('button', { name: 'Restore' }).first().click();
    await expect(dialog).toBeHidden();
    await card.getByRole('button', { name: 'Copy as YAML' }).click();
    await expect(dialog.getByRole('textbox', { name: 'targeting.yml contents' })).toHaveValue(
      /scoring_weights:/,
    );
    await shot('8-yaml');
    await dialog.getByRole('button', { name: 'Close' }).click();

    // Rescore says how many jobs it touches. Not pressed: other specs share the jobs.
    const impact = await (await request.get('/api/rules/rescore-impact')).json();
    const rescore = card.getByRole('button', {
      name: new RegExp(`^Rescore ${impact.awaitingReview} jobs?$`),
    });
    await expect(rescore).toBeVisible();
    await card.getByRole('button', { name: 'Fetch missing descriptions' }).scrollIntoViewIfNeeded();
    await noSidewaysScroll(page);
    await shot('9-rescore');

    // Revert to files from the screen.
    await card.getByRole('button', { name: 'Revert to files' }).click();
    await dialog.getByRole('button', { name: 'Remove app rules' }).click();
    await expect(card.getByText('From targeting.yml')).toBeVisible();

    await revert();
  });
}
