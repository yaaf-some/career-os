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
   - A clause is under the employer named before it in its sentence, else after it, else last named in the same cover letter paragraph or job section of the resume. A section heading that names an employer covers its items.
   - The clause is held when every cited fact that says it belongs to another job. Facts that belong to no job pass anywhere.

## Consequences

- **Fact IDs change once** for every fact under a heading, because the ID covers `section`. Nothing looks old IDs up in the current bank: a stored tailor version keeps its own copy of the facts it cited. No migration.
- The same line under two employers is now two facts. Before, one of them was lost.
- The search index covers `section`, so heading words now count when facts are ranked.
- A saved version's evidence view shows the full heading path as the fact's section.

## Limits

- The check needs one heading per job in the experience file, with a year or a role title.
- It sees an employer only by name: not by a role title ("As a Backend Engineer, I …"), a short form of the name, or a name that comes only in a later sentence than the work.
- A fact under no job, such as a line directly under the file title, can be put under any employer.
- It reads order, not grammar, so "Since leaving Hooli, I operated …" is held although it is true. A hold is the safe direction.

## Acceptance criteria

- [x] Lines under `## ` and deeper subheadings are kept, for both heading depths, and identical lines under two employers both survive.
- [x] Selected facts keep source order and bring their enclosing headings.
- [x] The three wrong-employer drafts of the live run, and "At Hooli, I operated 12 Kubernetes clusters" (a known miss until now), are regression tests on invented text.
- [x] Correct pairings pass, as do a result with no employer named, a file title, and a role title or home area that looks like a name.
- [x] On the real profile shape, the parser drops no content line, and the check finds its jobs (checked with counts only).
- [ ] Fresh tailor runs on the shipped code, every passed draft read.
- [x] `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.
