# Runbook: Stay inside Cloudflare's free plan

- **Owner:** owner
- **Service / Scope:** the free-plan meter (`apps/worker/src/usage/freePlan.ts`), the extraction run's back-off (`apps/worker/src/extract/run.ts`), the plan check in Conformance
- **Automation Level:** Automated once the analytics token is set
- **Last Drilled:** never
- **Drill Status:** UNVERIFIED (the GraphQL query was read live on 2026-12-11 through the Cloudflare connector; the Worker has not run it yet)

## Purpose

Career-OS is built to cost nothing. On the free plan, a day past an allowance is refused, not billed, so the risk is not a bill but a dead day: on 2026-12-10 one model test from a laptop used 14,998 Neurons, more than the whole day's 10,000, and every extraction call after it was refused (code 4006), including after 00:00 UTC. This runbook covers how the app sees the whole account's usage, what it does near a limit, and how to check the account is still on the free plan.

## What it does

| Allowance (per UTC day) | Free plan | Counted by | At 80% |
|---|---|---|---|
| Worker requests | 100,000 | account analytics | scans, extraction and scoring wait until 00:00 UTC |
| D1 rows read | 5,000,000 | account analytics | same |
| D1 rows written | 100,000 | account analytics | same |
| Workers AI Neurons | 10,000 | account analytics, and the Worker's own calls | the model step stops at its own cap (8,000, `DAILY_NEURON_CAP`) |

- Without the analytics token, only the Worker's own AI Neurons are counted; the other three show "Not counted yet" on You → Usage.
- Pages and the API keep working while the background work waits.
- A refused model call keeps only its numeric code (`ai_audit.error_code`), never the message. After a 4006 the run asks again at most once an hour; after two other refusals in a row it waits 30 minutes. Before this, each 15-minute tick asked twice and was refused twice, all day.
- Refused calls count no tokens: they were not billed. (Their estimated tokens used to fill the daily token ceiling.)
- What the model work would cost at list price, and per posting read, is under You → Usage → "Model cost". Every service, its allowance and what would start a charge is in `docs/costs.md`.

## When

- Once, to set up the meter (Steps 1 to 3).
- When You → Usage says new scans are paused, or the extraction summary says the free AI allowance is used up.
- When Conformance prints `WARN Plan not checked` or `FAIL Account is on the Workers free plan`.

## Preconditions

- Owner access to the Cloudflare dashboard and to the repository's secrets.

## Steps

1. Create the token as an **account** token, not under My Profile: Cloudflare dashboard → Manage account → Account API tokens → Create Token → Start from scratch. The daily key check lists the account's tokens (`/accounts/{id}/tokens`), so it never sees a token made under My Profile. Name `career-os-app-read` (the check finds it by that name). Permissions, all Read: Account Analytics, Account API Tokens, Access: Service Tokens, and Audit Logs (the last three are for the daily key check, [secrets.md](secrets.md)). Account resources: this account only. Set an expiry (a year at most). Nothing else.
2. Store it as the Worker secret `CF_ANALYTICS_TOKEN` in Cloudflare ([secrets.md](secrets.md), "The app's own keys"); GitHub never holds it (ADR-046). Deploy sets the account id beside it on every release; leave the token unset to keep the meter off.
3. Nothing to ship: setting the secret makes a new Worker version with it, and every later release keeps it.
4. Optional, for the plan check: add Account → Billing → Read to the Conformance token (environment `infra-plan`). Without it, Conformance warns instead of checking.

## Verify

- You → Usage shows numbers for all four free-plan rows after the next 15-minute tick, with the account's figures.
- `SELECT metric, value FROM usage_daily WHERE day = date('now') AND metric LIKE 'account.%'` returns four rows.
- Conformance prints `PASS Account is on the Workers free plan` (with Step 4) or the WARN line (without).

## When a day is used up

- Nothing to do for a day past 80% of requests or rows: the work resumes at 00:00 UTC. Find what used it: Cloudflare dashboard → Analytics, or `GET /api/usage`.
- For AI Neurons: check the account's AI analytics for calls outside the Worker (a laptop session, a model test). The run retries hourly and recovers by itself.
- Model tests run in the Worker on `POST /api/golden/run` ([golden-set.md](golden-set.md)), which counts toward the Cron's 8,000 and stops at 2,500 Neurons of its own a day (`golden_neurons`).

## Rollback

- Delete the Worker secret `CF_ANALYTICS_TOKEN` in Cloudflare ([secrets.md](secrets.md)): the meter goes back to the Worker's own count and nothing pauses on account totals.
- Revoke the token in the Cloudflare dashboard if it may have leaked; it can only read analytics.
