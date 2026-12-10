# ADR-027: The tailored CV, by sections the owner sets up

- **Status:** accepted, 2026-12-10
- **Builds on:** ADR-026 (tailoring by template and verbatim facts, no model text), ADR-022 (evidence before claims), ADR-024 (the fact bank), ADR-021 (role families)

## Context
ADR-026 decision 11 left the tailored CV for later, under the same rules as the cover note. A CV differs from a cover note in shape: it has a fixed frame (name, contact, roles, education) and lists of bullets under each role or heading, and a reader expects the same roles on every version. What changes from job to job is which bullets each list shows and in what order. The fact bank has no link from a fact to a role, and there is no profile editor yet, so the link has to live with the CV's own settings.

## Decision
1. **Every rule of ADR-026 holds.** No model writes text that ships. Each piece of a CV is template text the owner wrote, one fact statement byte for byte (one fact per bullet, a fact at most once in the whole CV), or a slot filled by code. Only a covered requirement earns a job-specific bullet; stretch items are near matches and missing items are gaps, never text. A final checker traces the text to its record, and a CV that fails is not stored.
2. **Citable for a CV:** current, `verified`, not retired, and `allowed_uses` includes `cv`. A fact allowed only for `cover` is never on a CV. (A cover note still accepts `cover` or `cv`.)
3. **The template is the frame.** A CV template is text with `{{company}}`, `{{title}}` and one or more `{{section:key}}` slots (a key is lower case, starts with a letter, at most 32 characters, and appears once). The owner's name, contact, roles, dates and education are template text the owner wrote. There are no owner-typed paragraphs per job. One default template, and optionally one per role family, versioned append-only like the cover-note templates.
4. **Sections are the owner's lists.** CV settings hold the sections: for each key, the facts that may appear in it, in the owner's order, and a bullet limit (1 to 12). A fact belongs to at most one section. The template decides which sections a CV shows; a key the template names with no section set up is an error.
5. **Selection is code.** For each covered requirement, must before nice and then in posting order, code picks the strongest citable fact behind it that sits in a shown section with room (the cover note's ordering), and places it in that section. Then each section fills its remaining room from its own facts in the owner's order. Within a section, job matches come first. A covered requirement whose facts are in no shown section is listed as unused (`not_in_cv`), as are those that lost to the limit or to a fact already cited. A shown section left with no bullet refuses the CV.
6. **Same life cycle as the cover note.** Banned phrases are shared with the cover note. A CV draft pins its template version and cited fact versions; approval and marking the application sent re-check them against D1 (the cover note's re-check, with `cv` as the use) and refuse if anything changed. At Applied an approved CV is frozen, append-only. CVs are stored in their own tables, so the cover note's tables and data are not rebuilt.
7. **Out of scope here:** export to PDF or DOCX (ADR-023 decision 3). Built on 2026-12-10 for an approved or sent CV, in the browser; see ADR-023 and `docs/runbooks/tailoring.md`.

## Consequences
- (+) A tailored CV is always the owner's frame plus their own verified statements; reordering and choosing bullets per job is code, deterministic and testable.
- (+) No schema change to the fact bank, and the cover note's storage is untouched.
- (−) The owner sets up sections once (which facts go under which role). A fact not placed in any section never reaches a CV, which the unused list makes visible.
- (−) Facts imported from the skills list read as skill lines; a CV reads well only once the owner's statements are written to stand alone as bullets.
