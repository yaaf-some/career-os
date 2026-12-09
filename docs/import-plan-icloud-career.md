# Import plan: the earlier iCloud `career` system

An earlier local pipeline (Python scripts, markdown data, a SQLite database) already works well. This plan brings its logic and its data into career-os. D1 and R2 become the source of truth ([ADR-020](adr/ADR-020-automation-first-ai-second.md)). **Nothing personal is committed to git** (AGENTS.md rule 1): this document describes kinds of data, never values.

## What the earlier system is
- **Code:** a scanner with gates (title keywords, level, excluded domains, location, years asked), a four-part rubric, a score floor, a full-text backfill, a 30-day expiry sweeper, a JSON-LD job-posting fallback, free JSON/RSS feeds, a board generator and a draft validator.
- **Design docs:** decisions (collection is board-first and read-only, scoring in code, research only for the shortlist, never submit or send), a tailoring spec with a fixed source order, and an open-questions log.
- **Data:** a fact bank where every CV bullet must cite a fact; a profile (identity, skills in tiers, targeting rules, experience, projects); company write-ups; per-job application folders (tailored CV, cover letter, fit table, selection notes); a board snapshot; a list of about 80 job boards.

## State of the data (found 2026-12-09)
There are two earlier job universes, not one:

1. **The Python pipeline's database** no longer exists (its folder was removed with the old runner) and the copies in iCloud are empty. Recoverable: the board snapshot (stages and scores at 2026-12-08), company write-ups, application folders, the fact bank and profile. Its jobs are rebuilt by rescanning.
2. **The earlier Rust app's database** survives in the owner's nightly backups (SQLite, a SQLx migration history, a Litestream footprint; the latest backup is 2026-12-09). Aggregate shape, no values: about 200 jobs discovered between 2026-11-28 and 2026-12-07, nearly all with full posting text; one fit result per job in the ADR-015 shape (facts id, config hash, engine version); 56 enabled board sources (Greenhouse, Ashby, Lever and one other provider); a handful of applications and events; one profile document and one rule set; AI usage events with task, model and prompt version.

About half of the Python shortlist's companies also appear in the Rust database, so the two overlap partly and must be merged by canonical key, not concatenated.

### From the Rust backup: import, recompute, or leave behind
- **Import:** jobs with their full posting text (saves refetching), applications and their events, the board sources, the profile document and rule set, and AI usage events as history.
- **Recompute, do not import:** fit results. The new engine reruns them from the imported jobs and facts, and the stored results become a regression comparison set (same engine version means same answer).
- **Leave behind (never import):** integration configuration (it can hold tokens), passkeys and push subscriptions (tied to the old app's origin and useless to the new one), mail threads, calendar events and email drafts (personal mail and schedule data the new product does not need). Rotate any credential that sat in the old integration configuration.
- Work on a copy of the backup, opened read-only; never write into the backups folder.

## What goes where
| Kind | Destination | In git? |
|---|---|---|
| Gate and scoring logic, parsers, adapters, validator | Worker code in TypeScript, with tests | Yes (after review for personal details) |
| Public example config (a few sample boards) | Repo fixtures | Yes |
| Real board list, targeting rules, pay floor, location rules, dealbreakers | D1 config tables | No |
| Fact bank, profile, experience, projects | D1 (structured, versioned) with R2 for long text | No |
| Company write-ups, applications, drafts, board snapshots | R2 objects indexed in D1 | No |
| Job rows, fit results, events, audit | D1 | No |

## Port list (code, in this order)
1. **Gates:** reconcile the earlier gate set with ADR-015's seven gates and fixed order. Keep the fixes the old handoff already listed: do not drop "architect" roles by title alone, accept contract roles, and block non-US markers even when a posting says remote.
2. **Rubric:** ADR-015's four-part, integer-arithmetic rubric is the target; use the old scores only as a comparison set.
3. **Collection adapters:** one adapter per board provider and per feed, behind the guarded fetcher, each with a per-source daily cap and polite request limits.
4. **JSON-LD fallback:** parse job-posting blocks from career pages deterministically.
5. **Full-text backfill and expiry sweeper:** as scheduled Queue work.
6. **Role family and signals** ([ADR-021](adr/ADR-021-customer-facing-role-family.md)): classify postings as platform or customer-facing by code, and extract demo, proof-of-concept, discovery, presentation, travel, quota, on-call and runbook signals with the matching text. The stored postings from the Rust backup are the first corpus for them and for the golden set.
7. **Draft validator:** a program that rejects banned phrases, retired claims and uncited claims; it runs before any draft reaches the review queue.
8. **Scrub on the way in:** the old scanner identifies itself with a contact address in its HTTP user agent. Use a generic client name (AGENTS.md rule 1).

## Data model sketch (D1)
`sources` (board or feed, provider, enabled, cap), `jobs` (normalised posting, content hash, first and last seen, state), `job_facts` (extracted facts with verbatim quotes), `fit_results` (append-only, with engine version and config hash, per ADR-015), `companies`, `applications`, `documents` (R2 key, kind, version, state), `facts` (the fact bank, versioned, with status and retired flags), `config` (targeting, skills tiers), `review_queue`, `ai_audit`, `budget`. Free-plan D1 limits apply (50 queries per invocation, 500 MB per database); use batching.

## Improvements over the earlier system
- Versioned, queryable fact bank with the citation rule enforced in code, not by convention.
- Append-only, reproducible fit results with the engine version recorded.
- Per-provider adapters with content hashing, so a changed posting is detected and a duplicate is not rescored.
- Scheduled, resumable work on Queues instead of one long script; a limits budget table so the free plan is never exceeded.
- A review queue replacing generated markdown boards, with approval and rejection recorded.
- No dependence on a local machine, a local scheduler, or a personal reminders app.

## Status (2026-12-09)
The Rust backup importer exists: `worker/tools/import-backup`, run by the owner per [runbooks/import.md](runbooks/import.md). It generates SQL (not a private endpoint, which would need a service token that is unverified on the free plan), covers sources, jobs with text, applications and events, and was rehearsed read-only on the newest backup (counts only: 56 sources, 201 jobs, 7 applications, 12 events, no scores). **Loaded into production on 2026-12-09** from the 2026-12-09 backup, with the same counts; a restore point was taken first. Not built yet: the profile, fact bank, rule set, AI usage history, and the iCloud-side data (company write-ups, application folders, board snapshot).

## Steps
1. **Cloud session:** TypeScript port of gates, adapters and validator with fixtures and tests (roadmap Track 3 slice 1).
2. **Cloud session:** D1 schema and migrations; a private import endpoint behind Access (owner-only, write requires the client header).
3. **Owner, desktop session (admin):** export the iCloud data and load it through the import endpoint. Personal data moves over an authenticated request, never through git.
4. **Cloud session:** rescan to rebuild jobs; compare new scores with the old board snapshot as a regression check.
5. **Owner:** review the import, then retire the iCloud folder to an archive.

## Open questions
- ~~Is any backup of the old database available?~~ Yes: the Rust app's nightly backups (see above). The Python pipeline's database stays unrecovered.
- Which credentials lived in the old integration configuration? Rotate them.
- Which old open-questions entries still block fact-bank bullets? They carry over as gaps.
- Reminders and daily review: replace with an in-app digest and, later, web push.
