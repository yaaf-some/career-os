use std::time::Duration;

use serde::Deserialize;
use tokio::{
    sync::watch,
    time::{interval, MissedTickBehavior},
};

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    routes::{settings::SyncRunRecord, sources::run_ats_scan},
    state::AppState,
};

const HOURLY_SECS: u64 = 3600;
const DAILY_SECS: u64 = 86_400;
const THREE_DAYS_SECS: u64 = 259_200;
/// How often due alerts (interviews, follow-ups) are looked for.
const ALERT_CHECK_SECS: u64 = 300;

#[derive(Debug, Deserialize)]
struct RedditFeedConfig {
    url: String,
    label: String,
}

pub fn spawn_scheduler(state: AppState, shutdown_rx: watch::Receiver<bool>) {
    if !state.config.scheduler_enabled {
        tracing::info!("background scheduler disabled via config");
        return;
    }

    let mail_sync_secs = state.integrations().imap_cfg.sync_interval_hours * 3600;
    let caldav_secs = state.integrations().caldav_cfg.sync_interval_minutes * 60;
    tracing::info!(
        mail_sync_hours = state.integrations().imap_cfg.sync_interval_hours,
        caldav_sync_minutes = state.integrations().caldav_cfg.sync_interval_minutes,
        "spawning background scheduler (mail sync, caldav sync, hourly scoring, daily reddit, 3-day ATS)"
    );

    // Every MAIL_SYNC_INTERVAL_HOURS (default 12): IMAP reply sync + deterministic linking
    {
        let st = state.clone();
        let mut rx = shutdown_rx.clone();
        tokio::spawn(async move {
            let mut ticker = interval(Duration::from_secs(mail_sync_secs));
            ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
            ticker.tick().await; // skip immediate t=0 tick
            loop {
                tokio::select! {
                    _ = ticker.tick() => {
                        for (user_id, user_state) in scheduled_states(&st).await {
                            if !user_state.imap().is_configured() {
                                continue;
                            }
                            if let Err(err) = run_mail_sync(&user_state).await {
                                tracing::warn!(user_id = %user_id, error = %err, "scheduled IMAP mail sync failed");
                            }
                            run_alert_dispatch(&user_state).await;
                        }
                    }
                    _ = rx.changed() => {
                        if *rx.borrow() {
                            break;
                        }
                    }
                }
            }
        });
    }

    // Every CALDAV_SYNC_INTERVAL_MINUTES (default 15): CalDAV (RustiCal) VEVENT + VTODO sync
    {
        let st = state.clone();
        let mut rx = shutdown_rx.clone();
        tokio::spawn(async move {
            let mut ticker = interval(Duration::from_secs(caldav_secs));
            ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
            ticker.tick().await; // skip immediate t=0 tick
            loop {
                tokio::select! {
                    _ = ticker.tick() => {
                        for (user_id, user_state) in scheduled_states(&st).await {
                            // A login saved from the host (`--set-caldav`) is a separate process.
                            if let Err(err) = user_state.reload_integrations().await {
                                tracing::warn!(error = %err, "reloading saved connection settings failed");
                            }
                            if !user_state.caldav().is_configured() {
                                continue;
                            }
                            if let Err(err) = crate::sync::caldav::sync_caldav(&user_state).await {
                                tracing::warn!(user_id = %user_id, error = %err, "scheduled caldav sync failed");
                            }
                        }
                    }
                    _ = rx.changed() => {
                        if *rx.borrow() {
                            break;
                        }
                    }
                }
            }
        });
    }

    // Every 5 minutes: Web Push for interviews and follow-ups that came due.
    // Replies and high-fit matches also go out right after their own jobs.
    {
        let st = state.clone();
        let mut rx = shutdown_rx.clone();
        tokio::spawn(async move {
            let mut ticker = interval(Duration::from_secs(ALERT_CHECK_SECS));
            ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
            ticker.tick().await; // skip immediate t=0 tick
            loop {
                tokio::select! {
                    _ = ticker.tick() => {
                        for (_, user_state) in scheduled_states(&st).await {
                            run_alert_dispatch(&user_state).await;
                        }
                    }
                    _ = rx.changed() => {
                        if *rx.borrow() {
                            break;
                        }
                    }
                }
            }
        });
    }

    // Once a day at SMTP_DIGEST_UTC: the owner-only morning digest. The loop
    // always runs and checks the live settings each minute, so turning the
    // digest on in the app needs no restart.
    {
        let st = state.clone();
        let mut rx = shutdown_rx.clone();
        tokio::spawn(async move {
            let mut ticker = interval(Duration::from_secs(60));
            ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
            let mut done_day = None;
            let mut failures = (None, 0u8, chrono::Utc::now());
            loop {
                tokio::select! {
                    _ = ticker.tick() => {
                        let live = st.integrations();
                        if live.smtp.is_none() || !live.smtp_cfg.digest_enabled {
                            continue;
                        }
                        let now = chrono::Utc::now();
                        let day = now.date_naive();
                        if done_day == Some(day)
                            || !crate::digest::is_due(now, live.smtp_cfg.digest_utc_minute)
                        {
                            continue;
                        }
                        // Up to 3 tries a day, 10 minutes apart.
                        let (failed_day, count, retry_at) = failures;
                        if failed_day == Some(day) && (count >= 3 || now < retry_at) {
                            continue;
                        }
                        match crate::digest::run_daily_digest(&st, now).await {
                            Ok(_) => done_day = Some(day),
                            Err(err) => {
                                let count = if failed_day == Some(day) { count + 1 } else { 1 };
                                failures = (Some(day), count, now + chrono::Duration::minutes(10));
                                tracing::warn!(error = %err, attempt = count, "morning digest failed");
                            }
                        }
                    }
                    _ = rx.changed() => {
                        if *rx.borrow() {
                            break;
                        }
                    }
                }
            }
        });
    }

    // Hourly: fast batched triage scoring
    {
        let st = state.clone();
        let mut rx = shutdown_rx.clone();
        tokio::spawn(async move {
            let mut ticker = interval(Duration::from_secs(HOURLY_SECS));
            ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
            ticker.tick().await; // skip immediate t=0 tick
            loop {
                tokio::select! {
                    _ = ticker.tick() => {
                        for (user_id, user_state) in scheduled_states(&st).await {
                            if let Err(err) = run_hourly_scoring(&user_state).await {
                                tracing::error!(user_id = %user_id, error = %err, "hourly scoring failed");
                            }
                            run_alert_dispatch(&user_state).await;
                        }
                    }
                    _ = rx.changed() => {
                        if *rx.borrow() {
                            break;
                        }
                    }
                }
            }
        });
    }

    // Daily: Reddit RSS scan
    {
        let st = state.clone();
        let mut rx = shutdown_rx.clone();
        tokio::spawn(async move {
            let mut ticker = interval(Duration::from_secs(DAILY_SECS));
            ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
            ticker.tick().await;
            loop {
                tokio::select! {
                    _ = ticker.tick() => {
                        for (user_id, user_state) in scheduled_states(&st).await {
                            if let Err(err) = run_daily_social_scan(&user_state).await {
                                tracing::error!(user_id = %user_id, error = %err, "daily social scan failed");
                            }
                            if let Err(err) = user_state.purge_ai_cache().await {
                                tracing::warn!(user_id = %user_id, error = %err, "AI cache purge failed");
                            }
                        }
                    }
                    _ = rx.changed() => {
                        if *rx.borrow() {
                            break;
                        }
                    }
                }
            }
        });
    }

    // Nightly: discovery (EVO-18), only with its kill switch on
    if state.config.discovery.enabled {
        let st = state.clone();
        let mut rx = shutdown_rx.clone();
        tokio::spawn(async move {
            tokio::select! {
                () = crate::discovery::runner::nightly(st) => {}
                _ = rx.wait_for(|stop| *stop) => {}
            }
        });
    }

    // Every 3 days: Enabled ATS board scan
    {
        let st = state;
        let mut rx = shutdown_rx;
        tokio::spawn(async move {
            let mut ticker = interval(Duration::from_secs(THREE_DAYS_SECS));
            ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
            ticker.tick().await;
            loop {
                tokio::select! {
                    _ = ticker.tick() => {
                        for (user_id, user_state) in scheduled_states(&st).await {
                            if let Err(err) = run_ats_scan(&user_state, None).await {
                                tracing::error!(user_id = %user_id, error = %err, "3-day ATS scan failed");
                            }
                        }
                    }
                    _ = rx.changed() => {
                        if *rx.borrow() {
                            break;
                        }
                    }
                }
            }
        });
    }
}

