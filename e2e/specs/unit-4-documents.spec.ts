import { expect, test, type Page } from '@playwright/test';

async function expectNoSidewaysScroll(page: Page, where: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${where} overflows horizontally`).toBeLessThanOrEqual(0);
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

test('live tailoring works without Google, supports edit, revert, manual versions, paste, and print', async ({
  page,
}, info) => {
  const errors: string[] = [];
  const cspErrors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/csp-report') {
      cspErrors.push(req.postData() ?? 'csp-report');
    }
  });

  await page.addInitScript(() => {
    (window as unknown as { __prints: string[] }).__prints = [];
    window.print = () => {
      const root = document.getElementById('print-root');
      (window as unknown as { __prints: string[] }).__prints.push(
        `${document.title}::${root?.textContent ?? ''}`,
      );
    };
  });

  const id = await addJob(page, `unit4-live-${info.project.name}`);

  try {
    let tab = await openDocuments(page, id);
    await expect(tab.getByText('No versions yet.')).toBeVisible();

    await tab.getByText('Standing instructions', { exact: true }).click();
    const standing = tab.getByRole('textbox', { name: 'Standing instructions' });
    await standing.fill('Plain language, no buzzwords.');
    await tab.getByRole('button', { name: 'Save standing instructions' }).click();
    await expect(tab.getByText('On for every job')).toBeVisible();

    await tab.getByRole('button', { name: '+ Keep the resume to one page' }).click();
    await expect(tab.getByRole('textbox', { name: 'Instructions for this version' })).toHaveValue(
      'Keep the resume to one page.',
    );

    // AI tailor persists locally without Google OAuth or confirmation dialog.
    await tab.getByRole('button', { name: 'Tailor with AI' }).click();
    const preview = tab.getByTestId('doc-preview');
    await expect(preview).toBeVisible();
    await expect(preview.getByText('AI draft')).toBeVisible();

    // Verify Lexical rich-text editor mounted without Trusted Types errors and handles sanitized paste.
    const richBox = preview.locator('[contenteditable="true"]');
    await expect(richBox).toBeVisible();
    await richBox.focus();
    await richBox.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData(
        'text/html',
        '<p><strong>Sanitized Paste</strong><img src=x onerror="window.__pwned=true"><script>window.__pwned=true</script></p>',
      );
      dt.setData('text/plain', 'Sanitized Paste');
      const evt = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      el.dispatchEvent(evt);
    });
    expect(await page.evaluate(() => (window as { __pwned?: boolean }).__pwned)).toBeUndefined();

    // Switch to Markdown mode, edit, save, and verify persistence across reload.
    await preview.getByRole('radio', { name: 'Markdown' }).click();
    const mdSource = preview.getByRole('textbox', { name: /Tailored resume Markdown source/i });
    await mdSource.fill('# Edited Live Resume\n\n- Built resilient Rust workflows.\n');
    await preview.getByRole('button', { name: /^Save$/i }).click();
    await expect(preview.getByText('Edited', { exact: true })).toBeVisible();

    await page.reload();
    await page.getByRole('tab', { name: 'Documents' }).click();
    tab = page.getByTestId('documents-tab');
    await expect(tab.getByTestId('doc-preview')).toContainText('Built resilient Rust workflows.');
    await expect(tab.getByTestId('doc-preview').getByText('Edited', { exact: true })).toBeVisible();

    // Test synchronous PDF print portal.
    await tab.getByTestId('doc-preview').getByRole('button', { name: /Print \/ Save PDF/i }).click();
    const prints = await page.evaluate(
      () => (window as unknown as { __prints: string[] }).__prints,
    );
    expect(prints.length).toBeGreaterThanOrEqual(1);
    expect(prints.at(-1)).toContain('Built resilient Rust workflows.');

    // Revert back to the original AI draft.
    await tab.getByTestId('doc-preview').getByRole('button', { name: /Revert to AI draft/i }).click();
    await expect(tab.getByTestId('doc-preview').getByText('AI draft')).toBeVisible();

    // Create a manual blank version, rename it, then delete it.
    await tab.getByRole('button', { name: /New blank version/i }).click();
    const panel = tab.getByTestId('version-panel');
    await expect(panel.getByRole('heading', { name: 'Version 2' })).toBeVisible();
    await panel.getByRole('button', { name: 'Name version' }).click();
    await panel.getByRole('textbox', { name: 'Version name' }).fill('Manual custom draft');
    await panel.getByRole('button', { name: 'Save name' }).click();
    await expect(panel.getByRole('heading', { name: 'Manual custom draft' })).toBeVisible();

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(300);
      await expectNoSidewaysScroll(page, `documents ${scheme}`);
      await page.screenshot({
        path: `artifacts/unit4-editor-${info.project.name}-${scheme}.png`,
        fullPage: true,
      });
    }
    await page.emulateMedia({ colorScheme: 'light' });

    await panel.getByRole('button', { name: /^Delete$/i }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete version' }).click();
    await expect(panel.getByRole('heading', { name: 'Version 1' })).toBeVisible();
  } finally {
    expect((await page.request.delete(`/api/jobs/${id}?confirm=true`)).ok()).toBeTruthy();
    await page.request.put('/api/tailor/preferences', { data: { standing_instructions: '' } });
  }

  expect(cspErrors).toEqual([]);
  expect(errors).toEqual([]);
});
