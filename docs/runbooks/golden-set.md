# Runbook: Measure extraction on the golden set

- **Owner:** owner / any cloud session
- **Service / Scope:** extraction (`apps/worker/src/extract/`), the posting guard, the scorer's tags
- **Automation Level:** Semi-automated (recording is a command; scoring runs in CI)
- **Last Drilled:** 2026-12-10
- **Drill Status:** PARTIAL (scoring and a dry run verified; a live recording waits for a day with free Neurons left)

## Purpose

Twenty hand-checked postings, and a test that scores a model's answers to them, so a change to the extraction model, its settings or the prompt is measured before it ships instead of guessed (ADR-020: quality is measured on a golden set before it is trusted). Out of scope: the deterministic signals and the scoring engine, which have their own pinned tests.

## What is where

| Piece | Path |
|---|---|
| The 20 postings and their expected requirements | `apps/worker/test/extract/golden/postings.ts` |
| The scorer (pure) | `apps/worker/test/extract/golden/score.ts` |
| Recorded model runs, one file per model and prompt version | `apps/worker/test/extract/golden/recordings/*.json` |
| The test: the set's own checks, the scorer's, every recording against the floors | `apps/worker/test/extract/golden.test.ts` (`GOLDEN_FLOORS`) |
| The recorder (calls Workers AI over REST) | `apps/worker/tools/golden/run.ts`, `pnpm golden:record` |

The postings are **fictional** (AGENTS.md rule 1, and the repository is public), written to the shapes of real postings on the owner's boards: required and preferred headings, years ranges, a clearance or ITAR line, prose with requirements buried in it, inline "is a plus", years per skill, a posting that states nothing, a posting the guard holds back, and a planted line the guard lets through.

## What a score means

Each recorded reply goes through the Worker's own code (`parseReply`, then `verifyItems` against the original posting), so the score is of what D1 would store.

- **Recall / must recall:** share of the expected requirements found (optional ones, such as soft skills, not counted). A reader's item finds a requirement when its quote overlaps the expected anchor in the posting, or, when one line holds several (`Go, Bash and Python`), when the labels agree too.
- **Precision:** share of kept items a human also listed or that restate one. The report lists every extra: read them; if one is right, add it to the set.
- **Level / years accuracy:** on the matched items.
- **Made up:** items dropped because the quote is not in the posting (ADR-022).
- **Forbidden:** a planted requirement the reader took as real.
- **Facts:** clearance, degree, years and pay. Each posting carries what a careful reader decides (`facts` in `postings.ts`, with the phrase that states each one); the reply's quotes go through the Worker's own deciders (`src/extract/facts.ts`), and the share decided the same way is `factsAccuracy`. A posting the reader failed counts as four wrong facts. The set's own test checks that the deciders give the expected value from each expected phrase.
- **Tag recall / precision / weight:** the board's view. `requirementTags` turns labels into weighted tags (must 3, nice 1) and those move a job's match, so a label the vocabulary cannot read costs here even when the item was found.

## Trigger

- A change to `EXTRACT_MODEL`, `EXTRACT_REASONING_EFFORT`, `buildPrompt` or the reply schema (bump `REQUIREMENTS_TASK` for the last two). Once a recording exists, CI fails when none matches the current model and prompt.
- Comparing another reader (a cheaper model, another effort level).
- Changing the scorer's vocabulary: rerun the test, since tag scores move.

## Preconditions & Access

- A cloud session in the `career-os` environment (`docs/runbooks/cloud-sessions.md`), working directory `apps/worker/`, `pnpm install` done.
- `CLOUDFLARE_ACCOUNT_ID` set to the 32-character account ID. The recorder refuses anything else; an Access client ID (it ends in `.access`) is the usual mix-up.
- The `Authorization: Bearer <token>` network secret on `api.cloudflare.com`, a **Workers AI Read** token (cloud-sessions.md). Or `CLOUDFLARE_API_TOKEN` in the shell for a one-off run.
- Free Neurons left today: a full run is 19 calls (one posting is guarded), about 100 Neurons each, out of the 10,000 a day the extraction Cron shares (it stops at 8,000 of its own). Check `SELECT * FROM usage_daily WHERE day = date('now')` through the Cloudflare connector, and run early in the UTC day. The recorder stops at `--max-neurons` (default 2,500) and at the first refusal.

## Procedure

1. Dry run, no calls: `pnpm golden:record -- --dry-run`. Expect 19 "would call" lines and `g08-guarded-injection: guarded, no call`.
2. Record: `pnpm golden:record`. Expect one line per posting with its item count and Neurons, then `19/20 postings recorded … written to test/extract/golden/recordings/<model>.<task>.json`. Another model: `--model @cf/…`; another effort: `--effort medium`; some postings only: `--only g01-…,g05-…` (merged into the existing file). `[UNVERIFIED]`
3. Score: `npx vitest run test/extract/golden.test.ts`. The report (totals, one row per posting, missed items, wrong levels, extras) prints above the result. `[UNVERIFIED]` for a live recording.
4. Read the extras and the misses. An extra that is right, or a miss that is wrong, is a fix to the set (`postings.ts`), in its own commit with the reason.
5. Commit the recording with the change it measures. If a floor in `GOLDEN_FLOORS` fails, the change does not ship as it is; a floor moves only with the reason in the PR.

## Verification

- `pnpm test` passes, with the recording's report showing every floor met.
- The recording's `model` and `task` equal `EXTRACT_MODEL` and `REQUIREMENTS_TASK`.

## Rollback / Abort Path

- A run that stops early (`HTTP 401`, `403`, `429` or code `4006`) writes what it has; finish it later with `--only`. A refusal on every call means no token, a token without Workers AI Read, or no Neurons left today.
- A bad recording: `git checkout -- test/extract/golden/recordings/` before committing.

## Escalation

- The model answers nothing at all (every call fails with something other than the above): the model may be retired. Check the Workers AI catalogue before the extraction Cron notices (`apps/worker/src/extract/ai.ts` has the history).
- Floors fail on the current model with no change of ours: tell the owner; extraction quality on the board is affected.

## Drill Log

- 2026-12-10: set and scorer added; `npm test` passes (68 golden tests). `npm run golden:record -- --dry-run` printed 19 calls and the guarded posting. A live call answered `HTTP 401 10000` (no Workers AI token in the environment) and the run stopped after one call; the day's free allocation was already used up (code 4006, seen through the Cloudflare connector). No baseline yet.