/// Sends any Web Push alerts that are due. Never fails the job that called it.
async fn run_alert_dispatch(state: &AppState) {
    if let Err(err) = crate::alerts::dispatch_due(state).await {
        tracing::warn!(error = %err, "alert dispatch failed");
    }
}

/// Single-user scheduled state (EVO-24).
pub async fn scheduled_states(state: &AppState) -> Vec<(String, AppState)> {
    vec![("owner".to_string(), state.clone())]
}

/// Runs one Apple Mail IMAP sync (+ deterministic linking) and records it in `sync_runs`.
/// Returns 409 `MAIL_NOT_CONFIGURED` if IMAP is unconfigured or 409 `SYNC_IN_PROGRESS` if locked.
pub async fn run_mail_sync(state: &AppState) -> Result<SyncRunRecord, AppError> {
    if !state.imap().is_configured() {
        return Err(AppError::ConflictCode(
            "MAIL_NOT_CONFIGURED",
            "Configure Apple Mail (IMAP) in .env first".into(),
        ));
    }
    let Ok(_guard) = state.mail_sync_lock.try_lock() else {
        return Err(AppError::ConflictCode(
            "SYNC_IN_PROGRESS",
            "a mail sync is already running".into(),
        ));
    };

    let run_id = new_id();
    sqlx::query(
        "INSERT INTO sync_runs (id, run_type, status, started_at) VALUES (?1, 'mail_sync', 'running', ?2)",
    )
    .bind(&run_id)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;

    let outcome: Result<i64, AppError> = async {
        let count = crate::sync::imap::sync_threads(state).await?;
        crate::sync::link::relink_all(&state.pool).await?;
        Ok(count)
    }
    .await;

    match outcome {
        Ok(mail_count) => {
            let meta = serde_json::json!({
                "mail_threads": mail_count
            })
            .to_string();
            sqlx::query(
                "UPDATE sync_runs SET status = 'succeeded', items_fetched = ?1, meta_json = ?2, finished_at = ?3 WHERE id = ?4",
            )
            .bind(mail_count)
            .bind(meta)
            .bind(now_iso())
            .bind(&run_id)
            .execute(&state.pool)
            .await?;
        }
        Err(err) => {
            sqlx::query(
                "UPDATE sync_runs SET status = 'failed', error_message = ?1, finished_at = ?2 WHERE id = ?3",
            )
            .bind(err.to_string())
            .bind(now_iso())
            .bind(&run_id)
            .execute(&state.pool)
            .await?;
            tracing::warn!(error = %err, "IMAP mail sync failed");
        }
    }

    let run = sqlx::query_as::<_, SyncRunRecord>(
        r#"
        SELECT id, run_type, status, items_fetched, items_ingested, items_filtered,
               items_errored, meta_json, error_message, started_at, finished_at
        FROM sync_runs WHERE id = ?1
        "#,
    )
    .bind(&run_id)
    .fetch_one(&state.pool)
    .await?;
    Ok(run)
}

