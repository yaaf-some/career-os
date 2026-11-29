-- JOB-15: control database. Lists household users and pending Google
-- sign-ins. Each user's own data lives in their own database file.

CREATE TABLE users (
    id TEXT PRIMARY KEY NOT NULL,
    -- Lowercased Tailscale login (the `Tailscale-User-Login` header).
    tailscale_login TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    -- Shown on the Household page so the admin knows which address to add
    -- as a Google Cloud test user. Never logged.
    google_email TEXT,
    role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    status TEXT NOT NULL CHECK (status IN ('invited', 'active', 'disabled')),
    -- NULL for the admin: their database and profile folder come from
    -- DATABASE_URL and CAREER_OS_DATA_DIR.
    db_url TEXT,
    data_dir TEXT,
    created_at TEXT NOT NULL,
    onboarded_at TEXT
);

-- At most one admin.
CREATE UNIQUE INDEX uq_users_single_admin ON users (role) WHERE role = 'admin';

-- Google OAuth `state` values, each tied to the user who asked for the
-- connect URL. Single use; older than 10 minutes counts as expired.
CREATE TABLE oauth_states (
    state TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);
