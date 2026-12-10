/**
 * The shared document model behind export (ADR-023, `docs/research/2026-12-document-export.md`).
 * An approved CV or cover note is plain text: the owner's template with facts copied byte for
 * byte. This reads its lines into headings, paragraphs and bullets, and nothing else: it never
 * changes a word, so every exported line is still the text that was approved.
 *
 * - `# ` or `## ` at the start of a line: a heading (the `#` marks are dropped).
 * - `- `, `* ` or `• ` at the start of a line: a bullet (the mark is dropped).
 * - A blank line ends a paragraph; other lines next to each other stay one paragraph, one line each.
 */
export type DocBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; lines: string[] }
  | { kind: 'bullets'; items: string[] };

export interface DocModel {
  /** The PDF's title and the Word file's title property. */
  title: string;
  blocks: DocBlock[];
}

const HEADING = /^#{1,2}\s+(.*)$/;
const BULLET = /^(?:[-*•])\s+(.*)$/;

export function toDocModel(text: string, title: string): DocModel {
  const blocks: DocBlock[] = [];
  const last = () => blocks[blocks.length - 1];
  let open = false; // whether the last block may take the next line of the same kind

  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      open = false;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: 'heading', text: heading[1].trim() });
      open = false;
      continue;
    }
    const bullet = BULLET.exec(line.trimStart());
    if (bullet) {
      const prev = last();
      if (prev?.kind === 'bullets') prev.items.push(bullet[1]);
      else blocks.push({ kind: 'bullets', items: [bullet[1]] });
      open = true;
      continue;
    }
    const prev = last();
    if (open && prev?.kind === 'paragraph') prev.lines.push(line.trim());
    else blocks.push({ kind: 'paragraph', lines: [line.trim()] });
    open = true;
  }
  return { title, blocks };
}

/** What goes in a file name: letters, digits, spaces and a few marks; nothing a file system refuses. */
function clean(part: string): string {
  return part
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim();
}

/** "Example Co - Platform Engineer - CV.pdf"; the parts that are empty are left out. */
export function exportFileName(company: string | undefined, role: string | undefined, kind: 'CV' | 'Cover note', ext: 'pdf' | 'docx'): string {
  const parts = [company, role].map((p) => clean(p ?? '')).filter((p) => p !== '');
  return `${[...parts, kind].join(' - ')}.${ext}`;
}
