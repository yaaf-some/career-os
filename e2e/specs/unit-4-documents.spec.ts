import { expect, test, type Page } from '@playwright/test';

async function expectNoSidewaysScroll(page: Page, where: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${where} overflows horizontally`).toBeLessThanOrEqual(0);
}

async function snapshot(page: Page, name: string, project: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(350);
    await page.screenshot({
      path: `artifacts/unit4-${name}-${project}-${scheme}.png`,
      fullPage: true,
    });
    await expectNoSidewaysScroll(page, name);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

async function openDocuments(page: Page, jobId: string) {
  await page.goto(`/jobs/${jobId}`);
  await page.getByRole('tab', { name: 'Documents' }).click();
  return page.getByTestId('documents-tab');
}

async function addJob(page: Page, slug: string) {
  const added = await page.request.post('/api/jobs', {
    data: {
      url: `https://example.com/jobs/${slug}`,
      company: `Studio Fixtures ${slug}`,
      title: `Studio Engineer ${slug}`,
    },
  });
  expect(added.ok()).toBeTruthy();
  return (await added.json()).id as string;
}

test('standing instructions are saved and a run fails fast without Google', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const id = await addJob(page, `unit4-live-${info.project.name}`);

  try {
    let tab = await openDocuments(page, id);
    await expect(tab.getByText('Not yet tailored.')).toBeVisible();
    await tab.getByText('Standing instructions', { exact: true }).click();
    const standing = tab.getByRole('textbox', { name: 'Standing instructions' });
    await standing.fill('Plain language, no buzzwords.');
    await tab.getByRole('button', { name: 'Save standing instructions' }).click();
    await expect(tab.getByText('On for every job')).toBeVisible();

    tab = await openDocuments(page, id);
    await tab.getByText('Standing instructions', { exact: true }).click();
    await expect(tab.getByRole('textbox', { name: 'Standing instructions' })).toHaveValue(
      'Plain language, no buzzwords.',
    );

    await tab.getByRole('button', { name: '+ Keep the resume to one page' }).click();
    await expect(tab.getByRole('textbox', { name: 'Instructions for this version' })).toHaveValue(
      'Keep the resume to one page.',
    );
    await tab.getByRole('button', { name: 'Tailor to Google Docs' }).click();
    await page.getByRole('button', { name: 'Create Docs' }).click();
    await expect(tab.getByRole('alert')).toContainText('Connect Google in Settings first');
    await snapshot(page, 'empty', info.project.name);
  } finally {
    // Every spec shares one database, and a queued job would join the triage deck.
    expect((await page.request.delete(`/api/jobs/${id}?confirm=true`)).ok()).toBeTruthy();
    await page.request.put('/api/tailor/preferences', { data: { standing_instructions: '' } });
  }
  expect(errors).toEqual([]);
});

