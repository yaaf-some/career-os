use std::{path::Path, str::FromStr, time::Duration};

use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
    SqlitePool,
};

/// Writes a consistent snapshot of the live database to `dest` with
/// `VACUUM INTO` (safe while the app is writing; WAL is folded in). `dest` must
/// not exist. Used by `career-os-api --backup-stdout` (JOB-7 nightly backups).
pub async fn backup_into(database_url: &str, dest: &Path) -> anyhow::Result<()> {
    use sqlx::ConnectOptions;
    let mut conn = SqliteConnectOptions::from_str(database_url)?
        .create_if_missing(false)
        .busy_timeout(Duration::from_secs(10))
        .connect()
        .await?;
    sqlx::query("VACUUM INTO ?1")
        .bind(dest.to_string_lossy().as_ref())
        .execute(&mut conn)
        .await?;
    Ok(())
}

pub async fn init_pool(database_url: &str) -> anyhow::Result<SqlitePool> {
    let pool = open_pool(database_url).await?;
    sqlx::migrate!("./migrations").run(&pool).await?;
    Ok(pool)
}

pub(crate) async fn open_pool(database_url: &str) -> anyhow::Result<SqlitePool> {
    ensure_parent_dir(database_url)?;

    let options = SqliteConnectOptions::from_str(database_url)?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5));

    let max_conns = if database_url.contains(":memory:") {
        1
    } else {
        5
    };

    let pool = SqlitePoolOptions::new()
        .max_connections(max_conns)
        .connect_with(options)
        .await?;
    Ok(pool)
}

fn ensure_parent_dir(database_url: &str) -> anyhow::Result<()> {
    if database_url.contains(":memory:") {
        return Ok(());
    }
    let raw_path = database_url
        .strip_prefix("sqlite://")
        .or_else(|| database_url.strip_prefix("sqlite:"))
        .unwrap_or(database_url);
    let path_without_query = raw_path.split('?').next().unwrap_or(raw_path);
    if path_without_query.is_empty() {
        return Ok(());
    }
    if let Some(parent) = Path::new(path_without_query).parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            std::fs::create_dir_all(parent)?;
        }
    }
    Ok(())
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[cfg(test)]
mod backup_tests {
    use super::*;

