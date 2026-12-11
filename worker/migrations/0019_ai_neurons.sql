-- Neurons per model call (2026-12-11). Backward compatible: adds one nullable column.
--
-- `neurons` is what Cloudflare reported for the call, rounded up to a whole Neuron, or NULL when the
-- reply did not report it (a refused call, or an operator extraction that used no Workers AI). The
-- usage route prices it at Cloudflare's list price to show what each extracted posting would cost
-- past the free allowance (docs/costs.md). `cost_micro_usd` stays the money actually spent, which is
-- 0 on the free plan.
ALTER TABLE ai_audit ADD COLUMN neurons INTEGER CHECK (neurons IS NULL OR neurons >= 0);
