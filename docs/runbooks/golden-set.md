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
| The runner (the Worker's AI binding, owner only) | `apps/worker/src/extract/golden.ts`, `POST /api/golden/run` |
| Builds the requests, saves the answers | `apps/worker/tools/golden/run.ts`, `pnpm golden:record requests` / `save` |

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

- The model calls run in the Worker, through its own `AI` binding, on the owner's route `POST /api/golden/run` (`apps/worker/src/routes/golden.ts`). No Cloudflare token is involved, in a session or anywhere else (ADR-046). The route takes up to five postings and one of the models in `GOLDEN_MODELS` (`src/extract/golden.ts`), and refuses the operator's service token: it is called from the owner's signed-in browser.
- A checkout with `pnpm install` done, working directory `apps/worker/`, to build the requests and save the answers.
- Free Neurons left today: a full run is 19 calls (one posting is guarded), about 40 to 110 Neurons each depending on the model, out of the 10,000 a day the extraction Cron shares. Golden calls count toward the Cron's 8,000 (`ai_neurons`) and stop on their own at 2,500 a day (`golden_neurons`, `GOLDEN_DAILY_NEURONS`). Check `SELECT * FROM usage_daily WHERE day = date('now')` through the Cloudflare connector.

## Procedure

1. Build the requests: `pnpm golden:record requests` (add `--model @cf/…`, `--effort medium` or `--only g01-…,g05-…`). It writes `dist/golden/request-1.json` to `-4.json`, five postings each.
2. Probe a new model first on one posting: `--only g01-sre-defense-clearance`, then step 3 for that one request, and read its answer before spending more.
3. Send each request from the browser that is signed in to the app (a session does this in the owner's Chrome): on any page of the app, open the console and run `await (await fetch('/api/golden/run', { method: 'POST', headers: { 'content-type': 'application/json', 'X-CareerOS-Client': 'web' }, body: JSON.stringify(<the request file's JSON>) })).json()`. Save each answer as a file. A request takes up to a minute or two. `stopped: "budget"` or `"allowance_used_up"` means the rest waits for another day.
4. Save the answers into the recording: `pnpm golden:record save answer-1.json answer-2.json …`. It writes `test/extract/golden/recordings/<model>.<task>[.<effort>].json`, keeping the postings a partial run did not cover.
5. Score: `npx vitest run test/extract/golden.test.ts`. The report (totals, one row per posting, missed items, wrong levels, extras) prints above the result.
6. Read the extras and the misses. An extra that is right, or a miss that is wrong, is a fix to the set (`postings.ts`), in its own commit with the reason.
7. Commit the recording with the change it measures. If a floor in `GOLDEN_FLOORS` fails, the change does not ship as it is; a floor moves only with the reason in the PR.

## Verification

- `pnpm test` passes, with the recording's report showing every floor met.
- The recording's `model` and `task` equal `EXTRACT_MODEL` and `REQUIREMENTS_TASK`.

## Rollback / Abort Path

- A request that stops early answers with what it has and `stopped`; save it, and finish later with `--only`. `errorCodes` lists refused calls by code: `4006` is no Neurons left today.
- A bad recording: `git checkout -- test/extract/golden/recordings/` before committing.

## Escalation

- The model answers nothing at all (every call fails with something other than the above): the model may be retired. Check the Workers AI catalogue before the extraction Cron notices (`apps/worker/src/extract/ai.ts` has the history).
- Floors fail on the current model with no change of ours: tell the owner; extraction quality on the board is affected.

## Drill Log

- 2026-12-10: set and scorer added; `npm test` passes (68 golden tests). `npm run golden:record -- --dry-run` printed 19 calls and the guarded posting. A live call answered `HTTP 401 10000` (no Workers AI token in the environment) and the run stopped after one call; the day's free allocation was already used up (code 4006, seen through the Cloudflare connector). No baseline yet.