/// Runs one Google sync (legacy no-op until EVO-27b teardown) and records it in
/// `sync_runs`. Returns 409 `SYNC_IN_PROGRESS` if another sync holds the lock.
pub async fn run_google_sync(state: &AppState) -> Result<SyncRunRecord, AppError> {
    let Ok(_guard) = state.sync_lock.try_lock() else {
        return Err(AppError::ConflictCode(
            "SYNC_IN_PROGRESS",
            "a Google sync is already running".into(),
        ));
    };

    let run_id = new_id();
    sqlx::query(
        "INSERT INTO sync_runs (id, run_type, status, started_at) VALUES (?1, 'gmail_sync', 'running', ?2)",
    )
    .bind(&run_id)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;

    match state.sync_google_workspace().await {
        Ok((gmail_count, cal_count)) => {
            let meta = serde_json::json!({
                "gmail_threads": gmail_count,
                "calendar_events": cal_count
            })
            .to_string();
            sqlx::query(
                "UPDATE sync_runs SET status = 'succeeded', items_fetched = ?1, meta_json = ?2, finished_at = ?3 WHERE id = ?4",
            )
            .bind(gmail_count + cal_count)
            .bind(meta)
            .bind(now_iso())
            .bind(&run_id)
            .execute(&state.pool)
            .await?;
        }
        Err(err) => {
            sqlx::query(
                "UPDATE sync_runs SET status = 'failed', error_message = ?1, finished_at = ?2 WHERE id = ?3",
            )
            .bind(err.to_string())
            .bind(now_iso())
            .bind(&run_id)
            .execute(&state.pool)
            .await?;
            tracing::warn!(error = %err, "google workspace sync failed");
        }
    }

    let run = sqlx::query_as::<_, SyncRunRecord>(
        r#"
        SELECT id, run_type, status, items_fetched, items_ingested, items_filtered,
               items_errored, meta_json, error_message, started_at, finished_at
        FROM sync_runs WHERE id = ?1
        "#,
    )
    .bind(&run_id)
    .fetch_one(&state.pool)
    .await?;
    Ok(run)
}

