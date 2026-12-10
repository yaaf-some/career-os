# Tailoring: seed the templates and settings, read a refusal

A cover note is built from three things you own: the **templates** (one default, and one per role family if you want), the **settings** (banned phrases, the baseline facts in your order, the bullet limit), and your **fact bank**. No model writes the text (ADR-026). Nothing you write here is in git: the template text and your phrases are personal, so they go into D1 through the app or the API, never into the repository, a PR or a log.

Placeholders below (`<...>`) stand for your own words and ids. Make the calls through the signed-in app session, which carries your Access login and the client header.

## 1. Seed the default template (owner step)

A template is text with named slots and nothing else. The slots are `{{company}}`, `{{title}}`, `{{bullets}}`, `{{why_company}}` and `{{closing}}`. `{{bullets}}` must appear exactly once. Anything else that starts with `{{` is refused, and so is a conditional or a filter.

Write it in your own voice, one bullet line per requirement. The template supplies the first `- ` before `{{bullets}}`; each later bullet is written as its own `- ` line by the composer.

```
Dear {{company}} team,
{{why_company}}
- {{bullets}}
{{closing}}
Applying for {{title}}.
```

In the app, open You, then Cover note, and write the Default template in its box; Save appends a version and the page shows its number. The API below is the fallback.

Save it with `PUT /api/tailor/templates`, body `{"family": "default", "text": "..."}`. The Worker parses it first. If it does not parse, the answer is a 400 with the parse error's code (`template_unknown_slot`, `template_bullets_slot`, `template_malformed_slot`, `template_empty`), and nothing is saved. A save that parses appends the next version; older versions stay in D1 and cannot be edited or deleted.

To add a template for one role family, use `"family": "platform"` or `"family": "customer_facing"` (the family of the job, ADR-021). A job whose family has no template of its own uses the default.

`GET /api/tailor/templates` lists the current version of each family.

## 2. Seed the settings (owner step)

In the app, You, then Cover note, then Settings: one phrase per line, the bullet limit (1 to 12), and the baseline facts picked from your facts and put in order with Move up and Move down. Save settings sends the whole object. The API below is the fallback.

`PUT /api/tailor/settings` takes the whole settings object each time:

```json
{
  "bannedPhrases": ["<a phrase you never want in a cover note>"],
  "baselineFactIds": ["<fact id>", "<fact id>"],
  "maxBullets": 4
}
```

- **`bannedPhrases`**: up to 100 phrases, matched case-insensitively anywhere in the final text, at compose and again at approval and at marking sent (so adding a phrase later also stops drafts already made). A blank phrase is refused (400).
- **`baselineFactIds`**: up to 50 fact ids, in the order you want them. A baseline fact fills only the bullets the job's own requirements did not fill, and is never an answer to a requirement. Each id must be a current, unretired fact in the bank, or the save is a 400 `UNKNOWN_FACT` that names the fact. A baseline fact you retire later is skipped quietly, not an error.
- **`maxBullets`**: 1 to 12.

`GET /api/tailor/settings` returns what is saved (the defaults are no phrases, no baseline and 4 bullets). The audit log records the counts, never the phrases.

Fact ids come from `GET /api/facts`. A fact is citable in a cover note only when it is the current version, `verified`, not retired, and its allowed uses include `cover` or `cv`. If a fact you expected is not cited, check those four things first.

## 3. Compose and approve (in the app: the cover note on the send card)

`POST /api/jobs/:id/draft` with `{"whyCompany": "...", "closing": "..."}` composes the cover note. `whyCompany` and `closing` are your own words, typed for each job; a blank one is refused (422, `owner_input_empty`). `GET /api/jobs/:id/draft` reads the current draft. `POST /api/jobs/:id/draft/approve` approves it after a re-check against D1.

A new compose replaces the job's earlier draft that is not yet sent.

### Export to PDF and Word

An approved or sent cover note or CV has two buttons, PDF and Word. The file is made on the phone (pdfmake and docx.js, loaded on the first tap; nothing goes to a server) and holds the approved text and nothing else. On iPhone the share sheet opens (Save to Files, Mail, Pages); elsewhere the file downloads, named `<Company> - <Role> - CV.pdf`. A draft has no export: approve first.

