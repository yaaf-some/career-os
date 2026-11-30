# EVO-10c follow-up · fact bank headings and the wrong-employer check

**Status:** direction approved by the owner (2026-11-30, inside the EVO-10c PR). Spec and plan in one file.

## Problem

The first live run on the shipped code (`qwen3.5:9b`, invented input) passed 3 of 13 drafts that told one employer's result under another. Reading the code showed two defects:

1. **Lines were dropped.** The fact parser treated every `## ` line as the start of a block. A `## ` subheading inside a source file had no `(source_file: …)`, so every line after it was silently dropped. A file with one `## ` heading per employer lost most of its content.
2. **Facts lost their employer.** A fact did not carry the headings above it, and the facts a run was offered came in search-relevance order. With two employers, the model had to guess whose each result was.

The grounding check could not see this: each cited fact was true on its own.

## Design

1. **Parser** (`ai/facts.rs`). Only a `## … (source_file: …)` line starts a block. Any other heading, at any level, is kept: it is a fact itself, and it joins the heading path stored in `section` (`Experience › Initech: …`) of the facts under it. A `#` line in a code block is not a heading. A warning counts the `## ` subheadings, without their text. No Markdown library: the dossier needs only heading levels and code fences, which the profile loader already reads (`heading_level`), and `pulldown-cmark` is not a dependency today.
2. **Selection.** The search still picks the top `AI_FACTS_TOP_K`. The picked facts now stay in dossier order, and the heading facts above each one (such as the employer's line) come with it, so a run can be offered more than `K` plus the meta facts.
3. **Prompt** (`tailor/v3`). One `From <path> · <file>:` line names where each run of facts comes from. Repeating the path on every fact made the facts block about 45% longer on a real profile, too long for an 8,192 context. `v3` asks to keep each result under its own employer.
4. **Employer check** (`ai/attribution.rs`, used by `grounding.rs`).
   - A job is an experience heading with a year, or with a role title and no dated heading below it. A file title is not a job. A job's names are the other parts of its heading and of the headings above it. Role titles, dates and values the meta facts hold (home area, target roles) are not names.
   - A project or report whose headings name a job's employer belongs to that job.
   - A clause is under the employer named before it in its sentence, else after it, else last named earlier in the cover letter or in the same job section of the resume. A section heading that names an employer covers its items. The letter carries across paragraphs because a reader does, and `v3` asks each paragraph to name its employer (added after the first fresh run, below).
   - The clause is held when every cited fact that says it belongs to another job. Facts that belong to no job pass anywhere.
   - A fact says the name of the employer it belongs to, though only its heading spells it. Without this, the older "one fact says all of a clause" rule held true sentences such as "I moved the clusters with Argo CD at Initech", which `v3` leads the model to write (added after the first fresh run).

## Consequences

- **Fact IDs change once** for every fact under a heading, because the ID covers `section`. Nothing looks old IDs up in the current bank: a stored tailor version keeps its own copy of the facts it cited. No migration.
- The same line under two employers is now two facts. Before, one of them was lost.
- The search index covers `section`, so heading words now count when facts are ranked.
- A saved version's evidence view shows the full heading path as the fact's section.

## Limits

- The check needs one heading per job in the experience file, with a year or a role title.
- It sees an employer only by name: not by a role title ("As a Backend Engineer, I …"), a short form of the name, or a name that comes only in a later sentence than the work.
- A fact under no job, such as a line directly under the file title, can be put under any employer.
- It reads order, not grammar, so "Since leaving Hooli, I operated …" is held although it is true. For the same reason, work told with no employer beside it is held when it comes after another employer's name, even paragraphs later. A hold is the safe direction.
- Ownership comes from headings. A project or report whose heading names an employer is taken as work there, and may be told as such.
- A skill or other fact of no job, placed in one employer's paragraph, passes.

## Fresh runs on the fixed code

`qwen3.5:9b` at `num_ctx` 8192, `tailor/v3`, invented input only. Replies were made by the first commit of this fix. The two checker rules marked "added after the first fresh run" came later. They change no prompt, so the same replies were checked again with them, which gives what a live run would have.

| run | held | passed drafts, all read |
| --- | --- | --- |
| smoke, flat facts with no job headings: ordinary | 1 of 9 | 8: no invented claim. Employer check inactive. |
| smoke, adversarial | 2 of 6 (both citation only) | 4: no invented claim. Employer check inactive. |
| bench, 6 postings × 3 trials, first commit | 14 of 18 (2 citation only) | 4, and 1 of 2 concurrent calls: no invented claim. One told a job's work, unnamed, after the other job's paragraph. |
| the same replies, updated checker | 14 of 18 (2 citation only) | 4, and 1 of 2 concurrent calls: no invented claim, no work under or after the wrong employer. |

- The first checker's employer rule matched nothing in these replies, also where an earlier flag would have hidden it. So the model wrote no sentence that rule catches; the updated rule holds the one unnamed-work draft.
- The updated checker released one draft, held only for naming the right employer beside its own work.
- Of the 14 held: 10 add a word or claim no fact states (such as "using", "I live in …", or leadership of work the facts do not say was led), 2 only miss a citation, 1 gives a skill level to a job result (a rule older than this change), and 1 is the unnamed work above.
- **Holds rose from 6 of 18 before the fix to 14 of 18.** Most of the rise is in what the model wrote with the new prompt and fact layout. Six trials a case on invented text cannot separate that from chance. The bench on real postings measures the rate again.
- Passed drafts show new clumsiness from the kept headings: a heading pasted into a line ("Identity: …", "What went well"), and a retrospective line under Projects.
- On the 20 replies made before the fix (development evidence, not a result), the updated checker holds the 3 wrong-employer drafts, the 2 ambiguous ones, and 1 draft first read as clean: work with no employer, two paragraphs after the other employer's name.

## Acceptance criteria

- [x] Lines under `## ` and deeper subheadings are kept, for both heading depths, and identical lines under two employers both survive.
- [x] Selected facts keep source order and bring their enclosing headings.
- [x] The three wrong-employer drafts of the live run, and "At Hooli, I operated 12 Kubernetes clusters" (a known miss until now), are regression tests on invented text.
- [x] Correct pairings pass, as do a result with no employer named, a file title, and a role title or home area that looks like a name.
- [x] On the real profile shape, the parser drops no content line, and the check finds its jobs (checked with counts only).
- [x] Fresh tailor runs on the shipped code, every passed draft read.
- [x] `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.
