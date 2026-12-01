import { expect, test, type Page, type Route } from '@playwright/test';

// Google can't run here. File-backed states use the real API; connected states
// are mocked, and the API's own Drive handling is covered by Rust fake servers.

async function noSidewaysScroll(page: Page, name: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name} overflows horizontally`).toBeLessThanOrEqual(0);
}

test('shows the profile files the app reads, and offers nothing without Google', async ({
  page,
}, info) => {
  const writes: string[] = [];
  page.on('request', (req) => {
    if (req.method() !== 'GET') writes.push(req.url());
  });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/profile');
    const identity = page.getByTestId('profile-doc-identity');
    await expect(identity.getByText('File on your Mac')).toBeVisible();
    await expect(identity.getByRole('button', { name: /move identity/i })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Move all to Google Docs' })).toBeDisabled();
    await expect(page.getByRole('link', { name: 'Connect Google in Settings' })).toBeVisible();
    await page.getByRole('button', { name: 'Show text in use for Identity' }).click();
    await expect(page.getByRole('region', { name: 'Text in use for Identity' })).toContainText(
      'Synthetic profile',
    );
    await page.getByTestId('profile-rules').getByRole('button', { name: /Targeting/ }).click();
    await page.waitForTimeout(450);
    await noSidewaysScroll(page, `files ${scheme}`);
    await page.screenshot({
      path: `artifacts/unit7-files-${info.project.name}-${scheme}.png`,
      fullPage: true,
    });
  }
  expect(writes).toEqual([]);
});

const base = {
  neverInResumes: false,
  heldBackLines: 0,
  fileExists: true,
  fileStatus: 'verified',
  driveUrl: null,
  syncedAt: null,
  lastError: null,
  canAcceptNewVersion: false,
  moveTitle: null,
};

const linkedFields = {
  source: 'google_doc',
  driveUrl: 'https://docs.google.com/document/d/example/edit',
  syncedAt: '2026-11-28T12:00:00.000Z',
};

function fileDoc(key: string, name: string, extra: object = {}) {
  return {
    ...base,
    key,
    name,
    path: `profile/${key}.md`,
    source: 'file',
    status: 'verified',
    content: '## Sample heading\n- Ran a **made-up** cluster. <img src=x onerror=alert(1)>',
    moveTitle: `Career OS profile: ${name}`,
    ...extra,
  };
}

test('moves, syncs, relabels and unlinks documents', async ({ page }, info) => {
  const documents = [
    fileDoc('identity', 'identity'),
    fileDoc('psych-and-vibe', 'psych-and-vibe', { neverInResumes: true }),
    fileDoc('experience', 'experience', {
      ...linkedFields,
      moveTitle: null,
      heldBackLines: 2,
      lastError:
        'Held back: the new version is much shorter than the last copy (40 characters, was 900). It may be cut off.',
      canAcceptNewVersion: true,
    }),
    fileDoc(
      'projects/an-example-project-with-a-rather-long-file-name',
      'An example project with a rather long name that has to wrap',
    ),
  ];
  const posts: [string, unknown][] = [];
  const body = () => ({
    documents,
    rules: [
      {
        kind: 'skills',
        source: 'app',
        data: { strong_production: { platform: ['Kubernetes', 'A'.repeat(60)] } },
      },
    ],
    destination: {
      label: 'your Career OS output folder in Google Drive',
      folderUrl: 'https://drive.google.com/drive/folders/example',
    },
    warnings: [],
  });

  await page.route('**/api/auth/google/status', (route) =>
    route.fulfill({ json: { connected: true, needs_reconnect: false, missing_scopes: [] } }),
  );
  await page.route('**/api/profile/docs**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') return route.fulfill({ json: body() });
    const payload = request.postDataJSON();
    posts.push([path, payload]);
    if (path.endsWith('/move')) {
      for (const doc of documents.filter((d) => payload.keys.includes(d.key))) {
        Object.assign(doc, linkedFields, { moveTitle: null });
      }
      return route.fulfill({
        json: {
          results: payload.keys.map((key: string) => ({
            key,
            outcome: 'created',
            message: null,
            driveUrl: linkedFields.driveUrl,
          })),
        },
      });
    }
    if (path.endsWith('/sync')) {
      Object.assign(documents[2], { lastError: null, canAcceptNewVersion: false });
      return route.fulfill({ json: { updated: 1, unchanged: 0, failed: 0 } });
    }
    if (path.endsWith('/status')) {
      documents.find((d) => d.key === payload.key)!.status = payload.status;
    }
    if (path.endsWith('/unlink')) {
      Object.assign(documents.find((d) => d.key === payload.key)!, {
        source: 'file',
        driveUrl: null,
      });
    }
    return route.fulfill({ json: body() });
  });

  const shot = async (name: string, fullPage = false) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(450);
      await noSidewaysScroll(page, name);
      await page.screenshot({
        path: `artifacts/unit7-${name}-${info.project.name}-${scheme}.png`,
        fullPage,
      });
    }
  };

  await page.goto('/profile');
  const experience = page.getByTestId('profile-doc-experience');
  await expect(experience.getByText(/still using the last good copy/)).toBeVisible();
  await expect(experience.getByRole('link', { name: 'Open in Google Docs' })).toBeVisible();
  await shot('linked-error', true);

  await experience.getByRole('button', { name: 'Use the new version' }).click();
  await expect(experience.getByText(/still using the last good copy/)).toBeHidden();
  expect(posts.at(-1)).toEqual([
    '/api/profile/docs/sync',
    { key: 'experience', acceptNewVersion: true },
  ]);

  // The dialog lists what will be made and where; cancelling makes nothing.
  const sent = posts.length;
  await page.getByRole('button', { name: 'Move all to Google Docs' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Career OS profile: identity')).toBeVisible();
  await expect(dialog.getByRole('link', { name: /output folder/ })).toBeVisible();
  await shot('move-dialog');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(posts.length).toBe(sent);

  await page.getByRole('button', { name: 'Move Identity to Google Docs' }).click();
  await dialog.getByRole('button', { name: 'Create 1 Google Doc' }).click();
  await expect(page.getByTestId('move-results')).toContainText('Google Doc created and linked');
  expect(posts.at(-1)).toEqual(['/api/profile/docs/move', { keys: ['identity'] }]);

  const identity = page.getByTestId('profile-doc-identity');
  await identity.getByRole('combobox', { name: 'Status of Identity' }).click();
  await page.getByRole('option', { name: 'TBD (leave out)' }).click();
  await expect(identity.getByText('TBD', { exact: true }).first()).toBeVisible();
  expect(posts.at(-1)).toEqual(['/api/profile/docs/status', { key: 'identity', status: 'tbd' }]);

  await identity.getByRole('button', { name: 'Unlink Identity' }).click();
  await expect(dialog.getByText(/Google Doc stays in your Drive/)).toBeVisible();
  await expect(dialog.getByText(/would be used again/)).toBeVisible();
  await shot('unlink-dialog');
  await dialog.getByRole('button', { name: 'Unlink', exact: true }).click();
  await expect(identity.getByText('File on your Mac')).toBeVisible();

  await page.getByRole('button', { name: 'Show text in use for Experience' }).click();
  const region = page.getByRole('region', { name: 'Text in use for Experience' });
  // Markup in a document is shown, never run.
  await expect(region).toContainText('<img src=x onerror=alert(1)>');
  await expect(region.locator('img')).toHaveCount(0);
  await region.scrollIntoViewIfNeeded();
  await shot('content');
});
