# EVO-11: relevance gates and a deterministic fit score

**Status:** Proposed. Waiting for the owner's approval, including the [decisions](#owner-decisions).
**Linear:** JOB-18 (roadmap id `EVO-11`, Track D).
**Builds on:** [ADR-007](../../../docs/adr/ADR-007-local-only-ai.md) (local AI, quotes, no tools), [trust.md](../../../docs/trust.md), EVO-10 (`jd-extract`, the bench), EVO-18 (`discovery/filter.rs`, `years.rs`).
**Needs first:** PR #69 (EVO-10c: bench, golden loader, per-task model routing), still a draft.

## Problem

- The live bench showed `job-score` varying by up to 30 points on the same input. The model picks the numbers, so the ranking is partly noise.
- `jd-extract` already returns quoted facts, but nothing stores or uses them.
- The quote check proves only that a quote is in the posting. It doesn't prove that the quote supports the value.
- `hard_dealbreakers` is free text. Only a model can apply it, so a rule can't be tested or counted.
- This is step 2 of the hybrid plan: extraction and scoring stay local for good, so they must be consistent.

## Goals

1. The model only extracts facts, each with a word-for-word quote. Rust decides gates and score.
2. Same facts and same settings give the same result, always. The same posting gives the same facts, because they are stored once and reused.
3. Every drop and cap has one named rule. Every score has a breakdown with reasons.
4. Rules and targets are settings in the targets file. No personal value is in the repo.
5. Changing a weight or a gate rescores every job in seconds, with no model call.
6. Stored inputs let triage outcomes become labels later (EVO-19, EVO-23).

## Non-Goals

- A frontier model for scoring. The learning loop and fine-tuning (EVO-23). Filter and weight proposals (EVO-19).
- Company research (EVO-21). The Triage Inbox (EVO-13) and the redesign (EVO-22).
- Changing `job-eval`, `tailor` or `doc-digest`.
- Changing the live scanner's filter (EVO-8).

## Design

```text
job row ─► facts (model, jd-extract/v2) ─► quote check + support check ─► job_facts
                                                                            │
targets + skills ─► fit config (hashed) ───────────────────────────────────┤
                                                                            ▼
                         gates (Rust): drop | stretch | pass ─► rubric (Rust) ─► job_fit
                                                                            ▼
                                        current fit on `jobs` ─► daily picks ─► UI
```

The new module is `crates/api/src/fit/`. Its core is one pure function, `assess(job_inputs, facts, config) -> Assessment`: no clock, database, network or model.

**Code first, model second.** Where Rust can read a fact reliably, Rust reads it from the whole posting. The model fills the gaps.

### 1. `ExtractedJobFacts` (schema version 2)

Version 1 was never stored. Version 2 extends it.

| Field | Shape | Used by | How Rust checks that the quote supports the value |
|---|---|---|---|
| `role_title` | quoted text | display | the value is in the quote |
| `seniority` | `intern`, `entry`, `mid`, `senior`, `staff_plus`, `lead`, `manager`, `unknown`; quoted | display and labels only | a level word for that value |
| `min_years_exp` | quoted number | level gate, as a fallback | the number is in the quote, in digits or words (reuses `ai/claims.rs`) |
| `locations` | list of quoted text | location gate | the value is in the quote |
| `work_mode` | `remote`, `hybrid`, `onsite`, `unknown`; quoted | location gate | a cue word for that mode |
| `authorization` | list of `{kind, quote}`: `no_sponsorship`, `citizenship_required`, `work_authorization_required`, `clearance_active`, `clearance_obtainable` | authorization gate | a cue word for the kind (`sponsor`, `citizen`, `clearance`, …) |
| `must_have_skills`, `nice_to_have_skills` | lists of quoted names | stack, growth | the name or a configured alias is in the quote |
| `signals` | list of `{kind, quote}`, a fixed enum: `builds_automation`, `runs_production`, `on_call`, `sets_technical_direction`, `leads_people`, `end_user_support`, `hardware_design`, `physical_work`, `mentorship`, `learning_budget`, `early_career_welcome`, `take_home` | scope, growth, dealbreakers | the quote check. A dealbreaker rule can also require its own cue words |
| `pay` | `{min, max, currency, period}`, one quote; period is `year`, `month`, `hour` or `unknown` | comp | each figure is in the quote (`150k` means 150,000) |
| `red_flags`, `summary_bullets` | as today | display only | red flags as today |

