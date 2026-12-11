-- Workers AI error codes and the model step's back-off (2026-12-11). Backward compatible: adds one
-- nullable column and one index.
--
-- `error_code` is the numeric code Cloudflare put in front of a failed call's error (for example
-- 4006, the account's free daily allocation is used up), or 'unknown' when there was none. Only the
-- code is kept: the message can echo the request (docs/trust.md section 3). It is NULL for a call
-- that got an answer, even a malformed one.
--
-- The extraction run reads the latest audit rows to decide whether to wait before calling again
-- (worker/src/extract/run.ts), hence the index on created_at.
ALTER TABLE ai_audit ADD COLUMN error_code TEXT CHECK (error_code IS NULL OR (length(error_code) BETWEEN 1 AND 16));

CREATE INDEX ai_audit_created_at ON ai_audit (created_at);
