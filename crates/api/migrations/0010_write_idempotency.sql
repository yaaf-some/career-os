-- JOB-16: a confirm in the web app sends one Idempotency-Key. Every row a
-- write reserves carries it, so a retried or double-fired confirm finds the
-- first write instead of making a second one. Not unique: one tailor run
-- reserves two Doc rows under the same key.
ALTER TABLE outside_writes ADD COLUMN idempotency_key TEXT;

CREATE INDEX idx_outside_writes_idempotency ON outside_writes (kind, idempotency_key);
