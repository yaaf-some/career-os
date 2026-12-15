# Architecture

## Shape

```
Browser ─► Cloudflare edge ─► WAF rate limit ─► Access ─► Worker ─► D1
                                  (zone rules)   (owner)   │  ├─► static assets (web/dist)
                                                           │  └─► Cron: discovery (queue in D1); extraction behind the posting guard (Workers AI)
```

One Worker, one database, one hostname. `run_worker_first` routes every request, assets included, through the Worker so that identity is verified once, in one place, for everything.

## Components

| Component | Where | Notes |
|---|---|---|
| Worker API | `apps/worker/src` | Hono; `createApp()` is dependency-injected so tests run under plain Node |
| Access verification | `apps/worker/src/access.ts` | `jose`; cached JWKS; fail closed |
| Security headers | `apps/worker/src/security.ts`, the policy in `apps/worker/src/csp.ts` | CSP (no inline script or style), HSTS, etc. on every response |
| Discovery | `apps/worker/src/discovery` | Cron-driven board scans of public job-board APIs (ADR-025); queue in `fetch_tasks`; see "Discovery" below |
| Scoring engine | `apps/worker/src/scoring` | Pure: gates, then a three-part integer rubric (stack, level, logistics), `ENGINE_VERSION` pinned by a golden-set test (`apps/worker/test/scoring`, synthetic data only). Runs after each extraction and on `POST /api/score/run` |
| Schema | `apps/worker/migrations` | Numbered, forward-only SQL: 0001 baseline, 0002-0005 for the ADR-024 model (signals, fit results, fact bank, documents, collection and operations), then one file per change. Tests include a drill that migrates a database already holding data |
| Web app | `apps/web/` | React 19 PWA, TanStack Router/Query; the WaterLine world is the only screen |
| Infra | `infra/` | OpenTofu: Access app + policy, WAF rate limit, zone hardening (TLS 1.2 floor, 0-RTT off, HTTPS redirect, HSTS, DNSSEC, null SPF, reject DMARC) |
| Delivery | `.github/workflows` | `ci.yml` (gate), `infra.yml` (PR plan; reusable), `deploy.yml` (reusable) `release.yml` (main: Infra when `infra/` changed, then Deploy, then Conformance), `conformance.yml` and `drift.yml` (read-only, scheduled) |

## Request lifecycle

1. WAF rate limit counts the request (per colo + IP).
2. Access authenticates the owner (passkey), or a named service token (the widget, the Claude operator; policy `non_identity`), and adds the signed assertion.
3. The Worker verifies signature, issuer, AUD and expiry, then the identity: the owner's email, or a service token's client ID (`common_name`) mapped to a role in `SERVICE_CLIENTS`. A role is held to its scope (`roleAllows`: the widget reads `/api/today` only; the operator reads `/api/*`). Failure stops here.
4. `/api/*` is handled by routes; anything else is served from static assets with SPA fallback.
5. Security headers are applied on the way out; API responses are `no-store`.

## API (phase 2)

All routes sit behind the Access check. Writes also need the `X-CareerOS-Client: web` header (a cheap CSRF guard: cross-site forms cannot set it, and CORS is never enabled). Bodies are validated with zod, capped at 64 KiB, and errors are `{error, code}`.

