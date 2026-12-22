-- Neurons held for model calls in flight (issue #550). Backward compatible: adds one table.
--
-- A row is written before a call, only if the day's allowance still has room for it, and removed
-- when the call reports what it cost. A call whose cost stays unknown keeps its row, so the day is
-- counted on the safe side. `day` is the UTC day the call was dispatched.
CREATE TABLE ai_holds (
    day TEXT NOT NULL,
    id TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('extract', 'golden')),
    neurons INTEGER NOT NULL CHECK (neurons > 0),
    PRIMARY KEY (day, id)
) WITHOUT ROWID;
