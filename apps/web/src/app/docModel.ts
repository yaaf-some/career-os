/**
 * The shared document model behind export (ADR-023, `docs/research/2026-12-document-export.md`).
 * An approved CV or cover note is plain text: the owner's template with facts copied byte for
 * byte. This reads its lines into headings, paragraphs and bullets, and nothing else: it never
 * changes a word, so every exported line is still the text that was approved.
 *
 * - `# ` or `## ` at the start of a line: a heading (the `#` marks are dropped).
 * - `- `, `* ` or `• ` at the start of a line: a bullet (the mark is dropped).
 * - A blank line ends a paragraph; other lines next to each other stay one paragraph, one line each.
 * - For a CV, the first line, when it reads as a name, is set larger, and the first line of a
 *   paragraph right above bullets (a role's title line) is set bold. Neither changes a word.
 */
export type DocBlock =
  | { kind: 'name'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; lines: string[]; lead?: boolean }
  | { kind: 'bullets'; items: string[] };

export interface DocModel {
  /** The PDF's title and the Word file's title property. */
  title: string;
  /** The file's author property: the owner's name when the document starts with it, else empty. */
  author: string;
  blocks: DocBlock[];
}

const HEADING = /^#{1,2}\s+(.*)$/;
const BULLET = /^(?:[-*•])\s+(.*)$/;

/**
 * The CV's first line when it reads as a name: plain text, not a heading or a bullet, and not a
 * contact line (no `@`, `|` or digits). Null otherwise.
 */
export function nameLine(text: string): string | null {
  const first = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .find((l) => l.trim() !== '');
  if (first === undefined) return null;
  const line = first.trim();
  if (HEADING.test(line) || BULLET.test(line) || /[@|0-9]/.test(line) || line.length > 80) return null;
  return line;
}

export function toDocModel(text: string, title: string, options: { cv?: boolean } = {}): DocModel {
  const blocks: DocBlock[] = [];
  const name = options.cv ? nameLine(text) : null;
  let nameDone = name === null;
  const last = () => blocks[blocks.length - 1];
  let open = false; // whether the last block may take the next line of the same kind

  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      open = false;
      continue;
    }
    if (!nameDone) {
      nameDone = true; // the name is the first line that is not blank
      blocks.push({ kind: 'name', text: line.trim() });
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
  if (options.cv) {
    // A CV paragraph right above a list of bullets is a role's lead ("Title, Employer" and its
    // dates): its first line is set bold, so the eye finds each role. The words stay as they are.
    for (const [i, b] of blocks.entries()) {
      if (b.kind === 'paragraph' && blocks[i + 1]?.kind === 'bullets') b.lead = true;
    }
  }
  return { title, author: name ?? '', blocks };
}

/** What goes in a file name: letters, digits, spaces and a few marks; nothing a file system refuses. */
function clean(part: string): string {
  return (
    part
      .normalize('NFC')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional filename control-character strip
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60)
      .trim()
  );
}

/**
 * "Sample Person - Example Co - Platform Engineer - CV.pdf": the owner's name first when known,
 * because a recruiter files it under the candidate; the parts that are empty are left out.
 */
export function exportFileName(
  company: string | undefined,
  role: string | undefined,
  kind: 'CV' | 'Cover note',
  ext: 'pdf' | 'docx',
  person?: string | null,
): string {
  const parts = [person, company, role].map((p) => clean(p ?? '')).filter((p) => p !== '');
  return `${[...parts, kind].join(' - ')}.${ext}`;
}