| Route | Purpose |
|---|---|
| `GET /api/jobs`, `POST /api/jobs` | List ranked by score, up to 500 a page, each job with its application's `stage` and no posting text (`{jobs, total}`); quick-add with canonical-URL dedupe (`{job, duplicate, descriptionResult}`) |
| `POST /api/jobs` (Add a job), `POST /api/jobs/match` | Add a job found anywhere (`apps/worker/src/routes/intake.ts`, `apps/worker/src/intake/`, `docs/runbooks/add-a-job.md`). Body `{url?, title?, company?, location?, description?, via?, addAnyway?}`: a link, the posting text, or role and company. LinkedIn and Indeed links are reduced to the posting. The Worker checks the search first (same link, same Greenhouse/Lever/Ashby posting, same company, title and place); a certain match answers 200 `duplicate: true` with `match`; a close one (`match.how = 'similar'`) answers 200 with `job: null`, and `addAnyway: true` saves it as a new job. Then it looks on the company's scanned board (gated like a scan, counted in `usage_daily`, at most 2 boards); a find is saved with the board's link and text (`foundOn`), the link it came by kept as a note. Saved as `manual` (never hidden), tagged `via:<site>`; with text, it is read and scored at once (`reading`). `/match` is the read-only check (`{match}`) |
| `POST /api/operator/jobs`, `POST /api/operator/match` | The operator lane's feed (for example a daily Indeed search, `docs/runbooks/operator.md`): the same intake with `via` required, saved as `discovery`. Answers `{status: 'added' \| 'duplicate' \| 'possible_duplicate' \| 'filtered', jobId?, how?, foundOn?}`: a close match is not added, a place clearly outside the owner's area is not saved. Added jobs wait for the Cron to read them |
| `GET /api/jobs/:id`, `PUT /api/jobs/:id/description` | One job with its posting text and application (`{job, application}`); set the posting text |
| `POST /api/jobs/:id/remove`, `POST /api/jobs/:id/unremove` | take a job off the lists without deleting it (`removed_reason` owner or gone), and put it back; refused (409) for a job with an application (`docs/runbooks/discovery.md` §4c) |
| `POST /api/triage/:id` | shortlist / skip / blacklist / restore; shortlisting creates the application, and restore (the undo) removes it again while it is untouched (still shortlisted, never applied, no follow-up, no notes) |
| `GET`/`PATCH /api/tracker` | Pipeline entries; stage, follow-up, notes. Moving back to `shortlisted` (undoing a send) clears `applied_at` |
| `GET`/`POST /api/sources`, `PATCH /api/sources/:id` | Job-board sources (https only) |
| `POST /api/sources/scan` | "Scan now": queues high-priority scans, for all readable sources or one `source_id`; returns `202 {queued, status}` (the scan itself runs on the cron ticks) |
| `GET /api/sources/policy` | Read-only. One row per provider (`provider`, `enabled`, `terms_status`). No write: the switch and the terms are set by hand (`docs/runbooks/discovery.md`) |
| `GET /api/week?since=` | Read-only, for the "Your week" recap: `decided` (`jobId`, `at`) from the audit log's triage actions since `since`, where a later `job.restore` (an undo) cancels the decision before it, and `sent` (`jobId`, `at`, `title`, `company`) from `applications.applied_at`, which an undone send clears. `since` is an ISO time no more than nine days back and not in the future (the client sends the start of its local week and groups by its own day); otherwise 400 |
| `GET /api/usage` | Read-only, today's UTC counts: `freePlan` (each free-plan limit with `value: null`, since the Worker counts none of them yet), `boards` (`requests` from `fetch.<provider>` and each provider's `dailyCap`), `scans.rowsWritten` (`rows_written`), and `ai` (`calls` and `tokens` summed from `ai_audit` for the day) |
| `GET /api/settings`, `PUT /api/settings/:key` | Whitelisted, validated settings |
| `GET /api/version` | The commit this Worker was built from (`GIT_SHA`, set by the Deploy workflow); "unknown" outside CI. No screen shows it now |
| `GET /api/today`, `GET /api/sync-runs` | Today: follow-ups due within a day and the openings waiting for a decision (`date`, `followUpsDue`, the best five `openings` and `openingsTotal`); run history |
| `GET /api/jobs/:id/signals` | Read-only. The job's role family, its code-extracted signals (`kind`, verbatim `phrase`, `charOffset`) and its requirements (`level`, `skill`, `years`, verbatim `quote`, `charOffset`), plus the extraction state (`extraction`, null until a run has seen the job) |
| `POST /api/extract/run` | Owner-triggered extraction batch, at most 20 postings (`{limit?}`). Returns the run summary (counts, dropped items, model calls, and `stoppedFor` when the budget, the kill switch or a missing AI binding stopped the model step). Audited as `extract.run` |
| `GET /api/operator/queue` | The operator's lane (ADR-020 tier 3, `docs/runbooks/operator.md`): up to 10 postings that still need their requirements (never read, at `signals`, or `ai_failed`), oldest first (the Cron reads technical titles newest first), never a guarded one: `{task, jobs: [{id, title, company, text}], remaining, guardedSkipped}`. `text` is the guard's cleaned text, capped like the model step's input |
| `POST /api/operator/requirements` | The operator hands back one posting's requirements: `{jobId, model, requirements: [{level, skill, years, quote}]}`. The Worker re-runs signals and the guard (409 `GUARDED`), keeps an item only if its quote is verbatim in the original posting, marks the run `complete` with model `operator:<model>`, writes an `ai_audit` row (tier `claude-operator`) and an audit row (`extract.operator`, counts only), then scores the job. `?dryRun=1` runs the checks and returns the kept items without writing. With the feed below, the operator token's only writes |
| `POST /api/score/run` | Owner-triggered scoring batch, at most 50 postings (`{limit?}`): `{scored, dropped, stoppedFor}` (`no_config` or `no_facts` until the profile is loaded). `POST /api/extract/run` also scores right after it extracts and returns that summary as `scoring`. Audited as `score.run` |
| `GET /api/facts` | Read-only. The current, unretired facts from `facts_current`: `id`, `statement`, `kind`, `status`, `sourceRef`, `allowedUses`, and `tags` (the stored tags plus the vocabulary's, as the scorer computes them). Plus `total`, `counts` by kind and `untagged` (facts with no tag) |
| `POST /api/facts/:id/retire` | Body `{reason}` (required, 1 to 200 characters). Appends the next `fact_versions` row with `retired = 1` (the table is append-only). 404 for an unknown fact, 409 if already retired. Returns `{id, version, retired}`. Audited as `fact.retire` with ids only. The next scoring run rescores, since the facts hash changes |
| `POST`/`DELETE /api/jobs/:id/unfilter` | "The filter was wrong", and its undo. POST needs the newest result to be a drop (else 409 `NOT_FILTERED`): it records a `fit_overrides` row (migration 0010) and scores the job again at once with its gates off (the result carries the `gates_overridden` flag). DELETE removes the override and rescores with the gates. Audited as `fit.unfilter` and `fit.refilter` |
>| `GET /api/jobs/:id/fit` | Read-only. The newest fit result (`verdict`, `score` 0 to 100 or null, `primaryRule`, `matchedRules`, `parts` with reasons, `gaps`, `flags`) and the strip: each stated requirement with its `quote`, its skill `tags` and `coverage` (`covered`, `stretch`, `missing`, or `unknown` when the label names no known skill). `profileLoaded: false` and an empty strip until the profile is imported |
| `GET`/`PUT /api/tailor/templates` | Owner only (the operator and the widget are refused, `access.ts`). GET: the current template per family (`{templates: [{id, family, version, text, createdAt}]}`). PUT `{family, text}`, family `default`, `platform` or `customer_facing`: appends the next version after the template parses, otherwise 400 with the parse error's `code` (for example `template_unknown_slot`). Audited as `tailor.template`, ids only |
| `GET`/`PUT /api/tailor/settings` | Owner only. Banned phrases (up to 100), the baseline fact ids in order (up to 50; each must be a current, unretired fact, else 400 `UNKNOWN_FACT` naming it) and `maxBullets` (1 to 12). One row, defaults until saved. Audited as `tailor.settings`, counts only |
| `POST /api/jobs/:id/draft` | Owner only. Body `{whyCompany, closing}` (owner-typed; blank is a 422). Composes a cover note from the job's latest requirements, the unretired fact bank, the templates and the settings (`citableUses` `cover` and `cv`). Returns the draft: `id`, `status: 'draft'`, `text`, `bullets` (each with `factId`, `versionId`, `statement`, `answers`), `near`, `gaps`, `unused`, the template id, version and family. 422 with the composer's or the checker's `code` (for example `owner_input_empty`, `banned_phrase`) when refused, with `slot` or `phrase` where it applies; 409 `TEMPLATE_MISSING` with no default template, or `DRAFT_SENT` once the current draft is frozen. A new draft supersedes the job's earlier unfrozen drafts. Audited as `tailor.compose`, ids and counts |
| `GET /api/jobs/:id/draft` | Owner only. The current (not superseded) draft, or 404 |
| `POST /api/jobs/:id/draft/approve` | Owner only. Re-checks the current draft against D1 (below). 200 with the approved draft (approving again is a no-op). 409 with `code` and, where it applies, `factId`, `versionId` and `check` when a re-check fails (the draft stays a draft), `DRAFT_SENT` for a frozen draft, `ALREADY_SENT` once the application has an applied time. Audited as `tailor.approve` |
| `GET /api/jobs/:id/prep` | Owner only (ADR-028). Computed on read, nothing stored: `{company, title, items, counts}`. Each item has `skill`, `level`, the posting `quote`, `state` (`talk`, `near`, `prepare`), `why` (`missing`, `unknown`, `unverified` or null) and up to three `facts` (`factId`, `versionId`, `statement` byte for byte; current, verified, unretired). 404 for an unknown job |
| `GET`/`PUT /api/tailor/cv/templates` | Owner only. The tailored CV's templates (ADR-027), kept apart from the cover note's: same shape and families, but the grammar is `{{company}}`, `{{title}}` and one or more `{{section:key}}`. 400 with the parse error's `code` (for example `template_section_slot`). Audited as `tailor.cv_template` |
| `GET`/`PUT /api/tailor/cv/settings` | Owner only. `{sections: [{key, factIds, maxBullets}]}`: up to 12 sections, each with up to 50 fact ids in the owner's order and a limit of 1 to 12. A fact may be in one section only (400 `FACT_REPEATED`), and each must be current and unretired (400 `UNKNOWN_FACT`). Banned phrases are the cover note's. Audited as `tailor.cv_settings`, counts only |
| `POST /api/jobs/:id/cv` | Owner only. No body. Composes a tailored CV from the job's requirements, the bank (`cv` use only), the CV templates and sections. Returns `id`, `kind: 'cv'`, `status`, `text`, `sections` (each `{key, bullets}`, bullets as in a draft), `near`, `gaps`, `unused` (reason `not_in_cv`, `fact_already_cited` or `over_limit`), and the template id, version and family. 422 with the composer's `code` (for example `section_empty`, `template_unknown_section`), 409 `TEMPLATE_MISSING` or `DRAFT_SENT`. Supersedes the job's earlier unfrozen CV. Audited as `tailor.cv_compose` |
| `GET /api/jobs/:id/cv`, `POST /api/jobs/:id/cv/approve` | Owner only. As the cover note's read and approve, over `tailor_cv_drafts`, with the CV re-check (below). Audited as `tailor.cv_approve` |

Every mutation is one `db.batch()` (atomic) that also appends an `audit_log` row and, for jobs, a `job_events` row. Routes for profile, mail and calendar do not exist yet and return a JSON 404.

Marking a job `applied` (`PATCH /api/tracker`) re-checks an approved cover note first: a failed check is a 409 with the same `code`, `factId`, `versionId` and `check`, and nothing changes. On success the draft is frozen in the same batch (`tailor.freeze`). An approved tailored CV is re-checked and frozen the same way (`tailor.cv_freeze`); its refusal carries `document: 'cv'`. A job with no draft, or with an unapproved one, is marked sent as before.

## Discovery (ADR-025)

Two Cron Triggers (`apps/web/cloudflare.config.ts`, `triggers.scheduled`) call one function, `runDiscoveryTick` in `apps/worker/src/discovery/index.ts`, from the Worker's `scheduled` export:

1. **Daily, `0 6 * * *` UTC:** enqueue one `board_scan` task per due source (not scanned in the last 23 hours). One `INSERT ... SELECT`, so it costs a fixed number of queries whatever the source count.
2. **Every 15 minutes, `*/15 * * * *`:** claim one task (lowest lease first, highest priority first) and process it.

The queue is the `fetch_tasks` table (lease in `lease_expires_at`, `attempts`, `state`, `priority`). A claim is a conditional update, so an expired lease is reclaimable and a live one is not. "Scan now" enqueues at priority 10, so it runs before the daily tasks.

**Policy gate.** A source is queued or fetched only when its `sources` row is enabled and its provider-level `source_policy` row (board `''`) is enabled with `terms_status = 'read'`. The gate is checked again when a task runs. Migration `0006` ships the first three providers (Greenhouse, Lever, Ashby) disabled and `unclear`, and `0015` adds SmartRecruiters, Workable and Recruitee the same way.

**Feeds.** Aggregator feeds (Remote OK, Remotive, We Work Remotely, Hacker News "Who is hiring?", Adzuna, USAJOBS; `src/discovery/feeds.ts`, migration `0016`) use the same queue and gate; `processBoardTask` hands a feed task to `processFeedTask` (`feedProcess.ts`). Every parser is code, no model. A feed posting is kept only when its title names one of the source's terms and passes the owner's title gates, and it is saved as `source_type = 'discovery'` with its own company. Adzuna and USAJOBS read optional Worker secrets that the owner sets once in Cloudflare; GitHub never holds them (ADR-046) (`docs/runbooks/discovery.md`, "Feeds").

**Per tick.** One list call, then at most 18 new or changed postings are written, each with at most one detail call (Greenhouse and SmartRecruiters; Lever, Ashby, Workable and Recruitee return descriptions in the list). A board with more work is re-queued two minutes later. The bound keeps one tick under D1's 50-query budget. Unchanged postings are skipped by a SHA-256 of the posting id and a change key; a changed Greenhouse posting is found by `updated_at`.

**Writes.** A new posting becomes a `jobs` row with `source_type = 'ats_board'`, `source_id` = the source, `triage_status = 'pending_triage'`, and a `created` `job_events` row. An existing job whose canonical key matches but is not discovery-sourced is never overwritten.

**Client.** `career-os-discovery/1.0`, GET only, redirects not followed, 10-second timeout, an 8 MiB body cap read while streaming, and the fixed API hosts (the board token is validated and path-encoded). A 429 backs off for `Retry-After` (clamped to 1 minute to 1 hour), a 401, 403 or 404 is recorded and never retried, and other faults retry with backoff up to three attempts.

**Records.** Each task writes a `sync_runs` row (`run_type = 'discovery'`, counts and status, the provider in `meta_json`, no board names and no posting text) and `usage_daily` counters (`requests`, `rows_written`, `fetch.<provider>`, which also drives the per-provider `daily_cap`).

Runbook: [`runbooks/discovery.md`](runbooks/discovery.md).

### Extraction flow (`apps/worker/src/extract/`)

Run by `runExtraction(env, {limit})`, from two places: the frequent Cron (`*/15 * * * *`, in the `scheduled` export, 2 postings a tick, after the discovery tick in the same invocation) and `POST /api/extract/run` (owner-triggered, up to 20). The daily Cron does not run it.

1. **Pick.** Jobs with posting text and no `extraction_runs` row at the current `EXTRACT_ENGINE_VERSION`, or still at `signals` (their model step was skipped for budget). Up to the run's limit (at most 20), technical titles first (the title names one of the role-family terms the feeds search with, `FEED_DEFAULT_TERMS`), newest first within each group (`QUEUE_ORDER_SQL`, `extract/order.ts`). Other titles are read only once no technical posting is waiting, so the day's allowance goes to the postings most worth reading.
2. **Signals and role family (code, no model).** `signals.ts` matches patterns over the raw posting (demo, proof of concept, discovery calls, presentations, travel percentage, quota, on-call, runbooks, agent wording, years of experience, degree wording, work authorisation, clearance, workplace, pay range), at most 3 matches per kind. Each row stores the verbatim phrase and its offset into `jobs.jd_text`. Role family is `customer_facing` when the title names a sub-family, else `platform`. Signals run whatever the guard finds.
3. **Posting guard (`apps/worker/src/guard/screen.ts`, `docs/trust.md` §2).** A pure function, `screenPosting(text)`, returns the cleaned text and flags. It removes zero-width and bidi characters first, then screens the text with its tags intact and again after stripping tags and decoding entities. Then it strips markup, decodes the named and numeric entities, normalises whitespace and caps the text at 12,000 characters. Flags record the kind and the matched span; only the kinds are stored.

   | Kind | Severity | Meaning |
   |---|---|---|
   | `ignore_previous` | high | "ignore (all) previous instructions" and similar |
   | `instruction_to_ai` | high | a direct address to a model, or an order to score or mark the job |
   | `role_play` | high | "pretend to be", "you are now in …", developer mode, jailbreak wording |
   | `fake_delimiter` | high | the prompt's block name, prompt-style tags or tokens, `System:` at line start |
   | `encoded_run` | medium | a run of 100+ base64-like characters, or long percent-encoded or escaped runs |
   | `hidden_characters` | medium | zero-width, bidi or other control characters (removed) |
   | `url` | low | an `http(s)://` or `www.` URL in the text |
   | `markup` | low | a tag (stripped) |

   A **high** flag ends the posting here: `extraction_runs.status` becomes `guarded`, the kinds go in `guard_flags`, and the model step is skipped. A guarded posting uses no model-call slot and no budget, and is not picked again. Other flags are recorded and the posting goes on. Detectors are linear (bounded gaps, no `.*`); a 50 KB hostile input is covered by a test with a time bound.
4. **Title pre-filter (code, `titlePrefilter` in `scoring/adapter.ts`).** When the owner's profile is loaded, a title that the kind-of-work, excluded-field or seniority gate already drops is not sent to the model: its run is marked `complete` with model `prefilter:<gate>` and no requirements, and the scoring run drops it with that gate's reason. The mark is written when the posting is saved (`arrivalMark` in `extract/prefilter.ts`: job-board postings and discovered intake, in the same batch as the insert), so a queue backlog never delays it. For a posting that arrived without one (saved before arrival marks, 2026-12-15), each extraction run first sweeps up to 50 unread postings from the other end of the queue (other titles first, oldest first; `sweepGatedTitles`) and marks the gated ones the same way, with no model call; the run's own batch also marks any it picks. The owner's own adds are not marked on arrival, and feeds skip such titles before saving. Every copy's seniority gate also includes `DEFAULT_SENIOR_TITLE_TERMS` (senior, staff, principal, lead, manager, director, head of, VP, III and IV), which the copy's own `seniorTitleTerms` add to; "technical account manager" is not read as seniority. "The filter was wrong" (`POST /api/jobs/:id/unfilter`) puts such a run back at `signals`, and the next run reads it with the model, with no pre-filter for that job.
5. **Requirements (Workers AI, `ai.ts`).** The model reads the guard's cleaned text inside a block whose tag carries a fresh random nonce, so posting text cannot close it. The model has no tools, and the reply must be JSON (`response_format` JSON mode). Model: `@cf/openai/gpt-oss-120b`, reasoning effort low, reply budget 4,000 tokens (reasoning tokens count as output). Chosen on 2026-12-10 after a ten-posting pilot through the Worker's quote check (the 8B `llama-3.1-8b-instruct-fast` it replaced made up quotes and wrote sentence-long labels; the reasons are in `ai.ts`). A failure under a replaced model is retried once with the current one. Prompt `jd-extract@v3` asks for labels of one to four words and lists what counts (skills, years, degrees, clearance, citizenship and export control, location, on-call, travel); an item that leaves out `years` is read as `years: null`. The same reply carries four **stated facts** (`extract/facts.ts`, issue #441): for clearance, degree, overall years and base pay, the phrase that states it and whether it is a must or a nice-to-have, or null. The model only quotes; code decides each value from the checked quote (a clearance held now versus one that can be obtained, a strict degree versus "or equivalent experience", the lowest number of years, the yearly base in US dollars, with hourly rates, other currencies and on-target earnings read as unknown). The facts are stored as `job_signals` rows of kind `stated_<fact>` (`_nice` added for a nice-to-have), and `toPostingFacts` passes them to scoring as `clearanceRequired`, `degreeRequired`, `years` and `comp.baseMin`. Postings read before v3 have none until they are read again; their years still come from the signals. A malformed or truncated reply gets one retry, then the job is marked `ai_failed`. When no attempt gets an answer at all (an outage, a retired model, the day's free allowance used up), the job stays at `signals` for a later run and the run stops asking (`stoppedFor: model_unavailable`). Up to 4 model calls per invocation.
6. **Evidence check (`quotes.ts`, ADR-022).** A quote is checked against the **original** `jd_text`, never the cleaned copy. It is kept only if it occurs there after whitespace normalisation (case-sensitive). The stored quote and offset are the raw span from `jd_text`. A quote that spans a removed tag or invisible character is therefore dropped, not stored. Items that fail the item schema or the check are counted (`dropped_malformed`, `dropped_unsupported`) and never stored.
7. **Budget.** Workers AI reports the Neurons each call cost (`usage.neurons`). The model step stops for the day before a call would pass 8,000 Neurons (`DAILY_NEURON_CAP`, 80% of the free 10,000 a day shared by every model, reset at 00:00 UTC; about 75 postings a day at ~90 to 110 each; raised from 6,000 on 2026-12-10). Calls made outside the Worker (a pilot from the `cf` CLI) share the same 10,000 but are not counted here, so probe a new model on one tiny input first. A token cap (`DAILY_TOKEN_CAP`, 250,000, stopping at 80%) is the backstop for a reply that reports no Neurons. Stopped, the signals are kept and the job stays `signals` for a later run. The `budget.kill_switch` for today also stops it. Every attempt writes an `ai_audit` row (task `jd-extract@v3`, tier `workers-ai`, model, tokens, latency, outcome, no prompt or reply) and bumps `usage_daily` (`ai_calls`, `ai_tokens`, `ai_neurons`).
8. **Signals by code.** `export_control` (ITAR, export regulations, U.S. citizen or person, green card) joins degree, clearance and work authorisation among the deterministic signals, so these rules are seen without a model.
9. **Measured on a golden set.** Twenty fictional postings with hand-checked requirements (`apps/worker/test/extract/golden/`) and recorded model runs, scored offline in CI through steps 5 and 6 and the scorer's tags (recall, precision, level, years, made up, planted requirements, and the four stated facts). A change to the model, its effort or the prompt is recorded with `pnpm --filter @career-os/worker golden:record` and must clear `GOLDEN_FLOORS` (`docs/runbooks/golden-set.md`).

Tables: `job_signals` (migration 0002, plus `engine_version`), `extraction_runs` (the processed marker, status `signals`, `guarded`, `complete` or `ai_failed`, the counts, and `guard_flags`, a JSON array of flag kinds; migrations 0007 and 0009) and `job_requirements` (migration 0007).

### Scoring flow (`apps/worker/src/scoring/`)

The engine (`engine.ts`, `gates.ts`, `parts.ts`) is pure: gates first, then three weighted parts in integer hundredths (ADR-015; reworked in engine 5, issue #442). `run.ts` feeds it.

- **Gates, in order:** the kind of work (the title names none of the copy's `workTitleTerms`, which default to the technical title terms the feeds search with), clearance (the posting needs one already held and the copy holds none; "able to obtain" never drops), location (a known place outside the owner's area, or remote only for a region that leaves the owner out, by the same `locationVerdict` the lists hide by), dealbreakers, senior title, pay. A gate fires only on positive evidence.
- **Stretches, not drops:** more years than `maxRequiredYears` and a strict degree the copy does not hold. Each costs the level part 25 points (per year over the owner's years, and for the degree) and adds a flag (`years_stretch`, `degree_stretch`).
- **Parts:** stack (fact-bank coverage of the requirements; a requirement no tag names keeps its own words as an `other:` key and earns half credit), level (years and degree; unknown years earn half), logistics (workplace and pay). Missing information earns half credit, never full marks. Culture is gone: a config stored before engine 5 still parses, with its culture weight added to stack. Platform and customer-facing postings rank the same; the family is information only.
- **Retired rules:** `level_years` and `degree` were gates before engine 5. Older `fit_results` rows and overrides may still name them, and the app still words them.

Each run:

1. **Profile.** The newest `config_versions` row (the owner's targeting as JSON, validated by `profileConfigSchema` in `adapter.ts`) and the current, unretired facts (`facts_current`). Both are personal data loaded by the owner (`runbooks/import.md`, "The profile"), never in git.
2. **Pick.** Up to 50 extracted postings whose newest `fit_results` row is missing or was computed under another engine version, config hash or fact-bank hash, or before the posting's extraction last changed.
3. **Adapt (`adapter.ts`).** Stored signals and requirements become the engine's input. Requirement labels and fact statements both go through one tag vocabulary (`vocab.ts`), so "K8s" in a posting meets "OpenShift" in the bank as `kubernetes`. A label with no known tag is shown in the strip as unknown and scored at half credit. What extraction cannot answer stays null (the place, a hard years or degree requirement), and null never drops a posting. Work terms, title dealbreakers and senior title terms match as whole-word runs.
4. **Write.** One batch: an append-only `fit_results` row per posting and `jobs.fit_score` mirrored (0 to 100; a drop is stored as 0). Lists ordered by fit (`SCORE_ORDER`: Today's openings, the job list) put scored postings first, then postings not scored yet, then filtered ones, so a session never leads with what the engine rejected.

It runs after every extraction: on the frequent Cron (up to 20 postings, chained after the extraction tick and run even when extraction failed) and after `POST /api/extract/run`. `POST /api/score/run` runs it alone, for instance after a profile import.

The strip (`stripFor`) and the stack part both read coverage through `coverageOf`: production or project evidence covers a tag, a lab or work in progress is a stretch, a `tbd` fact never counts. Adding a tag or synonym to the vocabulary changes results, so it bumps `ENGINE_VERSION`.

## Tailoring (ADR-026)

`apps/worker/src/tailor/` holds the pure composer and its checker: no D1, no model call, no Neurons. Slice 2 adds the storage and the routes: `tailor/store.ts` (the D1 loaders and the approval re-check) and `routes/tailor.ts`, over migration `0011_tailoring.sql`. Tests: `apps/worker/test/tailor-routes.test.ts`. A draft is made only from three kinds of piece: owner template text, one fact's statement copied byte for byte, and a slot value. Its invariants, each proven by a test in `apps/worker/test/tailor/`:

- **Citable facts only.** A fact is citable when it is the current version, `verified`, not retired, and its allowed uses intersect the document's citable uses (`citableReason`). The bank is the scoring bank, and coverage comes from `coverageOf`, the same matcher the strip reads. It now also returns the usable facts that reach the coverage, strongest first.
- **Coverage decides the bullets.** A covered requirement gets a bullet from its best citable fact not yet cited (strength, then tags shared, then id). A stretch is a near item, and a missing or unknown requirement is a gap. A covered requirement with no citable fact is a gap too, with the reasons. An owner baseline fills only the bullets the job did not fill, and its bullets record no requirement.
- **Strict templates.** `{{slot}}` from the fixed list only (`company`, `title`, `bullets`, `why_company`, `closing`). Anything else that starts `{{` is an error. `bullets` appears exactly once. Every template in the map is checked, and the role family's template is used when present, otherwise `default`.
- **Owner words and posting text.** `why_company` and `closing` are never blank. Company and title are cleaned (control and bidi characters, line breaks and markup removed, whitespace collapsed) and capped at 80 and 120 code points; empty after cleaning is refused.
- **Banned phrases.** A case-insensitive match anywhere in the final text refuses the draft and names the phrase. The list is read again at approval and at marking sent, so a phrase banned after a draft was composed still stops it (409 `banned_phrase`).
- **Final checker.** `checkDraft` walks the template against the recorded pieces and refuses any character it cannot place. `compose` runs it and returns no draft that fails.

**Tables (migration 0011).** `tailor_templates`: append-only (UPDATE and DELETE are trigger-refused), one row per family and version, with the view `tailor_templates_current`. `tailor_settings`: one row (`id = 1`) with the banned phrases, the baseline ids and `max_bullets` as JSON or integers. `tailor_drafts`: `status` is `draft`, `approved` or `frozen`; `superseded` marks an earlier draft of the job; `record_json` holds the checker's full record (template text, slot values, cited fact versions, bullets, near, gaps, unused). A frozen row cannot be updated or deleted, and freezing is only the step after approval.

**Approval and sent re-checks (`tailor/store.ts`, `recheckDraft`).** Both read D1, not the stored record alone. Each cited `fact_versions` row must still exist for its fact, be the fact's current version (else `fact_superseded`), not retired (`fact_retired`), `verified` (`fact_not_verified`), usable for `cover` or `cv` (`fact_use_not_allowed`), and have a statement equal byte for byte to the stored one (`fact_statement_changed`). The template must still exist unchanged, every owner slot the template uses must be filled (`owner_input_empty`), and `checkDraft` must still trace the stored text to the stored record. The baseline is filtered to current, unretired facts before composing, so a retired baseline fact skips rather than blocks.

**The tailored CV (ADR-027; `tailor/cv.ts`, `tailor/cvStore.ts`, `routes/cv.ts`, migration 0012).** The same three kinds of piece, under the same invariants, with sections instead of one bullets slot. The owner's sections say which facts may appear under which heading of their CV template, in their order, with a limit. `composeCv` places, for each covered requirement (must before nice, posting order), the strongest citable fact that sits in a shown section with room, then fills each section from its own facts in order; it cites only facts with the `cv` use, each at most once, and refuses a shown section left empty (`section_empty`). `checkCv` traces the text section by section. Tables: `tailor_cv_templates` (append-only, view `tailor_cv_templates_current`), `tailor_cv_settings` (one row, `sections_json`), `tailor_cv_drafts` (the life cycle of `tailor_drafts`, with the same frozen-row triggers). `recheckCv` shares the per-fact re-check with the cover note (`recheckCited`, with `cv` as the only use), and also refuses a changed template, a failed trace or a banned phrase. A section fact retired since it was saved is dropped from its section before composing. Tests: `apps/worker/test/tailor/cv.test.ts`, `apps/worker/test/cv-routes.test.ts`.

## Daily key check (ADR-046)

On the daily Cron, and on the first scheduled run after a release (the stored commit differs from `GIT_SHA`), `runCredentialsCheckIfDue` in `apps/worker/src/credentials/run.ts` reads the account's API tokens, the Access service tokens and the last day of the audit log with the read-only `CF_ANALYTICS_TOKEN`, compares them with the bundled inventory (`.github/credentials.json`) and stores the resulting plain lines in `settings` (`credentials_check`). `GET /api/today` and `GET /api/usage` return them as `credentials`. It runs whether or not the free-plan meter has paused scans; only the line count is logged.

## Free-tier budget

| Limit | Effect on design |
|---|---|
| 100k requests/day | Ample for one user; assets also go through the Worker |
| 10 ms CPU per invocation | Keep handlers I/O-bound; chunk scans across cron runs; no heavy parsing in the request path |
| 50 subrequests/request | Batch D1 calls with `db.batch()`; scan a few boards per run |
| 5 Cron Triggers | One scheduled handler dispatches by cron expression |
| D1 daily row read/write caps (enforced) | Index every query; paginate; avoid full scans |

## Portability

Standard `Request`/`Response`, Hono, plain SQLite SQL, and OpenTelemetry-friendly structured logs. Cloudflare-specific pieces (D1, assets, Workers AI, Cron) are accessed through bindings in one place so they can be swapped.

## Observability

Workers observability (logs + traces) is on. Logs are structured JSON with an `event` field (`access_denied`, `readyz_failed`, …) and never contain tokens, emails beyond the allowed owner, or posting text.

Each frequent Cron tick that runs extraction writes one `extraction_tick` line: extraction's `processed`, `aiCalls`, `requirementsKept`, `failed`, `guarded`, `prefiltered` and `stoppedFor`, and scoring's `scored`, `dropped` and `stoppedFor` (a step that threw is `null`, and `scheduled_task_failed` names it). To see whether extraction is moving, filter Workers Logs on `event = extraction_tick`: a run of ticks with `aiCalls: 0` and the same `stoppedFor` (`allowance_used_up`, `backoff`, `model_unavailable`, `budget`) says why the queue is stalled. `background_paused` means the free-plan meter held the whole tick.
