import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrintDocument, ToastProvider, TooltipProvider } from '@/components/ui';
import { ProfileDocsPanel } from '@/features/profile/profile-docs/ProfileDocsPanel';
import type { ProfileDocItem } from '@/features/profile/profile-docs/api';
import { UntrustedMarkdown } from '@/lib/untrusted/UntrustedMarkdown';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function renderUi(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <TooltipProvider>
      <ToastProvider>
        <QueryClientProvider client={client}>{ui}</QueryClientProvider>
      </ToastProvider>
    </TooltipProvider>,
  );
}

const makeDoc = (overrides: Partial<ProfileDocItem> = {}): ProfileDocItem => ({
  key: 'identity',
  title: 'Identity',
  category: 'profile',
  slug: null,
  filename: 'identity.md',
  path: 'profile/identity.md',
  status: 'verified',
  markdown: '---\nstatus: verified\n---\n# Candidate\n',
  frontmatter_yaml: 'status: verified',
  body_markdown: '# Candidate\n',
  content_sha256: 'hash-1',
  updated_at: '2026-12-01T10:00:00Z',
  exists_on_disk: true,
  editable: true,
  docs_writable: true,
  docs_writable_reason: null,
  tbd_count: 0,
  never_in_resumes: false,
  legacy_sqlite_override: null,
  ...overrides,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('profile disk docs editor', () => {
  it('edits in Markdown mode, saves with expected_hash, and recovers from 409 DOC_CONFLICT', async () => {
    const puts: Array<{ expected_hash?: string; body_markdown: string }> = [];
    let currentDoc = makeDoc({ tbd_count: 2 });
    let conflictOnce = true;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/profile/status') {
          return json({
            loaded: true,
            dataDir: '/data',
            docs_writable: true,
            files: [],
            targeting: null,
            projectDocs: [],
            warnings: [],
          });
        }
        if (url === '/api/profile/docs' && (init?.method ?? 'GET') === 'GET') {
          return json({
            documents: [
              currentDoc,
              makeDoc({ key: 'psych-and-vibe', filename: 'psych-and-vibe.md', path: 'profile/psych-and-vibe.md', never_in_resumes: true }),
            ],
            rules: [],
            docs_writable: true,
            docs_writable_reason: null,
            warnings: [],
          });
        }
        if (url === '/api/profile/docs/identity' && init?.method === 'PUT') {
          const payload = JSON.parse(String(init.body)) as {
            expected_hash?: string;
            body_markdown: string;
          };
          puts.push(payload);
          if (conflictOnce) {
            conflictOnce = false;
            return json(
              {
                error: 'Document was modified on disk since you opened it.',
                code: 'DOC_CONFLICT',
                current_hash: 'hash-disk-2',
                body_markdown: '# External edit on disk\n',
                frontmatter_yaml: 'status: verified',
                updated_at: '2026-12-01T11:00:00Z',
              },
              409,
            );
          }
          currentDoc = makeDoc({
            body_markdown: payload.body_markdown,
            content_sha256: 'hash-3',
          });
          return json(currentDoc);
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderUi(<ProfileDocsPanel />);

    await screen.findByText('2 TBD items');
    // Switch to Markdown mode and edit.
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }));
    const textarea = await screen.findByRole('textbox', { name: /Identity Markdown source/i });
    fireEvent.change(textarea, { target: { value: '# Local UI edit\n' } });

    const saveBtn = screen.getByRole('button', { name: /^Save$/i });
    fireEvent.click(saveBtn);

    const conflictBanner = await screen.findByTestId('doc-conflict-banner');
    expect(conflictBanner.textContent).toContain('modified on disk');
    expect(puts[0]?.expected_hash).toBe('hash-1');

    // Choosing Overwrite disk retries with conflict's current_hash.
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite disk' }));
    await waitFor(() => expect(screen.queryByTestId('doc-conflict-banner')).toBeNull());
    expect(puts[1]?.expected_hash).toBe('hash-disk-2');
    expect(puts[1]?.body_markdown).toBe('# Local UI edit\n');
  });

  it('shows read-only guidance and dismisses legacy SQLite override banner', async () => {
    let legacyDismissed = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/profile/status') {
          return json({
            loaded: true,
            dataDir: '/data',
            docs_writable: false,
            docs_writable_reason: 'Read-only mount for UID 65532.',
            files: [],
            targeting: null,
            projectDocs: [],
            warnings: [],
          });
        }
        if (url === '/api/profile/docs/identity/legacy' && init?.method === 'DELETE') {
          legacyDismissed = true;
          return json(
            makeDoc({
              docs_writable: false,
              docs_writable_reason: 'Read-only mount for UID 65532.',
              legacy_sqlite_override: null,
            }),
          );
        }
        if (url === '/api/profile/docs') {
          return json({
            documents: [
              makeDoc({
                docs_writable: false,
                docs_writable_reason: 'Read-only mount for UID 65532.',
                legacy_sqlite_override: legacyDismissed
                  ? null
                  : {
                      file_key: 'identity',
                      title: 'Identity',
                      status: 'verified',
                      markdown: '# Legacy SQLite draft\n',
                      synced_at: '2026-11-28T00:00:00Z',
                    },
              }),
            ],
            rules: [],
            docs_writable: false,
            docs_writable_reason: 'Read-only mount for UID 65532.',
            warnings: [],
          });
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderUi(<ProfileDocsPanel />);

    expect(await screen.findByTestId('docs-readonly-banner')).toBeTruthy();
    expect(screen.getByText(/Read-only mount for UID 65532/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Save$/i })).toBeNull();

    expect(screen.getByTestId('legacy-sqlite-banner')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard SQLite draft' }));
    await waitFor(() => expect(screen.queryByTestId('legacy-sqlite-banner')).toBeNull());
  });

  it('shows markup in UntrustedMarkdown as text and strips unsafe hrefs in PrintDocument', () => {
    const { container } = render(
      <UntrustedMarkdown
        variant="document"
        source={'## Title\n- <img src=x onerror=alert(1)> **bold** [x](javascript:alert(1))'}
      />,
    );
    expect(container.querySelector('img, a, script')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(container.querySelector('strong')?.textContent).toBe('bold');

    render(
      <PrintDocument
        title="Resume"
        markdown={'# Jane Doe\n- Built [Safe](https://example.com) and [Bad](javascript:alert(1))'}
      />,
    );
    const printRoot = document.getElementById('print-root');
    expect(printRoot?.querySelector('h1')?.textContent).toBe('Jane Doe');
    const links = printRoot?.querySelectorAll('a') ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('https://example.com');
  });
});
