# Verified limits, December 2026

Checked against primary pages on 2026-12-09. **UNVERIFIED** means no fetched primary page confirmed it. Re-check before a design depends on a number that is more than a few months old.

## Cloudflare (Free plan)

| Item | Answer | Source |
|---|---|---|
| CPU and I/O wait | "Waiting on network requests, KV reads, or database queries does not count toward CPU time." R2 and Queues are not named. | developers.cloudflare.com/workers/platform/limits/ |
| Cron Triggers | 5 per account, 10 ms CPU each, 15 minutes wall time. The minimum interval is inferred as one minute, not stated. | same page; /workers/configuration/cron-triggers/ |
| Queue consumers | Wall time 15 minutes. Consumers are Workers and "share the same per invocation CPU limits as any Workers"; the 30 second default is documented for the paid plan, so assume 10 ms on free (**UNVERIFIED, measure**). Rough local benchmarks are in ADR-025. | same page; /queues/platform/limits/ |
| Subrequests | 50 per invocation. Whether binding calls (D1, R2, Queues) count is **UNVERIFIED**. | same page |
| D1 | 5 million rows read and 100,000 rows written per day; 500 MB per database, 5 GB per account, 10 databases; 50 queries per invocation; Time Travel 7 days. Over the daily limit, calls return errors until 00:00 UTC. | /d1/platform/pricing/ and /d1/platform/limits/ |
| Queues | 10,000 operations per day; 128 KB messages; fixed 24 hour retention; batch of 100; 250 concurrent consumers. Dead-letter queues **UNVERIFIED**. | /workers/platform/pricing/, /queues/platform/limits/ |
| Workers AI | 10,000 Neurons per day. AI Gateway free: 10 gateways, 100,000 stored logs. | /workers-ai/platform/pricing/, /ai-gateway/reference/limits/ |
| Browser Rendering | 10 minutes of browser time a day, 3 concurrent sessions, one REST call per 10 s. Too small for bulk scanning. PDF or DOCX inside a Worker: **UNVERIFIED**. | /browser-rendering/limits/ |
| R2 | 10 GB-month, 1 million writes and 10 million reads a month, free egress. Lifecycle and versioning: **UNVERIFIED**. | /r2/pricing/ |
| Workers Logs | Retention 7 days; the free allowance is **UNVERIFIED**. | /workers/observability/logs/workers-logs/ |
| Static assets | 20,000 files per version, 25 MiB per file. | /workers/platform/limits/ |
| WAF | 5 custom rules; 1 rate-limiting rule, 10 second period, IP characteristic. | /waf/custom-rules/, /waf/rate-limiting-rules/ |
| Turnstile | Free, 20 widgets per account. | /turnstile/plans/ |
| Access | 50 service tokens per account (limit verified). Path-based policies and Bypass exist with no plan restriction found. The account's Zero Trust subscription is the free base plan (read from the subscriptions list on 2026-12-09), and the Access application with a passkey or security-key requirement was created by the first infrastructure apply on that plan, so the MFA requirement works on free. The service-token list endpoint works on it (none exist yet). **Whether a service token can be created on the free plan is still UNVERIFIED**: creating one is an owner step and the first real test. The 50-user free tier came from a search snippet. | /cloudflare-one/account-limits/ |

**Consequences:**
- Awaited I/O does not count toward CPU, which makes fetch-heavy queue work workable; CPU spent parsing still does.
- Fan out with one cron enqueueing one message per board; do parsing in the consumer and measure its CPU first.
- Writes are the scarce budget (100,000 rows a day); see ADR-024.
- Do not use Bypass on anything that needs an audit trail: Cloudflare says Bypass requests are not logged.

## Kitesurf and Browser Run (read from the Cloudflare docs, 2026-12-09)

Kitesurf is Cloudflare's experimental browser engine for AI agents. It runs entirely on Workers (no browser container): it parses HTML, applies CSS, runs page JavaScript and renders screenshots, and speaks the Chrome DevTools Protocol, so Puppeteer and Playwright clients connect to it. It became open source (Apache 2.0) on 2026-11-12; the docs call it experimental and in heavy development.