A fact that fails either check is dropped and counted. Quotes are never repaired. A support check reads words, not meaning: it can't catch a negation ("no clearance needed").

**Prompt and call settings**

- New prompt `jd-extract/v2` with its own `schema.v2.json`, so the schema is versioned with the prompt.
- `temperature: 0` and a fixed `seed`. Today's request has no seed (`ai/local.rs`). Whether the installed runner honours it is unverified; the bench measures it.
- The extraction prompt gets **no profile**, only the posting and its header. So facts don't depend on the targets, and a targets change never needs the model.
- The posting cap for this task rises from 6,000 to 12,000 characters. In the golden set, 13 of 30 postings are over 6,000 after boilerplate stripping and 1 is over 12,000 (measured with a script copy of the stripping rules). The room for the reply grows from 1,024 to 2,048 tokens. Both must fit the 8k context; the bench confirms this and the latency. The row records `truncated`.
- Code detectors (years, skill vocabulary) read the whole stripped posting, so the cap doesn't limit them.

### 2. Storage and re-extraction

One additive migration (the next free number when it merges). **`jobs` is not rebuilt:** it is the parent of most tables, and earlier rebuilds (0006, 0011) only touched leaf tables.

| Table or column | Holds |
|---|---|
| `job_facts` (new, append-only) | job, `input_hash`, schema version, prompt version, model, seed, status (`ok`, `failed`), error code, facts JSON, quote report, the exact posting text sent, `truncated`, time |
| `fit_configs` (new) | `config_hash` (primary key), the canonical JSON of every setting the engine reads, time |
| `job_fit` (new, append-only) | job, facts id (null without a description), `config_hash`, engine version, `inputs_json` (title, header location, workplace type, source type, text hash), verdict (`pass`, `stretch`, `drop`, `unscored`), primary rule, all matched rules, flags, parts, score, time |
| `daily_picks` (new) | day, job (unique, so a job is picked once), rank, fit id, score, time |
| `jobs.fit_id`, `fit_score`, `fit_verdict`, `fit_json` | the current result, for lists |
| `job_events.fit_id` | the result that was current when the owner gave a verdict |

All of these are in the user's own database (ADR-005) and are deleted with the job.

- **`input_hash`** covers company, title, location, workplace type and the stored description. It hashes the raw fields, so a change to the stripping rules doesn't re-extract everything.
- **Current facts** are the newest `ok` row with the job's `input_hash` and a schema version the engine accepts.

| Event | Model call? |
|---|---|
| New job, or its title, location or description changed | Yes |
| The engine now requires a newer schema version | Yes, through the backfill queue |
| The owner presses **Read posting again**, or calls `POST /api/fit/reextract` | Yes |
| A new model or prompt version, with the same schema | **No.** Stored facts stay until the owner asks, so scores don't move by themselves |
| Targets, skills or engine version changed | No. Rescore from stored facts |

`jd-extract` leaves the response cache: `job_facts` replaces it, and "read again" must reach the model.

A job whose extraction fails 3 times stops retrying. It shows as `unscored` (`extraction_failed`) and is counted.

### 3. Targets-file settings

New top-level keys. All values below are invented examples.

```yaml
role_families:                  # one taxonomy for discovery and scoring
  - { id: devops,   tier: core,     titles: [devops, dev ops] }
  - { id: sre,      tier: core,     titles: [sre, site reliability, production engineer] }
  - { id: cloud,    tier: core,     titles: [cloud] }
  - { id: platform, tier: core,     titles: [platform] }
  - { id: infra,    tier: core,     titles: [infrastructure] }
  - { id: delivery, tier: adjacent, titles: [release engineer, build engineer, ci/cd] }
  - { id: it_ops,   tier: adjacent, titles: [systems administrator, systems engineer] }

fit:
  stretch_cap: 50
  weights: { stack: 35, scope: 25, growth: 20, comp: 20 }   # must total 100
  location:
    remote_anywhere: true
    unknown_mode: flag          # or drop_outside
  authorization:
    drop_active_clearance: true
  dealbreakers:
    - id: hardware_physical
      label: Hardware or physical role
      title_any: [hardware engineer, field technician, cable installer]
      title_unless: [software]
      signals: [hardware_design, physical_work]
      signal_cues: [pcb, schematic, solder, cabling, lift]
      core_titles: flag         # a signal match on a core-family title only flags
  skill_aliases: { kubernetes: [k8s] }
  growth_phrases: []
  comp: { unstated_credit: 0.6 }   # optional target: a yearly figure; unset here
  shortlist: { daily_cap: 10, min_score: 60, build_at: "06:00" }
```

