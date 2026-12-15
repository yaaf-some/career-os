# ADR-024: The D1 data model, and what stays out of it

- **Status:** accepted, 2026-12-09
- **Builds on:** ADR-015 (fit results), ADR-020 (D1 and R2 are the source of truth), ADR-021 (role family and signals), ADR-022 (evidence before claims), ADR-023 (documents)
- **Starts from:** `worker/migrations/0001_baseline.sql`, which already holds sources, jobs, applications, notes, tags, contacts, activities, events and saved views. Everything below is added by later migrations, each shippable with its feature.
- **Implemented (2026-12-09):** `0002_jobs_signals_fit` (job columns, `job_signals`, `config_versions`, `fit_results`, `job_current_fit`), `0003_fact_bank` (`facts`, `fact_versions`, `facts_current`, `claim_rules`, `open_questions`), `0004_documents_evidence_companies`, `0005_collection_and_ops` (`source_policy`, `fetch_tasks`, `usage_daily`, `review_queue`, `ai_audit`, `budget`). Choices the list above left open: `config_versions` holds one whole-config snapshot per row, identified by hash; `fit_results` records a hash of the fact bank it used (`facts_hash`) rather than a foreign key, because a score reads the whole bank; append-only is enforced by triggers on `fit_results`, `fact_versions` and `document_versions`; `ai_audit` stores counts and cost, never prompts or posting text; a `forbidden` source cannot be enabled (a table check). Index costs are still unmeasured (see Consequences).

## Context
The earlier Rust app's schema is the closest model (its fit results already follow ADR-015), and the earlier file-based system had a fact bank with rules the data model must carry, not only cite. D1's free plan sets hard budgets (verified 2026-12-09, see the limits digest): 5 million rows read and 100,000 rows written per day, 50 queries per Worker invocation, 500 MB per database, 7 days of Time Travel. Writes are the scarce budget.

## Decision
**1. Keep what the baseline has;** extend `jobs` with `role_family`, `content_hash`, `first_seen_at`, `last_seen_at`, `closed_at` and a `state`. A posting that has not changed (same hash) is not rewritten.

**2. New tables, in the order the features need them:**
- `job_signals`: one row per extracted signal (kind, matched phrase, character offset, engine version). The phrase is verbatim, so a person can check it. Insights are queries over this table.
- `fit_results`: append-only, never updated: job, facts id, config hash, engine version, verdict, primary rule, parts, flags, score. The latest row per job is a view. Old rows are a regression set.
- `config_versions`: targeting rules, gate thresholds, scoring weights and the pay floor as versioned rows (private, never in git). A fit result records the version it used.
- `facts` and `fact_versions`: the fact bank, carried as data: statement, source reference, **status** (verified, draft, work in progress, to be decided), **allowed uses** (which kinds of document may cite it), and the retired flag with the reason. Versions are append-only.
- `claim_rules`: banned numbers, retired claims, verbs that may not be upgraded, and numbers that may not be attached to a given project. The draft validator reads these; they are data, so a new rule needs no code release.
- `open_questions`: each question, its answer, the date, and the facts it produced. Answering one is how a fact is created.
- `documents` and `document_versions` (ADR-023): kind, state, R2 key, content hash, the fact ids cited. Append-only.
- `evidence`: one row per artifact (ADR-022): what it shows, what it does not show, link, date, status (planned, built, published).
- `source_policy`: per provider and per board, the daily cap, attribution text, whether bulk storage is allowed, last ETag or hash. Adapters read it; a source with unclear terms ships disabled.
- `review_queue`, `ai_audit`, `budget`: as in ADR-020 (an audit row per model call, a daily budget, a kill switch).
- `fetch_tasks` and `usage_daily` (ADR-025): the queue of fetch tasks with lease and attempt count, and per-day counters of requests, rows, queue operations, browser time and model tokens that drive the usage panel.
- `companies`: one row per employer with the research notes, replacing a folder of text files.

**3. Write budget rules.** Upsert a job only when its hash changed; write signals and fit results only for new or changed jobs; batch with `db.batch`, at most 50 queries per invocation; keep an index only when a query needs it, because each index entry is extra row writes (confirm by measuring on real volume). Keep posting text in D1 while a job is open; move it to R2 when closed or when the database nears 80% of its size. At 80% of the daily row budget, stop discovery and keep the app read-only.

**4. Never in D1:** passkeys, push subscriptions, mail threads, calendar events, email drafts and integration tokens (the earlier app's tables for these are not imported). Secrets stay in Worker secrets.

**5. Scoring weights are data, and they are decided.** The owner chose the weights the earlier system used: 35, 25, 25 and 15 for role and stack, level reachability, culture and logistics with pay. They live in `config_versions` and each result records its version, so a later change never rewrites history. This supersedes the 35, 25, 20, 20 split in ADR-015's rubric; the gates-before-scores order, integer arithmetic and engine version in ADR-015 stand. Amended on 2026-12-15 (engine 5, issue #442, grill rounds 11 and 12): the culture part is gone and a stored culture weight is added to role and stack, so the owner's split reads 60, 25 and 15; the weights stay data.

**What the role-and-stack part measures.** It is not a fixed list of favoured tools. Code extracts the posting's stated requirements and responsibilities, and matches each against the whole fact bank: every skill tier, project, and piece of experience the owner has, not a short headline set. The part is the weighted share of requirements that have supporting facts, with the strength of the best supporting fact (verified production work counts more than a lab, a lab more than a work in progress) and the gaps listed by name. The same matching later chooses which facts a tailored document cites, so scoring and tailoring agree. Nothing is scored from a fact whose status does not allow it.

**6. Migrations are forward-only and tested:** each migration runs against an empty database in CI and against a copy of the imported data in a drill. Restores follow `docs/runbooks/d1-restore.md`.

## Consequences
- (+) The fact bank's honesty rules are enforced by code reading data, not by a person remembering them.
- (+) Every score, claim and document can be traced to a version of its inputs.
- (−) More tables than the first feature needs; each one lands with the feature that uses it.
- (−) The row-write budget is verified but the effect of indexes is not; measure on the first full import and revise.
