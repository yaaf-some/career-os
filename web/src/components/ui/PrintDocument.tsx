import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createPortal } from 'react-dom';
import { safeHttpUrl } from '@/lib/untrusted/safeHttpUrl';

interface BlockNode {
  kind: 'h1' | 'h2' | 'h3' | 'p' | 'ul' | 'ol' | 'blockquote' | 'hr';
  text?: string;
  items?: string[];
}

/** Strips optional leading YAML frontmatter (`--- ... ---`) from Markdown. */
export function stripFrontmatter(raw: string): string {
  const normalized = raw.startsWith('\ufeff') ? raw.slice(1) : raw;
  if (!normalized.startsWith('---\n') && !normalized.startsWith('---\r\n')) {
    return normalized;
  }
  const rest = normalized.replace(/^---\r?\n/, '');
  const endMatch = rest.match(/\r?\n---\r?\n/);
  if (!endMatch || endMatch.index === undefined) {
    return normalized;
  }
  return rest.slice(endMatch.index + endMatch[0].length);
}

function parseMarkdownBlocks(markdown: string): BlockNode[] {
  const lines = stripFrontmatter(markdown).replaceAll('\r\n', '\n').split('\n');
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^([-*_]){3,}$/.test(trimmed)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const kind = level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3';
      blocks.push({ kind, text: headingMatch[2] });
      i += 1;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'blockquote', text: quoteLines.join(' ') });
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        /^#{1,3}\s+/.test(cur) ||
        /^>\s?/.test(cur) ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        /^([-*_]){3,}$/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: 'p', text: paraLines.join(' ') });
    }
  }

  return blocks;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe = /(\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`)/g;
  let lastIndex = 0;
  let keyIdx = 0;

  for (const match of text.matchAll(tokenRe)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }

    if (match[2] !== undefined && match[3] !== undefined) {
      const href = safeHttpUrl(match[3]);
      if (href) {
        nodes.push(
          <a key={keyIdx++} href={href} rel="noreferrer">
            {match[2]}
          </a>,
        );
      } else {
        nodes.push(match[2]);
      }
    } else if (match[4] !== undefined) {
      nodes.push(<strong key={keyIdx++}>{match[4]}</strong>);
    } else if (match[5] !== undefined) {
      nodes.push(<em key={keyIdx++}>{match[5]}</em>);
    } else if (match[6] !== undefined) {
      nodes.push(<code key={keyIdx++}>{match[6]}</code>);
    }

    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function getOrCreatePrintRoot(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  let el = document.getElementById('print-root');
  if (!el) {
    el = document.createElement('div');
    el.id = 'print-root';
    el.className = 'hidden print:block';
    document.body.appendChild(el);
  }
  return el;
}

export interface PrintDocumentProps {
  title: string;
  markdown: string;
}

/**
 * Portals clean semantic print JSX into the sibling `#print-root` element
 * rendered under `@media print` with light-paper typography.
 */
export function PrintDocument({ title, markdown }: PrintDocumentProps) {
  const container = getOrCreatePrintRoot();
  if (!container) return null;

  const blocks = parseMarkdownBlocks(markdown);

  return createPortal(
    <article className="print-sheet" aria-label={title}>
      {blocks.length === 0 ? (
        <p>{title}</p>
      ) : (
        blocks.map((block, idx) => {
          if (block.kind === 'hr') {
            return <hr key={idx} className="my-3 border-hairline" />;
          }
          if (block.kind === 'h1') {
            return <h1 key={idx}>{renderInlineMarkdown(block.text ?? '')}</h1>;
          }
          if (block.kind === 'h2') {
            return <h2 key={idx}>{renderInlineMarkdown(block.text ?? '')}</h2>;
          }
          if (block.kind === 'h3') {
            return <h3 key={idx}>{renderInlineMarkdown(block.text ?? '')}</h3>;
          }
          if (block.kind === 'blockquote') {
            return <blockquote key={idx}>{renderInlineMarkdown(block.text ?? '')}</blockquote>;
          }
          if (block.kind === 'ul') {
            return (
              <ul key={idx}>
                {(block.items ?? []).map((item, itemIdx) => (
                  <li key={itemIdx}>{renderInlineMarkdown(item)}</li>
                ))}
              </ul>
            );
          }
          if (block.kind === 'ol') {
            return (
              <ol key={idx}>
                {(block.items ?? []).map((item, itemIdx) => (
                  <li key={itemIdx}>{renderInlineMarkdown(item)}</li>
                ))}
              </ol>
            );
          }
          return <p key={idx}>{renderInlineMarkdown(block.text ?? '')}</p>;
        })
      )}
    </article>,
    container,
  );
}

function sanitizePdfTitle(raw: string): string {
  const clean = raw.replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim();
  return clean || 'Career OS Document';
}

/**
 * Returns a synchronous `printDocument(title, markdown)` trigger that populates
 * `#print-root` via `flushSync` before invoking `window.print()`, preserving
 * user-gesture activation on macOS/iOS Safari PWAs.
 */
export function usePrintDocument() {
  const [activeDoc, setActiveDoc] = useState<PrintDocumentProps | null>(null);

  useEffect(() => {
    return () => {
      const root = document.getElementById('print-root');
      if (root && root.childElementCount === 0 && !document.getElementById('root')?.contains(root)) {
        // Leave DOM node reusable across mounts.
      }
    };
  }, []);

  const printDocument = useCallback((title: string, markdown: string) => {
    const prevTitle = document.title;
    document.title = sanitizePdfTitle(title);

    flushSync(() => {
      setActiveDoc({ title, markdown });
    });

    const restoreTitle = () => {
      document.title = prevTitle;
    };
    window.addEventListener('afterprint', restoreTitle, { once: true });

    try {
      window.print();
    } finally {
      // Some embedded test/mobile environments do not fire `afterprint` synchronously.
      window.setTimeout(restoreTitle, 1000);
    }
  }, []);

  const printPortal = activeDoc ? (
    <PrintDocument title={activeDoc.title} markdown={activeDoc.markdown} />
  ) : null;

  return { printDocument, printPortal };
}