// Google cannot run locally, so the versions below are answered by the test.
test('preview, switch, rename and regenerate versions', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const id = await addJob(page, `unit4-mock-${info.project.name}`);

  const version = (number: number, extra: object = {}) => ({
    id: `run-${number}`,
    number,
    tier: 'deep',
    provider: 'claude',
    model: 'a-rather-long-model-name-that-has-to-wrap',
    created_at: `2026-11-2${number}T18:30:00Z`,
    label: null,
    instructions: null,
    standing_instructions: null,
    resume_title: `Resume ${number}`,
    resume_doc_url: `https://docs.google.com/document/d/resume-${number}/edit`,
    cover_letter_title: `Cover ${number}`,
    cover_letter_doc_url: `https://docs.google.com/document/d/cover-${number}/edit`,
    ...extra,
  });
  let versions = [
    version(2, {
      instructions: 'Lead with the platform work.\nKeep the letter short.',
      standing_instructions: 'Plain language, no buzzwords.',
    }),
    version(1, { tier: 'balanced' }),
  ];
  const resume = [
    '# Sample Candidate',
    'you@example.com',
    '## Experience',
    ...Array.from({ length: 14 }, (_, i) => `- **Project ${i + 1}**: ran reliable platform systems for internal teams.`),
    '<img src=x onerror="window.__pwned = true">',
    `https://example.com/${'very-long-path-segment'.repeat(5)}`,
  ].join('\n');

  await page.route(`**/api/jobs/${id}/tailor**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const runId = /\/runs\/([^/]+)$/.exec(path)?.[1];
    if (path.endsWith('/tailor') && request.method() === 'POST') {
      const body = request.postDataJSON();
      expect(body).toEqual({ tier: 'balanced', instructions: 'Warmer letter.' });
      versions = [version(3, { tier: body.tier, instructions: body.instructions }), ...versions];
      return route.fulfill({ json: { tailor_run_id: 'run-3' } });
    }
    if (path.endsWith('/runs')) {
      return route.fulfill({
        json: {
          versions,
          generating: false,
          leftovers: [
            {
              artifact_id: 'orphan',
              kind: 'resume_doc',
              title: 'Resume — Studio Fixtures — Platform Engineer (v2)',
              url: 'https://docs.google.com/document/d/orphan/edit',
              created_at: '2026-11-20T10:00:00Z',
            },
          ],
        },
      });
    }
    const found = versions.find((v) => v.id === runId)!;
    if (request.method() === 'PATCH') {
      found.label = request.postDataJSON().label;
      return route.fulfill({ json: found });
    }
    return route.fulfill({
      json: {
        ...found,
        resume_markdown: resume,
        cover_letter_markdown: `Dear Hiring Team,\n\nLetter for version ${found.number}.`,
        grounded_bullets: [
          {
            id: 'b1',
            source_file: 'profile/experience.md',
            section: 'Experience',
            text: 'Ran reliable platform systems.',
            relevance_note: 'Matches the reliability focus.',
          },
        ],
      },
    });
  });

  const tab = await openDocuments(page, id);
  const panel = tab.getByTestId('version-panel');
  const preview = tab.getByTestId('doc-preview');
  await expect(panel.getByRole('heading', { name: 'Version 2' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Open Tailored Resume Doc' })).toHaveAttribute(
    'href',
    /resume-2/,
  );
  await expect(preview).toContainText('Sample Candidate');
  await expect(preview).toContainText('<img src=x');
  await expect(preview.locator('img, a')).toHaveCount(0);
  await expect(panel.getByText('Edits you make in Google Docs are not shown here.')).toBeVisible();
  await snapshot(page, 'versions', info.project.name);

  await panel.getByRole('button', { name: 'Show all of it' }).click();
  await panel.getByRole('radio', { name: 'Cover letter' }).click();
  await expect(preview).toContainText('Letter for version 2.');

  await tab.getByRole('button', { name: /Version 1/ }).click();
  await expect(panel.getByRole('link', { name: 'Open Tailored Cover Letter Doc' })).toHaveAttribute(
    'href',
    /cover-1/,
  );
  await panel.getByRole('button', { name: 'Name this version' }).click();
  await panel.getByRole('textbox', { name: 'Version name' }).fill('The copy I sent to the recruiter');
  await panel.getByRole('button', { name: 'Save name' }).click();
  await expect(
    panel.getByRole('heading', { name: 'The copy I sent to the recruiter' }),
  ).toBeVisible();

  await tab.getByRole('textbox', { name: 'Instructions for this version' }).fill('Warmer letter.');
  await tab.getByRole('radio', { name: 'Balanced' }).click();
  await tab.getByRole('button', { name: 'Regenerate Docs' }).click();
  await page.getByRole('button', { name: 'Create Docs' }).click();
  await expect(panel.getByRole('heading', { name: 'Version 3' })).toBeVisible();
  expect(await page.evaluate(() => (window as { __pwned?: boolean }).__pwned)).toBeUndefined();
  await expectNoSidewaysScroll(page, 'after regenerate');
  expect((await page.request.delete(`/api/jobs/${id}?confirm=true`)).ok()).toBeTruthy();
  expect(errors).toEqual([]);
});
