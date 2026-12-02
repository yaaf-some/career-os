import { expect, test, type Page, type Route } from '@playwright/test';

async function noSidewaysScroll(page: Page, name: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name} overflows horizontally`).toBeLessThanOrEqual(0);
}

test('edits profile & project docs on real disk API and supports print without Google', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.addInitScript(() => {
    (window as unknown as { __printedProfile: string[] }).__printedProfile = [];
    window.print = () => {
      const root = document.getElementById('print-root');
      (window as unknown as { __printedProfile: string[] }).__printedProfile.push(
        root?.textContent ?? '',
      );
    };
  });

  await page.goto('/profile');
  const card = page.getByTestId('profile-doc-identity');
  await expect(card).toBeVisible();
  await expect(page.getByText('Disk writable')).toBeVisible();

  const initialRes = await page.request.get('/api/profile/docs/identity');
  const initialDoc = (await initialRes.json()) as { body_markdown: string; content_sha256: string };

  try {
    // Switch to Markdown mode, edit, save, and verify persistence on reload.
    await card.getByRole('radio', { name: 'Markdown' }).click();
    const box = card.getByRole('textbox', { name: /Identity Markdown source/i });
    await box.fill('# E2E Candidate\n\nFocus: Distributed systems in Rust.\n');
    await card.getByRole('button', { name: /^Save$/i }).click();
    await expect(card.getByText('Saved', { exact: true })).toBeVisible();

    await page.reload();
    const reloadedCard = page.getByTestId('profile-doc-identity');
    await expect(reloadedCard).toContainText('Distributed systems in Rust.');

    // Print populates #print-root synchronously.
    await reloadedCard.getByRole('button', { name: /Print \/ Save PDF/i }).click();
    const printed = await page.evaluate(
      () => (window as unknown as { __printedProfile: string[] }).__printedProfile,
    );
    expect(printed.at(-1)).toContain('Distributed systems in Rust.');

    // Create and delete a project doc on real disk.
    await page.getByRole('button', { name: 'New project doc' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Project title').fill('E2E Project Report');
    await dialog.getByRole('button', { name: 'Create project doc' }).click();

    const projSlug = 'e2e-project-report';
    const projCard = page.getByTestId(`profile-doc-project:${projSlug}`);
    await expect(projCard).toBeVisible();

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(300);
      await noSidewaysScroll(page, `profile ${scheme}`);
      await page.screenshot({
        path: `artifacts/unit7-files-${info.project.name}-${scheme}.png`,
        fullPage: true,
      });
    }
    await page.emulateMedia({ colorScheme: 'light' });

    await projCard.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete file' }).click();
    await expect(page.getByTestId('profile-doc-identity')).toBeVisible();

    await page.getByTestId('profile-rules').getByRole('button', { name: /Targeting/ }).click();
    await noSidewaysScroll(page, 'rules open');
  } finally {
    // Restore identity.md cleanly in case other specs use the shared fixture directory.
    const latest = await page.request.get('/api/profile/docs/identity');
    if (latest.ok()) {
      const latestDoc = (await latest.json()) as { content_sha256: string };
      await page.request.put('/api/profile/docs/identity', {
        data: {
          body_markdown: initialDoc.body_markdown,
          expected_hash: latestDoc.content_sha256,
        },
      });
    }
  }
  expect(errors).toEqual([]);
});

test('handles 409 DOC_CONFLICT, read-only banner, and legacy SQLite draft dismissal', async ({
  page,
}) => {
  let docState = {
    key: 'identity',
    title: 'Identity',
    category: 'profile',
    slug: null,
    filename: 'identity.md',
    path: 'profile/identity.md',
    status: 'verified',
    markdown: '# Identity\n',
    frontmatter_yaml: 'status: verified',
    body_markdown: '# Identity\n',
    content_sha256: 'hash-a',
    updated_at: '2026-12-01T10:00:00Z',
    exists_on_disk: true,
    editable: true,
    docs_writable: true,
    docs_writable_reason: null as string | null,
    tbd_count: 1,
    never_in_resumes: false,
    legacy_sqlite_override: {
      file_key: 'identity',
      title: 'Identity',
      status: 'verified',
      markdown: '# Legacy SQLite Note\n',
      synced_at: '2026-11-28T00:00:00Z',
    } as {
      file_key: string;
      title: string;
      status: string;
      markdown: string;
      synced_at: string;
    } | null,
  };
  let conflictOnce = true;

  await page.route('**/api/profile/docs**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/api/profile/docs' && req.method() === 'GET') {
      return route.fulfill({
        json: {
          documents: [docState],
          rules: [],
          docs_writable: docState.docs_writable,
          docs_writable_reason: docState.docs_writable_reason,
          warnings: [],
        },
      });
    }
    if (path === '/api/profile/docs/identity/legacy' && req.method() === 'DELETE') {
      docState = { ...docState, legacy_sqlite_override: null };
      return route.fulfill({ json: docState });
    }
    if (path === '/api/profile/docs/identity' && req.method() === 'PUT') {
      const payload = req.postDataJSON() as { body_markdown: string; expected_hash?: string };
      if (conflictOnce) {
        conflictOnce = false;
        return route.fulfill({
          status: 409,
          json: {
            error: 'Document was modified on disk since you opened it.',
            code: 'DOC_CONFLICT',
            current_hash: 'hash-b',
            body_markdown: '# Disk change from claude\n',
            frontmatter_yaml: 'status: verified',
            updated_at: '2026-12-01T10:05:00Z',
          },
        });
      }
      expect(payload.expected_hash).toBe('hash-b');
      docState = {
        ...docState,
        body_markdown: payload.body_markdown,
        content_sha256: 'hash-c',
      };
      return route.fulfill({ json: docState });
    }
    return route.continue();
  });

  await page.goto('/profile');
  const card = page.getByTestId('profile-doc-identity');
  await expect(card.getByTestId('legacy-sqlite-banner')).toBeVisible();
  await card.getByRole('button', { name: 'Discard SQLite draft' }).click();
  await expect(card.getByTestId('legacy-sqlite-banner')).toHaveCount(0);

  await card.getByRole('radio', { name: 'Markdown' }).click();
  await card.getByRole('textbox', { name: /Identity Markdown source/i }).fill('# Web UI Edit\n');
  await card.getByRole('button', { name: /^Save$/i }).click();

  const conflict = card.getByTestId('doc-conflict-banner');
  await expect(conflict).toBeVisible();
  await conflict.getByRole('button', { name: 'Overwrite disk' }).click();
  await expect(conflict).toHaveCount(0);
});