**Reused, so nothing is stored twice**

| Need | Existing setting |
|---|---|
| Levels and years | `discovery.filter.excluded_levels`, `max_level`, `years_tolerance` (read even when discovery is off), `candidate.years_of_experience` |
| Onsite and hybrid area | `location_policy.metro_hybrid_or_onsite` |
| Sponsorship | `candidate.needs_sponsorship` |
| Skill levels | the skills rules: `strong_production`, `working_hands_on`, `active_learning_wip`, `not_my_lane` |
| Pay floor and currency | `compensation.minimum`, `compensation.currency` |
| Day boundary | `candidate.timezone` (an IANA name; UTC if unset or unknown) |

**Changed meaning**

- `location_policy.remote_us` and `discovery.include_remote` don't affect gates. `include_remote` still controls discovery.
- `location_policy.metro_hybrid_or_onsite` now decides drops: a job whose stated onsite or hybrid places are all outside it is dropped. Matching is by whole words, so a metro name doesn't cover its towns. **List every town that counts before the switch.** The preview shows the places that would be dropped.
- `scoring_weights` (the old four parts) stops being used after the switch. It stays readable.
- `hard_dealbreakers` (free text) is **not enforced** after the switch. It stays as context for `job-eval`. Settings must say so, next to the list.
- `scanner_filters` exclusions do **not** apply to gates: a scanner word such as "senior" would turn a cap into a drop.

The new blocks never go into a prompt, a digest or the scanner. Saving rules in the app must keep them (ADR-004). A validation error names the setting, never its value.

**Role families, shared with EVO-18.** The rules in `discovery/filter.rs` (word folding, whole-word phrases, level numbers, place matching) move into a shared classifier. Discovery and fit both call it and each maps a match to its own result. Discovery matches the union of the taxonomy titles and `discovery.filter.role_families`, so it never drops a title it keeps today; with both empty it uses the target roles, as now. With no taxonomy, fit treats primary roles as `core` and secondary roles as `adjacent`. Role family is **not** a fit gate: a job outside every family only earns no family points.

### 4. Hard gates

Gates run before scoring. **Unknown never drops.** A dropped job gets no score. The **primary rule** is the first match in the table's order, and counts use it alone. All matches are stored.

