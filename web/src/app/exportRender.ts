/**
 * The two renderers behind export: Word with docx.js, PDF with pdfmake (both MIT). This module
 * is loaded only when the owner taps an export button (`import('./exportRender')`), so the app's
 * first load does not carry either library. Both write one column of real text, real headings and
 * real bullets, with no tables or images, so applicant tracking systems read every line in order.
 */
import { Document, HeadingLevel, LevelFormat, Packer, Paragraph, TextRun } from 'docx';
import pdfMake from 'pdfmake/build/pdfmake';
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import mediumUrl from 'pdfmake/build/fonts/Roboto/Roboto-Medium.ttf?url';
import regularUrl from 'pdfmake/build/fonts/Roboto/Roboto-Regular.ttf?url';
import type { DocModel } from './docModel';

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export async function renderDocx(model: DocModel): Promise<Blob> {
  const children = model.blocks.flatMap((b) => {
    if (b.kind === 'heading') return [new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(b.text)] })];
    if (b.kind === 'bullets') return b.items.map((t) => new Paragraph({ numbering: { reference: 'bullet', level: 0 }, children: [new TextRun(t)] }));
    return [
      new Paragraph({
        spacing: { after: 120 },
        children: b.lines.map((t, i) => new TextRun({ text: t, break: i === 0 ? undefined : 1 })),
      }),
    ];
  });
  const doc = new Document({
    title: model.title,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    numbering: {
      config: [
        {
          reference: 'bullet',
          levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', style: { paragraph: { indent: { left: 360, hanging: 240 } } } }],
        },
      ],
    },
    sections: [{ children }],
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
        Roboto: { normal: 'Roboto-Regular.ttf', bold: 'Roboto-Medium.ttf', italics: 'Roboto-Regular.ttf', bolditalics: 'Roboto-Medium.ttf' },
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
    if (b.kind === 'heading') return { text: b.text, style: 'heading' };
    if (b.kind === 'bullets') return { ul: b.items, margin: [0, 0, 0, 6] };
    return { text: b.lines.join('\n'), margin: [0, 0, 0, 8] };
  });
  const def: TDocumentDefinitions = {
    info: { title: model.title },
    pageSize: 'A4',
    pageMargins: [56, 56, 56, 56],
    content,
    defaultStyle: { font: 'Roboto', fontSize: 10.5, lineHeight: 1.25 },
    styles: { heading: { fontSize: 12.5, bold: true, margin: [0, 10, 0, 4] } },
  };
  return pdfMake.createPdf(def).getBlob();
}