/// Hourly triage scoring of pending jobs on the local model (skipped when AI
/// is off). When the model is down or busy the run ends `partial` and the
/// jobs stay `pending_scoring` for the next hour.
pub async fn run_hourly_scoring(state: &AppState) -> Result<(), AppError> {
    if !state.ai.is_enabled() {
        tracing::warn!("local AI not configured; skipping hourly tier-1 scoring");
        return Ok(());
    }

    let score_run_id = new_id();
    sqlx::query(
        "INSERT INTO sync_runs (id, run_type, status, started_at) VALUES (?1, 'tier1_score', 'running', ?2)",
    )
    .bind(&score_run_id)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;

    match state.score_pending_batch(10, crate::ai::Wait::Batch).await {
        Ok(outcome) => {
            let (status, note) = if outcome.queued {
                (
                    "partial",
                    Some("local AI unavailable or busy; the rest waits for the next run"),
                )
            } else {
                ("succeeded", None)
            };
            sqlx::query(
                "UPDATE sync_runs SET status = ?4, items_fetched = ?1, items_ingested = ?1, finished_at = ?2, error_message = ?5 WHERE id = ?3",
            )
            .bind(outcome.scored as i64)
            .bind(now_iso())
            .bind(&score_run_id)
            .bind(status)
            .bind(note)
            .execute(&state.pool)
            .await?;
        }
        Err(err) => {
            sqlx::query(
                "UPDATE sync_runs SET status = 'failed', error_message = ?1, finished_at = ?2 WHERE id = ?3",
            )
            .bind(err.to_string())
            .bind(now_iso())
            .bind(&score_run_id)
            .execute(&state.pool)
            .await?;
            return Err(err);
        }
    }

    Ok(())
}

pub async fn run_daily_social_scan(state: &AppState) -> Result<(), AppError> {
    let run_id = new_id();
    sqlx::query(
        "INSERT INTO sync_runs (id, run_type, status, started_at) VALUES (?1, 'social_scan', 'running', ?2)",
    )
    .bind(&run_id)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;

    let raw_setting = sqlx::query_scalar::<_, String>(
        "SELECT value_json FROM settings WHERE key = 'reddit_feeds'",
    )
    .fetch_optional(&state.pool)
    .await?;

    let feeds: Vec<RedditFeedConfig> = match raw_setting {
        Some(json) => serde_json::from_str(&json).unwrap_or_default(),
        None => Vec::new(),
    };

    let mut fetched = 0_i64;
    let mut ingested = 0_i64;
    let mut errored = 0_i64;

    for feed in feeds {
        match state.scanner.fetch_reddit_rss(&feed.url, &feed.label).await {
            Ok(jobs) => {
                fetched += jobs.len() as i64;
                let res = state.ingest_scanned_jobs(&jobs, None).await?;
                ingested += res.ingested;
            }
            Err(err) => {
                errored += 1;
                tracing::warn!(feed = %feed.label, error = %err, "reddit rss fetch failed");
            }
        }
    }

    let status = if errored == 0 {
        "succeeded"
    } else if ingested > 0 {
        "partial"
    } else {
        "failed"
    };

    sqlx::query(
        "UPDATE sync_runs SET status = ?1, items_fetched = ?2, items_ingested = ?3, items_errored = ?4, finished_at = ?5 WHERE id = ?6",
    )
    .bind(status)
    .bind(fetched)
    .bind(ingested)
    .bind(errored)
    .bind(now_iso())
    .bind(&run_id)
    .execute(&state.pool)
    .await?;

    Ok(())
}