| Order | Rule | Verdict | Fires when |
|---|---|---|---|
| 1 | `auth_no_sponsorship` | drop | the candidate needs sponsorship and a `no_sponsorship` fact exists |
| 2 | `auth_active_clearance` | drop | a `clearance_active` fact exists and the setting is on |
| 3 | `location_remote_off` | drop | the job is remote and `remote_anywhere` is false |
| 4 | `location_outside_area` | drop | hybrid or onsite, at least one place is stated, and none is in the area |
| 5 | `dealbreaker:<id>` | drop | a rule from the file matches, in file order |
| 6 | `level_title` | stretch | the title has an excluded level word, or its lowest level number is above `max_level` (EVO-18's logic) |
| 7 | `level_years` | stretch | the stated years are above candidate years + `years_tolerance` |

`stretch` caps the final score at `stretch_cap` (50). It never drops.

- **Years:** `discovery::years::stated` on the whole description comes first. The model's quoted `min_years_exp` counts only when code finds nothing, and only if its quote passes the same preferred-line rule. With no candidate years, the rule is off and flagged.
- **Seniority:** the model's value never gates. Title and years are stable; a model label is not.
- **Work mode:** the quoted fact from the body wins, then the source's `workplace_type`, then "remote" in the header location, else unknown.
- **Places:** quoted locations plus the header location. Any one in the area passes. Matching is EVO-18's whole-word match, so the area list must name the towns that count.
- **Unknown mode or no place:** pass, with a `location_unconfirmed` flag.
- **Authorization:** `citizenship_required`, `work_authorization_required` and `clearance_obtainable` only flag.
- **Dealbreakers:** the title part matches `title_any` and not `title_unless`. The signal part needs a verified fact of a listed kind, whose quote holds one of `signal_cues` (if any are set). With `core_titles: flag`, a signal match on a core-family title flags instead of dropping.
- **No dealbreaker rule is built into code.** With no rules, nothing is dropped as a dealbreaker.

**The signed-off golden-set rules, as settings** (each gets a test on invented postings):

| Rule (2026-11-30) | How it is encoded |
|---|---|
| Software roles at defense or space employers are fine | No matcher reads the company name or employer type. Rules match role titles and role signals only |
| Hardware and physical roles are dealbreakers | The `hardware_physical` rule |
| Take-homes are never a dealbreaker | `take_home` is extracted, and no rule lists it |
| Corporate IT roles with scripting are not dealbreakers | No rule lists `end_user_support`; those titles sit in an adjacent family |
| Level II and below fit; senior, III+ or too many years is a stretch | `level_title` and `level_years`, capped at 50 |
| Remote anywhere is fine; onsite or hybrid only in the set area | `remote_anywhere` and `location_outside_area` |

**What the app does with a verdict**

- A `drop` moves the job to `skipped`, with its rule. `stretch` and `pass` go to `pending_triage`.
- **The owner's verdict always wins.** The app changes a status only for a job with no triage event and no application. A skip made before events existed stays the owner's (today's `AI_SKIPPED_SQL` test, applied once at the switch). So a restored drop stays restored. It then gets a score, with the rule shown as overridden.
- Jobs added by hand are never auto-skipped. They show the rule as a warning.
- **No description:** gates run on title and header only. A drop still applies. Otherwise the job is `unscored` (`no_description`), with no invented score.

### 5. Rubric (early career)

Each part is a fraction from 0 to 1 times its weight. The arithmetic is integer (hundredths), each part is rounded once, and the score is the sum of the parts, then capped. Lists are deduplicated and sorted first, so fact order can't matter. The shares below are code defaults, and the targets file can override them. They hold nothing personal.

**Stack (35).** Items are the union of the model's verified skills and **a code scan** of the whole stripped posting for names in the skills rules and aliases. The scan makes matches on known skills stable between runs.

- Weight per item: 1 if the model marked it must-have, else 0.5.
- Credit: strong 1, hands-on 0.75, learning 0.35, not my lane or unknown 0.
- Fraction = (Σ weight × credit + 2 × 0.5) / (Σ weight + 2). The two neutral items stop a one-skill posting from scoring 100%. With no items the part is half, and flagged.
- Known bias: the scan can only add listed skills. Unknown ones come from the model alone.

**Scope (25).** Is the work the right size and kind?

| Input | Share |
|---|---|
| Title family: `core` / `adjacent` / none | +0.52 / +0.32 / 0 |
| `builds_automation` | +0.24 |
| `runs_production` or `on_call` | +0.24 |
| `sets_technical_direction` | −0.24 |
| `leads_people` | −0.24 |
| `end_user_support` without `builds_automation` | −0.24 |

**Growth (20).** Base 0.40; `mentorship` +0.25; `early_career_welcome` +0.20; `learning_budget` +0.15; +0.10 for each posting skill on the learning list (at most 0.20); +0.10 for each matched `growth_phrases` entry (at most 0.20).

**Comp (20).** Pay is turned into a yearly figure (hour × 2,080, month × 12). The value is the middle of a range, or the single figure.

| Case | Share |
|---|---|
| No pay stated, unknown period, another currency, or no floor set | `unstated_credit` (default 0.6), flagged |
| The top of the range is below the floor | 0 |
| The value is below the floor, the top is not | 0.40 |
| From the floor to `target` | 0.60, rising in a straight line to 1 |
| At or above `target` | 1 |

With no `target`, any value at or above the floor gets 1. About half of the golden postings state no pay (14 of 30), so this default matters. The bench shows its effect.

Parts and sums are clamped to 0..1 and 0..100. Each part returns its reasons ("matched 3 of 5, 2 must-haves missing"), built by code. The engine has a version constant. Any change to a rule or formula bumps it.

### 6. API, daily picks and source quality

**API**

- Job lists and details add `score` (the ranking score for the active mode) and `fit`: verdict, rule and label, cap, flags, and `parts: [{id, label, points, max, reasons}]`. Clients draw whatever parts the API sends. Today `FitHorizon` hardcodes the old four.
- `GET /api/jobs/{id}/fit`: the current result, its facts with quotes, and the history. A job scored before the switch also shows its old score, marked as old.
- `POST /api/fit/rescore` (no model), `POST /api/fit/reextract`, `GET /api/fit/preview` (counts of what the switch would move, by rule, plus each distinct place that `location_outside_area` would drop, as plain text).
- `tier1_score`, `tier1_json` and `rubric_score` are never written after the switch. They are not deleted.

**Daily picks (the daily shortlist cap).** `shortlisted` already means "the owner saved it", so the UI calls this **Top picks**.

- Eligible: verdict `pass`, score at least `min_score`, `pending_triage`, not archived, never picked. A stretch is never picked.
- Built once a day, at or after `build_at` local time, at most `daily_cap` jobs. Order: score, then posting date (newest first, unknown last), then id.
- Later in the day it only fills empty places. It never removes a pick. What doesn't fit stays eligible for later days.
- `GET /api/fit/picks?day=`. EVO-13's Today's Focus can use it.

**Per-source quality.** `GET /api/fit/sources?days=30`, **computed by query** from `jobs`, `job_facts`, `job_fit`, `job_events` and `daily_picks`, so no counter can drift. A source is `jobs.discovered_via` when EVO-18 adds it, else `source_id`, else `source_type`. Per source: ingested, without description, extraction failures, quote drops, drops by primary rule, stretches, passes, median score, picks, and the owner's saves, skips and applications. Jobs dropped before ingest stay in `filtered_audit` and EVO-18's run counts; EVO-19 reads both. Deleting a job removes it from these numbers.

### 7. Learning loop inputs (EVO-23)

- **Every drop and score keeps its inputs:** the `job_fit` row names the facts row (schema version, prompt version, model, seed, posting text), `config_hash` (the targets and skills settings actually used), the engine version, the primary rule and all matched rules.
- **The targets-file version** is `config_hash`: a SHA-256 over the canonical JSON of only the settings the engine reads. `fit_configs` keeps each version whole. App rule history keeps only 30 revisions, and a file has none.
- **Rows are append-only.** A new result is a new row; `jobs.fit_id` moves. A row is added only when verdict, rules, flags, parts, facts or config change.
- **Labels:** `job_events.fit_id` records which result the owner saw when they chose, so a verdict joins to facts, config and rules. EVO-13 adds the reason for a verdict. The training and evaluation split is EVO-23's.
- **Nightly drift checks** (score spread, gate drop rates, extraction failures) need no new data: they are dated queries over `job_fit` and `job_facts`, grouped like section 6.
- **Stability metrics the loop can track:**
  - `replay_mismatches`: recompute each current result from its stored inputs, config and facts with the same engine version. It must be **0**. It runs nightly, with no model.
  - `score_stability` (bench): read each golden posting 5 times with no stored facts. Report the share of cases with one identical score, the largest and 90th-percentile spread, cases whose verdict changed, and the fields that differed.

### 8. Evaluation on the golden set

The owner-signed set in `DATA_DIR/bench/golden/` (30 cases) is **read only**. Nothing from it enters git or a PR, only counts. The local model stays the extractor. The engine needs structured settings, which the set's rendered inputs don't hold, so the bench reads them from `DATA_DIR/bench/fit-config.yml` (decision 9). The signed-off policies are in the bench copies of the profile only; the live targets file doesn't have them yet.

Expected results come from the **existing** labels, so no case is relabelled:

| Measure | Compared with | Target |
|---|---|---|
| Replay | the same facts and config, 100 times, in shuffled order | identical, every time (unit test and bench) |
| Same input through the app | stored facts reused | identical, with no model call |
| Fresh reads, verdict | 5 reads per case | same verdict in at least 29 of 30 cases |
| Fresh reads, score | same runs; baseline is up to 30 points for `job-score` | spread of 5 points or less in at least 27 of 30, never above 10 |
| Drops | `job_score.dealbreaker` (4 yes, 26 no) | all 4 dropped, at most 1 wrong drop |
| Stretch cap | a stretch should fall in a band with `score_max` ≤ 50 | no stretch where the band goes above 50 |
| Score in band | `score_min` to `score_max` | report only |
| Extraction fields | `jd_extract`, against `jd-extract/v1` | no field gets worse |

- A script applied the signed-off level rule to the labels: it explains 15 of the 18 non-dealbreaker cases whose band stops at 50, and caps none of the 8 with a higher band. The other 3 are low for other reasons.
- **The numbers are small.** With 4 drop cases, report confusion counts, not percentages. The bands were drafted for a model's judgement, not this rubric.
- **Tuning on the same 30 flatters the result.** Fix settings, not single cases, and say how many rounds were run. EVO-23 grows the frozen set.
- **If a target is missed, stop and ask the owner.** Options, in order: move that field to a code detector; add cue words; take the majority of 3 reads for gate signals (3 times the model time).

### 9. Migration, rollout and backfill

`FIT_MODE` is `shadow` (default) or `on`.

- **Shadow:** facts and results are stored. Statuses, lists and `job-score` don't change. This doubles the model calls for each new job, for the shadow period only.
- **On:** the fit result ranks jobs and applies drops. `job-score` stops.
- **Backfill** (about 200 jobs): unarchived jobs without current facts, in this order: waiting for review, then saved and in the pipeline, then app-skipped, then owner-skipped (facts and a result only, as labels). It uses `Wait::Batch`, so a call you start goes first. The estimate, unmeasured, is 20 to 40 s per read, or 1 to 3 hours of model time. It runs in hourly batches of `FIT_BATCH_SIZE` (default 25), about 8 hours. Don't start it while a bench is running.
- **Before the switch,** the owner reads `GET /api/fit/preview`: jobs that would be dropped (by rule), capped, or brought back, and the places that would be dropped, to add any missing towns.
- **Switching** changes statuses only as section 4 allows. App-skipped jobs that now pass go back to `pending_triage`.
- **Rollback:** set `FIT_MODE=shadow`. Old scores are untouched, but jobs ingested while on have none until `job-score` runs for them. The cleanup PR, which removes `job-score`, ends this rollback.
- **`queued_local`:** EVO-10 left this job status for "EVO-11's single `jobs` rebuild". There is no rebuild; see decision 5.

### 10. UI (within the UI contract)

| Place | Change |
|---|---|
| Lists, triage, Today | Show `score`; `—` when unscored. A `Stretch` or rule badge, in real status colours only |
| Fit tab, Overview, triage card | Data-driven four-part breakdown with reasons; the cap; flags; the gate rule with its quote (`SourceLine` only where a quote exists); an old score marked as old |
| Fit tab | **Read posting again** |
| Triage filter | "Hide dealbreakers" becomes "Hide filtered" |
| Today | **Top picks** |
| Settings → Rules | Fit weights, pay target and picks cap in the form; taxonomy and dealbreaker rules through the existing YAML import in this change; a note that free-text dealbreakers aren't enforced. The rescore panel says it uses no model |
| Sources | Short quality numbers per source |

Posting quotes are untrusted plain text. Work follows the UI contract in `AGENTS.md`, starts with Modern Web Guidance, and ends with the manual light, dark, desktop and iPhone checklist. EVO-22 (#79, #82) is changing the same screens, so the UI PR builds on whatever has merged.

## Trust and failure modes

| Risk | Mitigation | What remains |
|---|---|---|
| A posting tells the model what to extract | No tools, schema, quote and support checks, delimiters | It can add or hide facts it really states |
| A wrong fact drops a good job | Gates prefer code; unknown never drops; the rule and quote are shown; one-tap restore sticks; shadow preview first | The owner must look at filtered jobs now and then; per-rule counts show drift |
| Keyword stuffing lifts the stack part | Credit is smoothed; must-haves weigh more | A dishonest posting can still rank higher |
| A support check misses a negation | `citizenship_required` and obtainable clearance only flag | An "active clearance not needed" line could still drop a job |
| The seed or temperature isn't honoured | Stored facts keep the app consistent anyway | Fresh reads may differ; the stability metric measures it |

## Acceptance criteria

1. Replay: the same facts and config give byte-identical results in shuffled order. `replay_mismatches` is 0 on the live data after backfill.
2. An unchanged job is never sent to the model again unless the owner asks or the required schema version rises. A targets change rescores with zero model calls.
3. Every extracted value passes both checks or is dropped and counted.
4. Each gate rule has pass and fail tests, including every row of the signed-off rules table, on invented data.
5. With no `fit` block, no dealbreaker drops anything; with no area set, location drops nothing.
6. Each dropped job has exactly one primary rule, and per-rule counts add up to the drop count.
7. No test or code path changes the status of a job that has an owner verdict or an application.
8. After the switch nothing writes `tier1_score`, `tier1_json` or `rubric_score`. Sorting, the score filter, Today, the tracker, restore, rescore and the description requeue all work from the new columns, each with a test.
9. Discovery keeps every title it keeps today (the existing `filter.rs` tests pass unchanged in meaning).
10. Daily picks respect the cap, the day boundary and the fill-only rule. Source counts match hand-counted fixtures.
11. Every `job_fit` row can be joined to its facts, config and rules; triage events carry `fit_id`.
12. The bench reports every measure in section 8. The owner sees the numbers and the preview before the switch.
13. No PII, real place or employer name, or golden-set content in git, fixtures, logs or PR text.
14. Each PR passes the `AGENTS.md` checks for the surfaces it touches.

## Docs impact

- A new ADR, "Deterministic fit: the model extracts, Rust decides", with the next free number (EVO-18 plans ADR-008). ADR-007's line about scores gets a pointer to it.
- `docs/architecture.md` (pipeline, tables, API, `FIT_MODE`), `docs/glossary.md` (facts, gate, stretch, drop, rubric, role family, top picks, config version), `docs/trust.md` (gates act on model-extracted facts; the stored posting text), `.env.example`, `README.md`, `crates/api/prompts/README.md` (versioned schemas).
- `project/evolution.md`: EVO-11 as built.
- If decision 1 stands, EVO-22's part names (`docs/design/`, #79) need the new ones.

## Owner decisions

Each has a recommended answer. "Approved as proposed" accepts them all.

| # | Question | Recommended |
|---|---|---|
| 1 | **Part names conflict.** Open PR #79 names the Fit parts Role, Level, Company and Logistics (the old four, renamed). The roadmap and this ticket say Stack, Scope, Growth and Comp. | Use **Stack, Scope, Growth, Comp**. Level and logistics are now gates, shown as badges. Company research (EVO-21) shows beside the score; adding it to the score would be a later engine version. The UI takes labels from the API. |
| 2 | What should clearance and citizenship lines do? The sign-off doesn't say. | An **active** clearance required: drop. "Able to obtain", citizenship and work-authorization lines: flag only. In a text-pattern count, no golden case signed off as fine asks for an active clearance. That is thin evidence: only 1 of them mentions clearance at all. Many defense software jobs do ask for one; if you want to see those, set `drop_active_clearance: false` and they are flagged. |
| 3 | The work mode is unknown and the stated place is outside the area. | **Flag, don't drop** (`unknown_mode: flag`). |
| 4 | Discovery drops senior titles at the door, while fit only caps them. | **Keep both.** Discovery limits nightly volume; jobs from your boards or Quick add are capped. |
| 5 | The planned `queued_local` job status. | **Drop it.** `pending_scoring` plus the `queued_local` audit outcome already say this, and it would need a risky rebuild of `jobs`. |
| 6 | Top picks defaults. | 10 a day, score 60 or more, no stretches, built at 06:00 local time. |
| 7 | Gates on jobs you added by hand. | **Warn only**, never auto-skip. |
| 8 | Jobs without a description. | **No score** until there is text. |
| 9 | The bench needs structured settings for the golden run. | I draft `DATA_DIR/bench/fit-config.yml` from the signed-off bench inputs, with the towns that the in-area onsite and hybrid cases need; **you sign it**. The golden cases aren't edited. |
| 10 | Targets in section 8, and the rule for a miss. | As written: miss means stop and ask. |
| 11 | Rollout. | **Shadow first**, then you switch after reading the bench numbers and the preview. |