    #[tokio::test]
    async fn backup_snapshot_contains_committed_rows() {
        let dir =
            std::env::temp_dir().join(format!("career-os-backup-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("live.db");
        let out = dir.join("snap.db");
        let _ = std::fs::remove_file(&out);
        let url = format!("sqlite://{}?mode=rwc", db.display());
        let pool = init_pool(&url).await.unwrap();
        sqlx::query("INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('j1','k1','https://x.example/1','Example Co','Eng','manual')")
            .execute(&pool)
            .await
            .unwrap();

        backup_into(&url, &out).await.unwrap();
        let snap = init_pool(&format!("sqlite://{}", out.display()))
            .await
            .unwrap();
        let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM jobs")
            .fetch_one(&snap)
            .await
            .unwrap();
        assert_eq!(n, 1);
        let ok: String = sqlx::query_scalar("PRAGMA integrity_check")
            .fetch_one(&snap)
            .await
            .unwrap();
        assert_eq!(ok, "ok");
        // Refuses to overwrite an existing file.
        assert!(backup_into(&url, &out).await.is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn migration_0014_adds_caldav_tables_and_preserves_gcal_defaults() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO calendar_events (id, gcal_event_id, kind, title, starts_at, ends_at)
             VALUES ('e1', 'gcal-1', 'interview', 'Legacy Interview', '2026-11-01T10:00:00Z', '2026-11-01T11:00:00Z')",
        )
        .execute(&pool)
        .await
        .unwrap();

        let (source, sync_state): (String, String) =
            sqlx::query_as("SELECT source, sync_state FROM calendar_events WHERE id = 'e1'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(source, "gcal");
        assert_eq!(sync_state, "synced");

        let tables: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('caldav_todos', 'caldav_sync_runs') ORDER BY name",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(tables, ["caldav_sync_runs", "caldav_todos"]);
    }

    #[tokio::test]
    async fn migration_0015_migrates_preseeded_mail_drafts_sync_runs_and_alert_tables() {
        // Run migrations 0001..=0014 only, seed pre-27a rows, then apply 0015.
        let pool = open_pool("sqlite::memory:").await.unwrap();
        let migrator = sqlx::migrate!("./migrations");
        let mut conn = pool.acquire().await.unwrap();
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS _sqlx_migrations (
                version BIGINT PRIMARY KEY,
                description TEXT NOT NULL,
                installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                success BOOLEAN NOT NULL,
                checksum BLOB NOT NULL,
                execution_time BIGINT NOT NULL
            )",
        )
        .execute(&mut *conn)
        .await
        .unwrap();

        for m in migrator.iter().filter(|m| m.version < 15) {
            sqlx::raw_sql(m.sql.clone())
                .execute(&mut *conn)
                .await
                .unwrap();
        }

        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type)
             VALUES ('job-1', 'k1', 'https://jobs.example/1', 'Example Co', 'Platform Engineer', 'manual')",
        )
        .execute(&mut *conn)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO applications (id, job_id, stage) VALUES ('app-1', 'job-1', 'applied')",
        )
        .execute(&mut *conn)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO gmail_threads (id, thread_id, application_id, subject, from_email, snippet, needs_reply, link_source)
             VALUES ('t-legacy', 'g-1', 'app-1', 'Next steps', 'r@example.com', 'Hi', 1, 'manual')",
        )
        .execute(&mut *conn)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO email_drafts (id, application_id, to_email, subject, body, confirmed, gmail_draft_id)
             VALUES ('d-legacy', 'app-1', 'r@example.com', 'Re: Next steps', 'Body', 1, 'gd-1')",
        )
        .execute(&mut *conn)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO sync_runs (id, run_type, status, items_fetched)
             VALUES ('sr-1', 'gmail_sync', 'succeeded', 3)",
        )
        .execute(&mut *conn)
        .await
        .unwrap();

        let m15 = migrator.iter().find(|m| m.version == 15).unwrap();
        sqlx::raw_sql(m15.sql.clone())
            .execute(&mut *conn)
            .await
            .unwrap();
        drop(conn);

        // Parent tables and rows survived intact, and legacy thread was tagged 'gmail_legacy'.
        let (job_count, app_count): (i64, i64) = sqlx::query_as(
            "SELECT (SELECT COUNT(*) FROM jobs), (SELECT COUNT(*) FROM applications)",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!((job_count, app_count), (1, 1));

        let (subject, provider, link_source): (String, String, String) = sqlx::query_as(
            "SELECT subject, provider, link_source FROM mail_threads WHERE id = 't-legacy'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(subject, "Next steps");
        assert_eq!(provider, "gmail_legacy");
        assert_eq!(link_source, "manual");

        let (gmail_draft_id, imap_uid): (Option<String>, Option<i64>) = sqlx::query_as(
            "SELECT gmail_draft_id, imap_uid FROM email_drafts WHERE id = 'd-legacy'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(gmail_draft_id.as_deref(), Some("gd-1"));
        assert_eq!(imap_uid, None);

        // New run_types ('mail_sync', 'digest_send') and new tables work.
        sqlx::query("INSERT INTO sync_runs (id, run_type, status) VALUES ('sr-2', 'mail_sync', 'succeeded'), ('sr-3', 'digest_send', 'succeeded')")
            .execute(&pool)
            .await
            .unwrap();
        let legacy_type: String =
            sqlx::query_scalar("SELECT run_type FROM sync_runs WHERE id = 'sr-1'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(legacy_type, "gmail_sync");

        let tables: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('mail_threads', 'push_subscriptions', 'alert_deliveries') ORDER BY name",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(
            tables,
            ["alert_deliveries", "mail_threads", "push_subscriptions"]
        );
    }

    #[tokio::test]
    async fn migration_0017_drops_google_tables_and_preserves_existing_data() {
        let pool = open_pool("sqlite::memory:").await.unwrap();
        let migrator = sqlx::migrate!("./migrations");
        let mut conn = pool.acquire().await.unwrap();
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS _sqlx_migrations (
                version BIGINT PRIMARY KEY,
                description TEXT NOT NULL,
                installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                success BOOLEAN NOT NULL,
                checksum BLOB NOT NULL,
                execution_time BIGINT NOT NULL
            )",
        )
        .execute(&mut *conn)
        .await
        .unwrap();

        for m in migrator.iter().filter(|m| m.version < 17) {
            sqlx::raw_sql(m.sql.clone())
                .execute(&mut *conn)
                .await
                .unwrap();
        }

        for sql in [
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type)
             VALUES ('job-1', 'k1', 'https://jobs.example/1', 'Example Co', 'Platform Engineer', 'manual'),
                    ('job-2', 'k2', 'https://jobs.example/2', 'Globex', 'SRE', 'manual')",
            "INSERT INTO applications (id, job_id, stage, gmail_thread_id)
             VALUES ('app-1', 'job-1', 'interviewing', 'legacy-gt-1'),
                    ('app-2', 'job-2', 'applied', NULL)",
            "INSERT INTO mail_threads (id, thread_id, application_id, subject, from_email, snippet, needs_reply, provider)
             VALUES ('mt-legacy', 'g-1', 'app-1', 'Legacy', 'a@example.com', 'Hi', 0, 'gmail_legacy'),
                    ('mt-imap', '<m1@example.com>', 'app-1', 'IMAP', 'b@example.com', 'Hello', 1, 'imap')",
            "INSERT INTO email_drafts (id, application_id, to_email, subject, body, confirmed, gmail_draft_id, updated_at, imap_uid, imap_message_id, in_reply_to)
             VALUES ('draft-1', 'app-1', 'r@example.com', 'Re: Legacy', 'Draft body', 1, 'gd-99', '2026-12-01T10:00:00Z', 42, '<d42@example.com>', '<m1@example.com>'),
                    ('draft-2', 'app-2', 'g@example.com', 'Follow up', 'Cascade check', 0, NULL, '2026-12-01T11:00:00Z', NULL, NULL, NULL)",
            "INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, device_label)
             VALUES ('ps-1', 'https://push.example/sub/1', 'pub', 'auth', 'iPhone')",
            "INSERT INTO oauth_tokens (id, provider, account_email, access_token_enc)
             VALUES ('ot-1', 'google', 'you@example.com', 'v1:sealed')",
            "INSERT INTO outside_writes (id, created_at, kind, job_id, title, status)
             VALUES ('ow-1', '2026-11-30T10:00:00Z', 'draft', 'job-1', 'Draft', 'done')",
            "INSERT INTO sync_runs (id, run_type, status)
             VALUES ('sr-gmail', 'gmail_sync', 'succeeded'), ('sr-mail', 'mail_sync', 'succeeded')",
            "INSERT INTO sync_cursors (cursor_key, cursor_value)
             VALUES ('google_oauth_state', 'state-1'), ('caldav_ctag', 'ctag-1')",
            "INSERT INTO settings (key, value_json)
             VALUES ('google_drive_output_folder_id', '\"f1\"'),
                    ('google_drive_projects_folder_id', '\"f2\"'),
                    ('drive_output_folder_name', '\"Career OS\"'),
                    ('alert_preferences', '{\"replies\":true}')",
        ] {
            sqlx::query(sql).execute(&mut *conn).await.unwrap();
        }

        let m17 = migrator.iter().find(|m| m.version == 17).unwrap();
        sqlx::raw_sql(m17.sql.clone())
            .execute(&mut *conn)
            .await
            .unwrap();
        drop(conn);

        // oauth_tokens and outside_writes are dropped.
        let dropped: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('oauth_tokens', 'outside_writes')",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert!(
            dropped.is_empty(),
            "expected tables dropped, found {dropped:?}"
        );

        // email_drafts lost gmail_draft_id but preserved every remaining column, data, unique index, and cascade FK.
        let cols: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('email_drafts')")
                .fetch_all(&pool)
                .await
                .unwrap();
        assert!(!cols.contains(&"gmail_draft_id".to_string()));
        assert_eq!(
            cols,
            [
                "id",
                "application_id",
                "to_email",
                "subject",
                "body",
                "confirmed",
                "updated_at",
                "imap_uid",
                "imap_message_id",
                "in_reply_to"
            ]
        );

        #[derive(sqlx::FromRow)]
        struct DraftRow {
            to_email: String,
            subject: String,
            body: String,
            confirmed: bool,
            updated_at: String,
            imap_uid: Option<i64>,
            imap_message_id: Option<String>,
            in_reply_to: Option<String>,
        }
        let draft: DraftRow = sqlx::query_as(
            "SELECT to_email, subject, body, confirmed, updated_at, imap_uid, imap_message_id, in_reply_to
             FROM email_drafts WHERE id = 'draft-1'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(draft.to_email, "r@example.com");
        assert_eq!(draft.subject, "Re: Legacy");
        assert_eq!(draft.body, "Draft body");
        assert!(draft.confirmed);
        assert_eq!(draft.updated_at, "2026-12-01T10:00:00Z");
        assert_eq!(draft.imap_uid, Some(42));
        assert_eq!(draft.imap_message_id.as_deref(), Some("<d42@example.com>"));
        assert_eq!(draft.in_reply_to.as_deref(), Some("<m1@example.com>"));

        let uq_exists: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pragma_index_list('email_drafts') WHERE name = 'uq_email_drafts_application_id' AND \"unique\" = 1",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(uq_exists, 1);
        assert!(sqlx::query(
            "INSERT INTO email_drafts (id, application_id) VALUES ('dup', 'app-1')"
        )
        .execute(&pool)
        .await
        .is_err());

        // Parent rows, historical columns, mail_threads, push_subscriptions, and sync_runs survived.
        let (jobs_n, apps_n, threads_n, push_n, runs_n): (i64, i64, i64, i64, i64) =
            sqlx::query_as(
                "SELECT (SELECT COUNT(*) FROM jobs),
                    (SELECT COUNT(*) FROM applications),
                    (SELECT COUNT(*) FROM mail_threads),
                    (SELECT COUNT(*) FROM push_subscriptions),
                    (SELECT COUNT(*) FROM sync_runs)",
            )
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!((jobs_n, apps_n, threads_n, push_n, runs_n), (2, 2, 2, 1, 2));

        let legacy_gt: Option<String> =
            sqlx::query_scalar("SELECT gmail_thread_id FROM applications WHERE id = 'app-1'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(legacy_gt.as_deref(), Some("legacy-gt-1"));

        // Google cursors/settings deleted while non-Google rows remain.
        let cursors: Vec<String> =
            sqlx::query_scalar("SELECT cursor_key FROM sync_cursors ORDER BY cursor_key")
                .fetch_all(&pool)
                .await
                .unwrap();
        assert_eq!(cursors, ["caldav_ctag"]);
        let settings: Vec<String> = sqlx::query_scalar("SELECT key FROM settings ORDER BY key")
            .fetch_all(&pool)
            .await
            .unwrap();
        assert_eq!(settings, ["alert_preferences"]);

        // ON DELETE CASCADE FK to applications still fires and foreign_key_check is clean.
        let fk_errors: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM pragma_foreign_key_check")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(fk_errors, 0);
        sqlx::query("DELETE FROM applications WHERE id = 'app-2'")
            .execute(&pool)
            .await
            .unwrap();
        let draft2_left: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM email_drafts WHERE id = 'draft-2'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(draft2_left, 0);
    }
}

