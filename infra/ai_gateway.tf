# The AI Gateway every Workers AI call goes through (#460), for its request logs and a
# rate limit. The Worker names it by this id (apps/worker/src/extract/ai.ts, AI_GATEWAY_ID)
# and reaches it through its AI binding, which is pre-authenticated, so no gateway key
# exists anywhere. The release applies this before it deploys the Worker that uses it.
resource "cloudflare_ai_gateway" "career_os" {
  account_id = var.account_id
  id         = "career-os"

  # Every posting needs a fresh answer, so nothing is cached.
  cache_ttl                  = 0
  cache_invalidate_on_update = true

  # Logs go to Workers Logs for gateways first made after 2026-09-24; on the free plan
  # ingestion stops at the daily limit rather than charging (docs/costs.md).
  collect_logs = true

  # Seconds. Extraction peaks near 4 calls a minute; this only stops a runaway loop.
  rate_limiting_interval  = 60
  rate_limiting_limit     = 30
  rate_limiting_technique = "sliding"

  # New gateways must require authentication; the binding is already authenticated.
  authentication = true

  # Bill as today, from the account's Workers AI allowance, never from gateway credits.
  workers_ai_billing_mode = "postpaid"

  # Guardrails and DLP are left unset (off): Guardrails spend Neurons.
}
