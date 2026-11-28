import type { ReactNode } from 'react';

/**
 * A small read-only Markdown view. Everything becomes a React text node, so
 * HTML in a document is shown as text; links are not made clickable.
 */

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="font-mono-meta rounded bg-[var(--wp-raised)] px-1">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;

export function SafeMarkdown({ markdown }: { markdown: string }) {
  const blocks = markdown.split('\n').map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    if (trimmed === '---' || trimmed === '***') {
      return <hr key={i} className="border-[var(--wp-hairline)]" />;
    }
    const heading = HEADING.exec(trimmed);
    if (heading) {
      // The page already has its own headings, so these start at level 4.
      const Tag = heading[1].length <= 2 ? 'h4' : 'h5';
      return (
        <Tag
          key={i}
          className={
            heading[1].length <= 2
              ? 'font-serif-title pt-2 text-lg leading-snug'
              : 'pt-1 text-sm font-semibold'
          }
        >
          {inline(heading[2])}
        </Tag>
      );
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      return (
        <div
          key={i}
          className="flex gap-2"
          style={{ paddingLeft: `${Math.min(item[1].length, 12) * 0.35}rem` }}
        >
          <span aria-hidden="true" className="shrink-0 text-[var(--wp-accent)]">
            {/\d/.test(item[2]) ? item[2] : '•'}
          </span>
          <span className="min-w-0">{inline(item[3])}</span>
        </div>
      );
    }
    // `\#` marks a literal hash that must not read as a heading.
    return <p key={i}>{inline(trimmed.replace(/^\\(?=#)/, ''))}</p>;
  });

  return (
    <div className="space-y-1.5 text-sm leading-relaxed break-words text-[var(--wp-ink)]">
      {blocks}
    </div>
  );
}