| Item | Answer | Source |
|---|---|---|
| Use through Browser Run | Add `browser=kitesurf` to a Quick Action (screenshot, PDF, markdown, snapshot, scrape, links, JSON, crawl), to the Worker browser binding, or to the CDP endpoint. Stateless and ephemeral. | developers.cloudflare.com/browser-run/kitesurf/ |
| Cost | "In beta and available for free, behind per-account limits." The free Browser Run limits are 10 minutes of browser time a day and 3 concurrent sessions; `/crawl` is 5 jobs a day. Whether Kitesurf usage is counted separately from Chromium usage is **UNVERIFIED**. | same page; /browser-run/limits/ |
| Self-hosting | Needs Cloudflare Dynamic Workers, which are part of the **Workers Paid plan**. Not free, so out of scope without an owner decision about money. It has no built-in authentication. | developers.cloudflare.com/changelog/post/2026-11-12-kitesurf-open-source/ |
| Cannot do yet | Play video or render WebGL; negotiate a bot-challenge handshake with real TLS fingerprints; hold a long-running authenticated session. | /browser-run/kitesurf/ |
| Local development | Not available locally; use the binding in remote mode. | same page |
| Other | PDFs from the print command now carry searchable text (Arabic, Chinese, Japanese, Korean, ligatures); WebMCP support follows the current spec, including per-tool hints marking a tool as consequential. | developers.cloudflare.com/changelog/post/2026-12-04-kitesurf-updates/ |

**Consequences for this project:**
- **PDF export (ADR-023):** the open question "can a Worker render PDF" is answered by calling the Browser Run PDF action instead of rendering inside the Worker. A few documents a day fit the free 10 minutes. Test both engines on a real CV layout (print CSS, fonts) before choosing.
- **Scanning:** Kitesurf does not change any site's terms. At most it is a rare, rate-limited fallback for an employer's own career page that renders with JavaScript and permits automated reading. Documented ATS JSON feeds stay the primary path.
- **Later, optional:** driving the app's own end-to-end checks from an agent, and exposing the app's approval actions to agents through WebMCP with the consequential hint. Both are experimental and not planned work.

## Anthropic

| Item | Answer | Source |
|---|---|---|
| Structured outputs in Message Batches | Supported; batches accept almost any Messages request, including tool use. | platform.claude.com/docs/en/build-with-claude/structured-outputs, /batch-processing |
| Batch limits | 100,000 requests or 256 MB per batch; 24 hour expiry; results kept 29 days; 50% discount; not supported in batches: streaming, fast mode. | /batch-processing |
| Caching with batch | Multipliers stack with the batch discount; hit rates are best effort. Minimum cacheable prompt: 512 tokens for the Claude 5.5 models. 5 minute write 1.25x, 1 hour write 2x, read 0.1x (0.05x for Opus 5.5 and Sonnet 5.5). | /prompt-caching, /about-claude/pricing |
| Prices per million tokens (input / output, batch in brackets) | Haiku 5.5 $0.10 / $0.50 ($0.05 / $0.25); Sonnet 5.5 $2 / $10 ($1 / $5); Opus 5.5 $4 / $20 ($2 / $10). | /about-claude/pricing |
| Subscription token in CI | The Claude Code GitHub Action documents `CLAUDE_CODE_OAUTH_TOKEN` for Pro and above; it is tied to the person who created it and draws on subscription usage. The Consumer Terms bar automated access except via an API key or where explicitly permitted: whether the CI documentation counts as permission is **UNVERIFIED (an interpretation)**. | code.claude.com/docs/en/github-actions, anthropic.com/legal/consumer-terms |
| Scheduled tasks | Pro and above; minimum interval one hour; 100 scheduled runs an hour per account. Cloud agent sessions, not a batch engine. | code.claude.com/docs/en/web-scheduled-tasks |

**Consequences:**
- Extraction of about 200 postings is one batch, far inside every limit, with a cached shared prompt (1 hour TTL) and results saved to D1 well before day 29.
- For anything unattended, prefer an API key (explicitly allowed, bills per token) over a subscription token. Use the subscription for interactive and owner-run work. This keeps the ADR-020 tiers and the "$5 last resort" honest: the cheap extraction is cents.
- Do not put bulk extraction on scheduled tasks.