#[cfg(test)]
mod migration_0018_tests {
    use super::*;

    /// Applies migrations below 18 as an existing database has them, seeds rows
    /// the way the app wrote them, then applies 0018 and checks every row is kept.
    #[tokio::test]
    async fn migration_0018_is_additive_and_keeps_every_row() {
        let pool = open_pool("sqlite::memory:").await.unwrap();
        let migrator = sqlx::migrate!("./migrations");
        let mut conn = pool.acquire().await.unwrap();
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS _sqlx_migrations (
                version BIGINT PRIMARY KEY,
                description TEXT NOT NULL,
                installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                success BOOLEAN NOT NULL,
                checksum BLOB NOT NULL,
                execution_time BIGINT NOT NULL
            )",
        )
        .execute(&mut *conn)
        .await
        .unwrap();
        for m in migrator.iter().filter(|m| m.version < 18) {
            sqlx::raw_sql(m.sql.clone())
                .execute(&mut *conn)
                .await
                .unwrap();
        }

        for sql in [
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, tier1_score, tier1_json, jd_text)
             VALUES ('job-1', 'k1', 'https://jobs.example/1', 'Example Co', 'Platform Engineer', 'manual', 'pending_triage', 71.5, '{\"score\":71.5}', 'Run Kubernetes.'),
                    ('job-2', 'k2', 'https://jobs.example/2', 'Globex', 'SRE', 'manual', 'skipped', NULL, NULL, NULL)",
            "INSERT INTO job_events (id, job_id, kind, from_value, to_value)
             VALUES ('ev-1', 'job-2', 'triage', 'pending_triage', 'skipped')",
        ] {
            sqlx::query(sql).execute(&mut *conn).await.unwrap();
        }

        let jobs_before: Vec<(String, String, Option<f64>, Option<String>)> =
            sqlx::query_as("SELECT id, title, tier1_score, jd_text FROM jobs ORDER BY id")
                .fetch_all(&mut *conn)
                .await
                .unwrap();
        let columns_before: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('jobs') ORDER BY cid")
                .fetch_all(&mut *conn)
                .await
                .unwrap();

        let m18 = migrator
            .iter()
            .find(|m| m.version == 18)
            .expect("0018 exists");
        sqlx::raw_sql(m18.sql.clone())
            .execute(&mut *conn)
            .await
            .unwrap();

        // Every row and every old column is still there, and the new ones are empty.
        let jobs_after: Vec<(String, String, Option<f64>, Option<String>)> =
            sqlx::query_as("SELECT id, title, tier1_score, jd_text FROM jobs ORDER BY id")
                .fetch_all(&mut *conn)
                .await
                .unwrap();
        assert_eq!(jobs_after, jobs_before);
        let columns_after: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('jobs') ORDER BY cid")
                .fetch_all(&mut *conn)
                .await
                .unwrap();
        assert!(columns_before.iter().all(|c| columns_after.contains(c)));
        assert_eq!(columns_after.len(), columns_before.len() + 4);
        let fit_cols: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM jobs WHERE fit_id IS NOT NULL OR fit_score IS NOT NULL OR fit_verdict IS NOT NULL OR fit_json IS NOT NULL",
        )
        .fetch_one(&mut *conn)
        .await
        .unwrap();
        assert_eq!(fit_cols, 0);

        let event: (String, Option<String>) =
            sqlx::query_as("SELECT to_value, fit_id FROM job_events WHERE id = 'ev-1'")
                .fetch_one(&mut *conn)
                .await
                .unwrap();
        assert_eq!(event, ("skipped".to_string(), None));

        for table in ["job_facts", "fit_configs", "job_fit", "daily_picks"] {
            let found: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
            )
            .bind(table)
            .fetch_one(&mut *conn)
            .await
            .unwrap();
            assert_eq!(found, 1, "{table}");
        }
        for index in [
            "idx_job_facts_job_hash",
            "idx_job_fit_job",
            "idx_job_fit_config",
            "idx_daily_picks_day",
            "idx_jobs_fit_score",
            "idx_job_events_fit_id",
        ] {
            let found: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = ?1",
            )
            .bind(index)
            .fetch_one(&mut *conn)
            .await
            .unwrap();
            assert_eq!(found, 1, "{index}");
        }

        // The new tables cascade with their job, and the foreign keys stay clean.
        sqlx::query(
            "INSERT INTO job_facts (id, job_id, input_hash, schema_version, prompt_version, model, status, posting_text)
             VALUES ('f-1', 'job-2', 'h', 2, 'jd-extract/v2', 'm', 'failed', 'x')",
        )
        .execute(&mut *conn)
        .await
        .unwrap();
        sqlx::query("INSERT INTO fit_configs (config_hash, canonical_json) VALUES ('c-1', '{}')")
            .execute(&mut *conn)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO job_fit (id, job_id, facts_id, config_hash, engine_version, inputs_json, verdict)
             VALUES ('x-1', 'job-2', 'f-1', 'c-1', 1, '{}', 'unscored')",
        )
        .execute(&mut *conn)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO daily_picks (id, day, job_id, rank, fit_id, score)
             VALUES ('p-1', '2026-12-05', 'job-2', 1, 'x-1', 70)",
        )
        .execute(&mut *conn)
        .await
        .unwrap();
        let fk_errors: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM pragma_foreign_key_check")
            .fetch_one(&mut *conn)
            .await
            .unwrap();
        assert_eq!(fk_errors, 0);
        sqlx::query("DELETE FROM jobs WHERE id = 'job-2'")
            .execute(&mut *conn)
            .await
            .unwrap();
        for (sql, expected) in [
            ("SELECT COUNT(*) FROM job_facts", 0_i64),
            ("SELECT COUNT(*) FROM job_fit", 0),
            ("SELECT COUNT(*) FROM daily_picks", 0),
            ("SELECT COUNT(*) FROM job_events", 0),
            ("SELECT COUNT(*) FROM fit_configs", 1),
        ] {
            let left: i64 = sqlx::query_scalar(sql).fetch_one(&mut *conn).await.unwrap();
            assert_eq!(left, expected, "{sql}");
        }
    }
}