How the text is laid out, so write templates with it in mind: a line starting with `# ` or `## ` is a heading, a line starting with `- `, `* ` or `• ` is a bullet (the composer already writes each fact as a `- ` line), a blank line ends a paragraph, and lines next to each other stay one paragraph, one line each. In a CV, the first line is set larger when it reads as a name (no `@`, `|` or digits), and the first line of a paragraph right above bullets (a role's title line) is set bold; no word changes. Pages are US Letter, a heading never ends a page, the file's author property is the name, and a CV's file name starts with it (`<Name> - <Company> - <Role> - CV.pdf`). Why, and how the files parse: `docs/runbooks/cv-baseline.md`. Last tweaks happen in the Word file in Pages or Word, not in the app (the owner's choice, 2026-12-10): change a fact or a template in You to change what the app writes.

## 4. What a refusal means

| Where | Status and code | What it means | What to do |
|---|---|---|---|
| `PUT /api/tailor/templates` | 400, a `template_*` code | The template does not parse. Nothing was saved. | Fix the slot named in the message and save again. |
| `PUT /api/tailor/settings` | 400 `UNKNOWN_FACT` (`factId`) | A baseline id is not a current, unretired fact. | Use an id from `GET /api/facts`, or remove it. |
| `PUT /api/tailor/settings` | 400 `INVALID_REQUEST` | A limit outside 1 to 12, a repeated baseline id, or a blank phrase. | Correct the field named in the message. |
| `POST /api/jobs/:id/draft` | 409 `TEMPLATE_MISSING` | No default template is saved yet. | Seed the default template (step 1). |
| `POST /api/jobs/:id/draft` | 409 `DRAFT_SENT` | The current draft was sent and is frozen. It is kept as sent. | Nothing to do. |
| `POST /api/jobs/:id/draft` | 422 `owner_input_empty` (`slot`) | `whyCompany` or `closing` is blank, and the template uses it. | Write the paragraph. |
| `POST /api/jobs/:id/draft` | 422 `banned_phrase` (`phrase`) | The composed text contains a banned phrase. | Edit the fact or the template that carries the phrase, or remove the phrase from the settings. |
| `POST /api/jobs/:id/draft` | 422 `slot_empty`, `posting_field_empty`, `slot_unfilled`, `option_invalid` or a `template_*` code | The inputs cannot make a valid note. Nothing was stored. | Read the message; usually a template, or a posting title that cleans to nothing. |
| `POST /api/jobs/:id/draft/approve` | 404 `NO_DRAFT` | The job has no cover note yet. | Compose one first. |
| `POST /api/jobs/:id/draft/approve` | 409 `fact_superseded` (`factId`, `versionId`) | A cited fact gained a newer version after the note was composed. | Compose again. The new version may change the bullets. |
| `POST /api/jobs/:id/draft/approve` | 409 `fact_retired` (`factId`) | A cited fact was retired. | Compose again. |
| `POST /api/jobs/:id/draft/approve` | 409 `fact_not_verified` or `fact_use_not_allowed` | A cited fact is no longer `verified`, or its allowed uses no longer include `cover` or `cv`. | Fix the fact in the bank, then compose again. |
| `POST /api/jobs/:id/draft/approve` | 409 `fact_statement_changed` (`factId`, `versionId`) | A cited statement differs from the one in the note, byte for byte. | Compose again. Never edit a note's text by hand. |
| `POST /api/jobs/:id/draft/approve` | 409 `template_missing` or `template_changed` | The template the note was written from is gone or differs. | Compose again. |
| `POST /api/jobs/:id/draft/approve` | 409 `owner_input_empty` | A stored paragraph is blank. | Compose again with the paragraph written. |
| `POST /api/jobs/:id/draft/approve` | 409 `draft_check_failed` (`check`) | The final checker no longer traces the text to its record. This should not happen; it means the stored draft was changed outside the app. | Do not approve. Compose again, and look at the audit log for `tailor.compose`. |
| `POST /api/jobs/:id/draft/approve` | 409 `DRAFT_SENT` | The note is frozen. | Nothing to do. |
| `POST /api/jobs/:id/draft/approve` | 409 `ALREADY_SENT` | The application is already marked sent, so the note can no longer be approved. | Nothing to do. |
| `PATCH /api/tracker` (stage `applied`) | 409, with the same `code`, `factId`, `versionId` and `check` as the approval | The approved note no longer holds. The job stays where it was: not marked sent, and the note is not frozen. | Compose again and approve, then mark the job sent. |

A job marked sent with **no** draft, or with a draft that was **never approved**, is marked sent as before: the note is optional, and an unapproved draft is left as it is.

