# Document export: free, open-source options (2026-12-10)

Question: which free, open-source tool should render the tailored CV and cover note to PDF and DOCX, and how does the owner edit them? Builds on ADR-023 decision 3 and ADR-027 decision 7.

## Constraints
- Workers free plan: 10 ms CPU a request, 3 MB compressed Worker. Rendering does not belong in the request path (ADR-023).
- Phone first: export must work in the iPhone PWA (download or share sheet).
- ATS-friendly output: one column, real text (no images of text), real headings and bullets, standard fonts.
- No money, no new third-party copies of personal data, portable (AGENTS.md rule 8).
- The text is composed from verified facts (ADR-022, ADR-026). Export renders that text; it never rewrites it.

## Options checked

| Option | Licence | Where it runs | Measured or verified | Verdict |
|---|---|---|---|---|
| **docx** (docx.js) 9.16.2, Nov 2026 | MIT | Browser (or Node) | 67 KB gzipped bundle; a one-page CV in 15 ms; headings and bullets come out as real Word styles and text | **Use for DOCX** |
| **pdfmake** 0.3.16, Dec 2026 | MIT | Browser | 800 KB gzipped with the bundled Roboto fonts; as built, 381 KB gzipped plus two Roboto files served as assets, loaded on the first export tap; a one-page CV in 63 ms; `pdftotext` reads every line in order | **Use for PDF** |
| Typst via typst.ts 0.7.0 | Apache-2.0 | Browser (WASM) | Compiler WASM is 28 MB, 10.8 MB gzipped, plus fonts fetched at runtime. Too heavy for a phone, far over the Worker size limit | Reject (beautiful output, wrong weight) |
| Cloudflare Browser Run PDF (Chromium or Kitesurf) | Service, free tier | Cloudflare | Free: 10 minutes browser time a day, one Quick Action per 10 s; needs a binding or API token and a Worker adapter | Keep as the fallback if print-CSS typography is ever needed; not needed now |
| `window.print()` with print CSS | Browser built-in | Browser | Works on iOS (share sheet → Save to Files), but layout and page breaks vary by browser and give no DOCX | Reject as the main path |
| Pandoc, WeasyPrint, LibreOffice headless | GPL / BSD / MPL | A server or container | Need a long-running process; nothing free to host them in this architecture | Reject |
| pdf-lib, jsPDF | MIT | Browser | Low level (place text by coordinates); more code for the same result as pdfmake | Reject |
| OnlyOffice, Collabora (in-app editing) | AGPL | A self-hosted document server | Needs a server and storage outside Workers | Reject |

## Recommendation
Render both formats **in the browser** from one shared document model, with no server work:

1. A pure function turns an approved draft (CV or cover note) into a small model: title, contact line, sections, each with paragraphs and bullets. The CV template is already line based; lines that start with `# ` are headings and `- ` are bullets.
2. Two renderers take that model: `toDocx(model)` with docx.js and `toPdf(model)` with pdfmake. Both are lazy-loaded with `import()` only when the owner taps export, so the app's first load does not grow.
3. Export buttons (PDF, Word) on an approved CV and cover note. The file name is `<Company> - <Role> - CV.pdf`. On iPhone the file opens the share sheet (Save to Files, Mail, Pages).
4. Only approved or frozen drafts export, so every exported line still traces to a cited fact.

Editing: the owner edits content where it already lives (facts, templates, sections in You). Last-mile tweaks happen in the exported DOCX in Pages, Word or Google Docs, outside the app. No document server.

## Spike (2026-12-10)
A fictional one-page CV rendered with both libraries in Node: DOCX 10 KB, PDF 20 KB, text extraction clean and in reading order for both. Not committed; the plan above is the implementation.

## Sources
- typst.ts: https://github.com/myriad-dreamin/typst.ts (WASM size measured from npm `@myriaddreamin/typst-ts-web-compiler` 0.7.0)
- Browser Run limits: https://developers.cloudflare.com/browser-run/limits/
- docx: https://www.npmjs.com/package/docx ; pdfmake: https://www.npmjs.com/package/pdfmake
