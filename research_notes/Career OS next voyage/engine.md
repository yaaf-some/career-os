# Career engine and Cloudflare

## E1. What reaches logs and how much does an authenticated launch cost?

### Takeaway
Audit the AI boundary before new model runs. Budget the first playable frame across both projects.

### Cited Findings
- The [AI adapter](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/worker/src/extract/ai.ts) skips cache. [AI Gateway](https://developers.cloudflare.com/ai-gateway/observability/logging/) controls payload retention independently, including a metadata-only option for HTTP requests.
- [Web configuration](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/web/cloudflare.config.ts) uses [Worker-first delivery](https://developers.cloudflare.com/workers/static-assets/binding/). [Free limits](https://developers.cloudflare.com/workers/platform/limits/) include 100,000 Worker requests daily, 10 ms CPU per HTTP or Cron invocation and 50 subrequests per invocation.

### Inferences
- Run synthetic marker tests on success and failure. Assert that only allowlisted counters, model IDs, timing and error codes escape the application. Verify metadata-only support for the installed binding or document an owner-controlled gateway option. Keep cache bypass. No new logging service.
- Separately measure cold and warm authenticated starts, listing requests, compressed bytes, CPU and time to usable controls on the same device. Defer exports, distant scenery and audio until needed. Verify missing auth configuration yields 503, missing assertion yields 401 with valid configuration, and missing client header on authenticated API writes yields 403. Include models, textures and lazy chunks. Preserve Worker-first delivery.

### Gaps
- Live retention, binding support for the HTTP option and device timings are unverified. Require owner consent before live changes.

## E2. Can model callers oversubscribe the same daily allowance?

### Takeaway
Reserve capacity atomically before each attempt across extraction and evaluations.

### Cited Findings
- [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) includes 10,000 Neurons daily. [Extraction](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/worker/src/extract/run.ts) compares local and account totals, using an 8,000 ceiling and 200 reserve. [Golden runs](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/worker/src/extract/golden.ts) snapshot local totals, including a 2,500 subset cap. Unreported usage adds zero to their arithmetic. [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/) commits statements together.

### Inferences
- Implement one conditional reservation with attempt ID and UTC day, checking kill switch, higher observed spend plus outstanding holds, and applicable subset cap. Require a successful row change before dispatch. Reconcile once, retain conservative holds on ambiguous timeouts or missing usage, keep unknown separate from measured consumption and stop on refusal. Test two 200 requests at 7,800 with exactly one admitted, account-only high usage, subset boundary, retries, crash recovery and midnight. Update budget runbook.

### Gaps
- A reserve is an estimate. Validate against observed tails. Account telemetry can lag unrelated usage, so this limits local commitments without guaranteeing an account cap.

## E3. Which reader improves actual job decisions?

### Takeaway
After E1 and E2, benchmark total verified outcomes before changing models.

### Cited Findings
- The [runbook](https://github.com/yaaf-some/career-os/blob/4d76c2d/docs/runbooks/golden-set.md) covers 20 cases and excludes ranking. The [adapter pilot](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/worker/src/extract/ai.ts) estimates 111 Neurons per posting for [120B](https://developers.cloudflare.com/workers-ai/models/gpt-oss-120b/) and 41 for [20B](https://developers.cloudflare.com/workers-ai/models/gpt-oss-20b/), with fewer kept requirements on 20B. [JSON mode](https://developers.cloudflare.com/workers-ai/features/json-mode/) can fail. [CV assembly](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/worker/src/tailor/cv.ts) selects verbatim facts.

### Inferences
- At pilot rates a 20-case pair costs approximately 3,040 Neurons, exceeding one evaluation day. Schedule owner-approved recordings across days. Compare identical prompt versions and a replayed 20B-first route escalating malformed, unsupported or incomplete answers. Include both calls in cost and latency. At pilot rates escalation above about 63% erases the saving.
- Extend offline fixtures through duplicate intake, ambiguous location, conflicting qualifications, ranking near visibility cutoff and CV/letter export with revoked facts. Measure quote precision, must-have recall, false hides, top-five relevance, p95 latency and Neurons per verified result. Require existing floors, zero unsupported accepted claims, no recall or ranking regression and lower cost for promotion. Keep scoring and generation deterministic. Require human review before sending.

### Gaps
- No recording directory found in the inspected checkout. Pilot figures do not establish current quality or owner preference. Hold out fresh synthetic cases before tuning routing.

## E4. Is discovery limited by scheduling or database work?

### Takeaway
Profile the current D1 scheduler before introducing another queue.

### Cited Findings
- [Discovery](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/worker/src/discovery/queue.ts) already gates sources and leases work. [Extraction order](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/worker/src/extract/order.ts) computes technical title priority in SQL. [D1 Free](https://developers.cloudflare.com/d1/platform/pricing/) allows 5 million rows read and 100,000 written daily. [Queues](https://developers.cloudflare.com/queues/platform/pricing/) includes 10,000 operations daily on Free, typically three per small message before retries.

### Inferences
- Replay 1k, 10k and 50k synthetic jobs. Compare [query plans](https://developers.cloudflare.com/d1/best-practices/use-indexes/) and [row counters](https://developers.cloudflare.com/d1/worker-api/return-object/) for enqueue, claim, title sweep and extraction against an indexed precomputed priority keyed to vocabulary version. Include index writes, migration cost, duplicate imports, lease expiry and oldest eligible age. Require identical ordering, policy enforcement and fewer reads within existing headroom before adopting. Use bounded forward-compatible backfill. Only investigate Queues if delivery delays persist independently of SQL.

### Gaps
- No production bottleneck established. Local latency cannot certify edge CPU time.
