import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// The Wheelhouse is a static page with no build, so the test serves its folder straight from disk
// and answers GitHub with a fixture shaped like scripts/roadmap.mjs writes the Studio status issue.
const HUT = fileURLToPath(new URL('../../wheelhouse/', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webp': 'image/webp',
};

const job = (id: string, tag: string, title: string, state: string) => ({
  id,
  tag,
  title,
  state,
  done: state === 'done',
  body: ['Done when: it is'],
});
const BOARD = {
  stage: 'S9 · Fixture stage',
  blocked: ['S9-02 Pick the harbour lamp colour'],
  jobs: [
    job('S9-01', 'cloud', 'Mend the north jetty', 'done'),
    job('S9-02', 'owner', 'Pick the harbour lamp colour', 'owner'),
    job('S9-03', 'mac', 'Time the ferry crossing', 'ready'),
  ],
};
const ISSUE = {
  user: { login: 'github-actions[bot]' },
  body: `## S9\n\n1 of 3 tasks done. Updated 2030-03-04 05:06 UTC.\n\n\`\`\`json\n${JSON.stringify(BOARD)}\n\`\`\`\n`,
};

async function openHut(page: Page, issue: { status: number; json: unknown }) {
  await page.route('https://fonts.googleapis.com/**', (r) =>
    r.fulfill({ body: '', contentType: 'text/css' }),
  );
  await page.route('https://api.github.com/**', (r) =>
    r.fulfill({ ...issue, headers: { 'access-control-allow-origin': '*' } }),
  );
  await page.route('http://wheelhouse.test/**', async (r) => {
    const name = new URL(r.request().url()).pathname.slice(1) || 'index.html';
    const file = path.join(HUT, name);
    if (name === 'favicon.ico') return r.fulfill({ status: 204 });
    await r.fulfill({ body: await readFile(file), contentType: TYPES[path.extname(file)] });
  });
  await page.goto('http://wheelhouse.test/?flat=1');
}

test('the hut chalks up the jobs from the Studio status issue', async ({ page }) => {
  await openHut(page, { status: 200, json: ISSUE });
  const chits = page.locator('.chit');
  await expect(chits).toHaveCount(3);
  await expect(page.locator('.chit[data-job="S9-01"]')).toHaveClass(/done/);
  await expect(page.locator('.chit[data-job="S9-03"]')).not.toHaveClass(/done/);
  await expect(page.locator('.chit[data-job="S9-03"] .ttl')).toContainText('Time the ferry');
  await expect(page.locator('.hd-open')).toContainText('(2)');
  await expect(page.locator('.stampline')).toContainText('4 Mar');
});

test('the hut ignores an issue the status workflow did not write', async ({ page }) => {
  await openHut(page, { status: 200, json: { ...ISSUE, user: { login: 'someone-else' } } });
  await expect(page.locator('.chit').first()).toBeAttached();
  await expect(page.locator('.chit[data-job="S9-01"]')).toHaveCount(0);
});