## 5. Checks you can make

- `GET /api/tailor/settings` and `GET /api/tailor/templates` show what is saved. The app's Cover note page shows the same, with the refusal lines in plain words (`web/src/app/refusals.ts`).
- `GET /api/jobs/:id/draft` shows the current draft, its `status` (`draft`, `approved`, `frozen`), its bullets with the fact ids they cite, and the near matches, gaps and unused requirements.
- The audit log holds `tailor.template`, `tailor.settings`, `tailor.compose`, `tailor.approve` and `tailor.freeze`, with ids and counts only.

A frozen note cannot be changed or deleted in D1: the database refuses the write. If you need to see what was sent, read the frozen row.

## 6. The tailored CV (ADR-027)

The CV follows the same rules with its own template and sections. Only facts whose allowed uses include `cv` appear on a CV (the facts imported from the skills list have it); a fact allowed only for `cover` never does.

In the app: You, then Tailored CV, for the CV templates and the sections; the CV itself sits under the cover note on the send step and in a pursued job's row sheet (Write the CV, Copy CV, Approve CV, then PDF and Word once approved). The API below is the fallback.

**The CV template (owner step).** Your whole CV frame in your own words: name, contact, each role with its dates, education. The quickest start is the baseline: in an empty Default box, **Start from the baseline** fills in a one-column, ATS-safe frame with `<…>` placeholders, and Save refuses until none is left; **Add the baseline sections** adds its six sections. The research behind it and the guide to which facts go in each section: `docs/runbooks/cv-baseline.md`. Where a list of bullets goes, write `- {{section:<key>}}` with a key you choose (lower case, letters, digits and `_`, starting with a letter), once per key. `{{company}}` and `{{title}}` are allowed; nothing else is. Example with placeholders:

```
<Your name> · you@example.com
For {{title}} at {{company}}

<Employer>, <years>
- {{section:recent}}

<Earlier employer>, <years>
- {{section:earlier}}
```

Save it with `PUT /api/tailor/cv/templates`, body `{"family": "default", "text": "..."}` (or `platform`, `customer_facing`). A 400 names the parse error: `template_section_slot` (no section, or a key used twice), `template_unknown_slot` (a cover-note slot such as `{{why_company}}`), `template_malformed_slot`.

**The sections (owner step).** `PUT /api/tailor/cv/settings` with the whole list:

```json
{ "sections": [
  { "key": "recent", "factIds": ["<fact id>", "<fact id>"], "maxBullets": 4 },
  { "key": "earlier", "factIds": ["<fact id>"], "maxBullets": 2 }
] }
```

Put each fact under the heading it belongs to, in the order you want it shown when the job does not ask for it. A fact may be in one section only (400 `FACT_REPEATED`); an id that is not a current, unretired fact is a 400 `UNKNOWN_FACT`. Banned phrases are shared with the cover note (§2).

**Compose and approve.** `POST /api/jobs/:id/cv` (no body) composes; `GET /api/jobs/:id/cv` reads; `POST /api/jobs/:id/cv/approve` approves after the same re-check as the cover note. Within each section the bullets that answer the job's covered requirements come first, then the section's other facts in your order, up to its limit. Marking the job sent freezes an approved CV, as it does the note.

| Where | Status and code | What it means | What to do |
|---|---|---|---|
| `POST /api/jobs/:id/cv` | 409 `TEMPLATE_MISSING` | No default CV template yet. | Save one. |
| `POST /api/jobs/:id/cv` | 422 `template_unknown_section` (`slot`) | The template names a section you have not set up. | Add the section, or remove it from the template. |
| `POST /api/jobs/:id/cv` | 422 `section_empty` (`slot`) | A section has no fact a CV may cite (none verified, current and allowed for `cv`). | Add a citable fact to it, or fix the facts. |
| `POST /api/jobs/:id/cv` | 422 `banned_phrase` | The CV contains a banned phrase. | As for the cover note. |
| `POST /api/jobs/:id/cv/approve`, `PATCH /api/tracker` | 409 `fact_*`, `template_*`, `banned_phrase`, `draft_check_failed` | The same re-check as the cover note failed. At Mark sent the body says `"document": "cv"`. | Compose the CV again and approve it. |

In the composed CV, `unused` lists covered requirements that got no bullet: `not_in_cv` means the facts behind it are in no section of this template, which is the hint to place them.
