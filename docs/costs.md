# Costs

Everything Career-OS runs on, what it costs today, and what would start a charge. The target is $0 a month: the whole system fits the free plans, and the code is built to stop before an allowance is used up rather than to spill into a paid tier (`docs/runbooks/free-plan.md`).

Prices were read from Cloudflare's own pricing pages on 2026-12-11. They change: re-read the source before relying on a figure, and update the date here when you do.

## The registry

| Service | Used for | Plan now | Free allowance | Paid price, if the plan changed | What would start a charge | Guard |
| --- | --- | --- | --- | --- | --- | --- |
| Workers | The API and the scheduled jobs | Workers Free | 100,000 requests a day | Workers Paid: $5 a month minimum, 1 million requests a month included, then $0.15 per million | Moving the account to Workers Paid | The meter pauses background work at 80% (`src/usage/freePlan.ts`); Conformance fails on a paid plan |
| Workers AI | Reading requirements from postings | Workers Free | 10,000 Neurons a day | $0.011 per 1,000 Neurons past the 10,000, on Workers Paid only | Only Workers Paid can be billed; on Free a call past the allowance is refused (error 4006) | Daily Neuron cap, refusal back-off, the meter, the AI Gateway rate limit (30 calls a minute) |
| AI Gateway | Logs and a rate limit in front of every Workers AI call (`infra/ai_gateway.tf`) | Free | The gateway, its logs and rate limiting; logs share Workers Logs' 0.5 GB a day, kept 7 days | Nothing on Free: past 0.5 GB a day logging stops until 00:00 UTC | Guardrails (they spend Neurons) or unified billing; both are off in OpenTofu | `workers_ai_billing_mode = "postpaid"`, Guardrails unset |
| D1 | The database | Workers Free | 5 million rows read and 100,000 rows written a day, 5 GB stored | 25 billion rows read and 50 million written a month included, then $0.001 per million read and $1.00 per million written; storage past 5 GB at $0.75 per GB-month | Workers Paid | The meter pauses background work at 80% of rows read or written |
| R2 | OpenTofu state (`career-os-tfstate`) | Free tier | 10 GB-month stored, 1 million Class A and 10 million Class B operations a month | $0.015 per GB-month, $4.50 per million Class A, $0.36 per million Class B | Not plausible at this size: the state is a few files | None needed |
| Access (Zero Trust) | The login in front of the app | Free | One user | Per seat on a paid Zero Trust plan | Adding users past the free plan's seats | The Access policy allows exactly one identity (Conformance) |
| Registrar | The domain | Cloudflare Registrar | n/a | The yearly renewal at cost | The renewal, once a year | Renewal date is in the Cloudflare dashboard |
| GitHub Actions | CI, deploys, the scheduled checks | Public repository | Standard runners are free for public repositories | n/a | Making the repository private, or larger runners | None |

Sources: Cloudflare's Workers pricing page (Workers, D1, R2 sections), the Workers AI pricing page, the R2 pricing page, and AI Gateway's limits page (logs of gateways first made after 2026-09-24 follow Workers Logs limits).

## What the model work would cost

`GET /api/usage` returns `costs.extraction`: the Neurons Workers AI reported for the last 7 UTC days of extraction, priced at the list price (11 micro-dollars a Neuron), and divided by the postings it finished in the same window. The You sheet shows it as "Model cost". It is a shadow price: on the free plan nothing is charged. It exists so a change that makes each posting more expensive shows up as a number before it hits the allowance.

- An outcome is a posting whose requirements Workers AI extracted (`extraction_runs.status = 'complete'`). Operator extractions (`model` starting `operator:`) are left out, because they spend no Workers AI.
- Each call's Neurons are kept on its own `ai_audit` row (`neurons`, migration 0019). A refused call has none, and a call whose reply reported none is counted in `unreported`, never as 0.
- `ai_audit.cost_micro_usd` stays the money actually spent, which is 0.

On 2026-12-10 the account spent 18,755 Neurons in a day, most of it from one test run outside the Worker. At list price that is about $0.21, of which about $0.10 (8,755 Neurons) would have been billable past the free 10,000 on Workers Paid. On Workers Free it was simply refused once the allowance ran out.

## When this file changes

Add a row when a new service is used, even a free one. Change the "Plan now" column the day a plan changes, together with the Conformance check (`infra/scripts/conformance-check.sh`), which fails on a paid Workers plan.
