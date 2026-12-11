/**
 * The two renderers behind export: Word with docx.js, PDF with pdfmake (both MIT). This module
 * is loaded only when the owner taps an export button (`import('./exportRender')`), so the app's
 * first load does not carry either library. Both write one column of real text, real headings and
 * real bullets, with no tables or images, so applicant tracking systems read every line in order.
 */
import { Document, HeadingLevel, LevelFormat, Packer, Paragraph, TextRun } from 'docx';
import mediumUrl from 'pdfmake/build/fonts/Roboto/Roboto-Medium.ttf?url';
import regularUrl from 'pdfmake/build/fonts/Roboto/Roboto-Regular.ttf?url';
import pdfMake from 'pdfmake/build/pdfmake';
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import type { DocModel } from './docModel';

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** US Letter: the search is in the US, where recruiters print and preview on Letter (`docs/runbooks/cv-baseline.md`). */
const LETTER_TWIPS = { width: 12240, height: 15840 };
const INK = '1A1A1A';

export async function renderDocx(model: DocModel): Promise<Blob> {
  const children = model.blocks.flatMap((b) => {
    // The name is a plain bold paragraph, not Word's Title style, so every parser reads it as body text.
    if (b.kind === 'name')
      return [
        new Paragraph({
          keepNext: true,
          spacing: { after: 60 },
          children: [new TextRun({ text: b.text, bold: true, size: 32 })],
        }),
      ];
    if (b.kind === 'heading')
      return [new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(b.text)] })];
    if (b.kind === 'bullets') {
      return b.items.map(
        (t, i) =>
          new Paragraph({
            numbering: { reference: 'bullet', level: 0 },
            spacing: { after: i === b.items.length - 1 ? 120 : 20 },
            children: [new TextRun(t)],
          }),
      );
    }
    return [
      new Paragraph({
        // A role's lead line stays on the page with its first bullet.
        keepNext: b.lead,
        spacing: { after: b.lead ? 40 : 120 },
        children: b.lines.map(
          (t, i) =>
            new TextRun({
              text: t,
              break: i === 0 ? undefined : 1,
              bold: b.lead && i === 0 ? true : undefined,
            }),
        ),
      }),
    ];
  });
  const doc = new Document({
    title: model.title,
    // docx.js writes "Un-named" when no creator is given; a recruiter can see it in the file's properties.
    creator: model.author,
    lastModifiedBy: model.author,
    styles: {
      default: { document: { run: { font: 'Calibri', size: 22, color: INK } } },
      // Word's own Heading 2 is blue, light and unspaced: a dark bold heading that stays with its first line.
      paragraphStyles: [
        {
          id: 'Heading2',
          name: 'Heading 2',
          basedOn: 'Normal',
          next: 'Normal',
          quickFormat: true,
          run: { bold: true, size: 24, color: INK },
          paragraph: { keepNext: true, spacing: { before: 240, after: 80 } },
        },
      ],
    },
    numbering: {
      config: [
        {
          reference: 'bullet',
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: '•',
              style: { paragraph: { indent: { left: 360, hanging: 240 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: { size: LETTER_TWIPS, margin: { top: 1080, bottom: 1080, left: 1080, right: 1080 } },
        },
        children,
      },
    ],
  });
  const blob = await Packer.toBlob(doc);
  return blob.type === DOCX_TYPE ? blob : new Blob([blob], { type: DOCX_TYPE });
}

/** Read a font file this app serves into the base64 pdfmake's virtual file system takes. */
async function fontBase64(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`font ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

let fontsReady: Promise<void> | null = null;
function loadFonts(): Promise<void> {
  fontsReady ??= Promise.all([fontBase64(regularUrl), fontBase64(mediumUrl)])
    .then(([regular, medium]) => {
      pdfMake.addVirtualFileSystem({ 'Roboto-Regular.ttf': regular, 'Roboto-Medium.ttf': medium });
      pdfMake.setFonts({
        Roboto: {
          normal: 'Roboto-Regular.ttf',
          bold: 'Roboto-Medium.ttf',
          italics: 'Roboto-Regular.ttf',
          bolditalics: 'Roboto-Medium.ttf',
        },
      });
    })
    .catch((e: unknown) => {
      fontsReady = null; // let the next tap try again
      throw e;
    });
  return fontsReady;
}

export async function renderPdf(model: DocModel): Promise<Blob> {
  await loadFonts();
  const content: Content[] = model.blocks.map((b): Content => {
    if (b.kind === 'name') return { text: b.text, style: 'name' };
    if (b.kind === 'heading') return { text: b.text, style: 'heading', headlineLevel: 1 };
    if (b.kind === 'bullets') return { ul: b.items, margin: [0, 0, 0, 8] };
    if (b.lead) {
      const [first, ...rest] = b.lines;
      return {
        text: [{ text: first, bold: true }, ...rest.map((t) => `\n${t}`)],
        margin: [0, 2, 0, 3],
        // A role's lead line stays on the page with its first bullet.
        headlineLevel: 2,
      };
    }
    return { text: b.lines.join('\n'), margin: [0, 0, 0, 8] };
  });
  const def: TDocumentDefinitions = {
    info: { title: model.title, author: model.author },
    pageSize: 'LETTER',
    pageMargins: [54, 54, 54, 54],
    content,
    // A heading never ends a page: it moves to the next page with the lines it leads.
    pageBreakBefore: (node, rest) =>
      (node.headlineLevel === 1 || node.headlineLevel === 2) &&
      (rest.getFollowingNodesOnPage?.() ?? []).length === 0,
    defaultStyle: { font: 'Roboto', fontSize: 10.5, lineHeight: 1.25, color: `#${INK}` },
    styles: {
      name: { fontSize: 16, bold: true, margin: [0, 0, 0, 3] },
      heading: { fontSize: 12, bold: true, margin: [0, 10, 0, 4] },
    },
  };
  return pdfMake.createPdf(def).getBlob();
}
