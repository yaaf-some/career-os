-- ADR-024 step 4: collection policy and queue (ADR-025) and operations (ADR-020).
-- Backward compatible: only adds tables. No prompt text or posting text is stored in the audit.

-- Per provider and board. A source with unclear terms ships disabled (enabled = 0).
CREATE TABLE source_policy (
    id TEXT PRIMARY KEY NOT NULL,
    provider TEXT NOT NULL CHECK (length(provider) > 0),
    board TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    terms_status TEXT NOT NULL DEFAULT 'unclear' CHECK (terms_status IN ('read', 'unclear', 'forbidden')),
    daily_cap INTEGER CHECK (daily_cap IS NULL OR daily_cap >= 0),
    attribution TEXT,
    bulk_storage_allowed INTEGER NOT NULL DEFAULT 0 CHECK (bulk_storage_allowed IN (0, 1)),
    etag TEXT,
    content_hash TEXT,
    last_checked_at TEXT,
    -- A source whose terms forbid automated access can never be enabled.
    CHECK (NOT (enabled = 1 AND terms_status = 'forbidden')),
    UNIQUE (provider, board)
);

-- Pull-based runner queue with a lease (ADR-025).
CREATE TABLE fetch_tasks (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (length(kind) > 0),
    source_policy_id TEXT REFERENCES source_policy (id) ON DELETE SET NULL,
    target TEXT,
    state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'leased', 'done', 'failed')),
    lease_expires_at TEXT,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    result_ref TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_fetch_tasks_claim ON fetch_tasks (state, lease_expires_at);

-- Per-day counters that drive the usage panel (requests, rows, queue ops, browser seconds, tokens).
CREATE TABLE usage_daily (
    day TEXT NOT NULL CHECK (length(day) = 10),
    metric TEXT NOT NULL CHECK (length(metric) > 0),
    value INTEGER NOT NULL DEFAULT 0 CHECK (value >= 0),
    PRIMARY KEY (day, metric)
) WITHOUT ROWID;

CREATE TABLE review_queue (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (length(kind) > 0),
    ref_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'accepted', 'rejected')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    decided_at TEXT
);
CREATE INDEX idx_review_queue_state ON review_queue (state);

-- One row per model call: counts and cost only. Never prompts, never posting text (docs/trust.md).
CREATE TABLE ai_audit (
    id TEXT PRIMARY KEY NOT NULL,
    task TEXT NOT NULL CHECK (length(task) > 0),
    tier TEXT NOT NULL CHECK (length(tier) > 0),
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_hit INTEGER NOT NULL DEFAULT 0 CHECK (cache_hit IN (0, 1)),
    cost_micro_usd INTEGER NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
    ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A daily spend cap and the kill switch for paid calls.
CREATE TABLE budget (
    day TEXT PRIMARY KEY NOT NULL CHECK (length(day) = 10),
    cap_micro_usd INTEGER NOT NULL DEFAULT 0 CHECK (cap_micro_usd >= 0),
    used_micro_usd INTEGER NOT NULL DEFAULT 0 CHECK (used_micro_usd >= 0),
    kill_switch INTEGER NOT NULL DEFAULT 0 CHECK (kill_switch IN (0, 1))
);
