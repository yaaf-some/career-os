//! Alert preferences, device registrations and Web Push dispatch (IMAP / alerts).
//!
//! Every send first claims `('web_push', event_key)` in `alert_deliveries`
//! with `INSERT OR IGNORE` and sends only when it inserted the row, so
//! overlapping ticks and restarts never notify twice. Payloads carry company,
//! role and an action prompt, never posting text or mail bodies.

use chrono::{DateTime, Duration, Timelike, Utc};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use utoipa::ToSchema;

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    integrations::web_push::{PushOutcome, PushPayload, PushTarget, WebPushClient},
    state::AppState,
};

pub const PREFERENCES_KEY: &str = "alert_preferences";
/// A device is dropped after this many failures in a row.
const MAX_FAILURES: i64 = 5;
/// Pushes only for things this recent, so turning alerts on never floods.
const FRESH_HOURS: i64 = 48;
const INTERVIEW_LEAD_MINUTES: i64 = 60;
/// A job must have been found this recently to alert as a new match.
pub const MATCH_MAX_AGE_DAYS: i64 = 7;
/// At most this many pushes per kind per run.
const PER_KIND_LIMIT: i64 = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct QuietHours {
    /// Hour of day in UTC, 0..=23, when pushes pause.
    pub start_hour: u8,
    /// Hour of day in UTC, 0..=23, when they resume. May be below `start_hour`.
    pub end_hour: u8,
}

impl QuietHours {
    fn contains(self, hour: u32) -> bool {
        let (start, end) = (u32::from(self.start_hour), u32::from(self.end_hour));
        match start.cmp(&end) {
            std::cmp::Ordering::Equal => false,
            std::cmp::Ordering::Less => (start..end).contains(&hour),
            std::cmp::Ordering::Greater => hour >= start || hour < end,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct AlertPreferences {
    pub replies: bool,
    pub interviews: bool,
    pub followups: bool,
    pub high_fit: bool,
    /// A scored job needs at least this score (0..=100) to alert.
    pub high_fit_min_score: u8,
    pub quiet_hours_utc: Option<QuietHours>,
}

impl Default for AlertPreferences {
    fn default() -> Self {
        Self {
            replies: true,
            interviews: true,
            followups: true,
            high_fit: true,
            high_fit_min_score: 80,
            quiet_hours_utc: None,
        }
    }
}

impl AlertPreferences {
    pub fn validate(&self) -> Result<(), AppError> {
        if self.high_fit_min_score > 100 {
            return Err(AppError::BadRequest(
                "highFitMinScore must be between 0 and 100".into(),
            ));
        }
        if let Some(q) = self.quiet_hours_utc {
            if q.start_hour > 23 || q.end_hour > 23 {
                return Err(AppError::BadRequest(
                    "quiet hours must be hours of the day, 0 to 23".into(),
                ));
            }
        }
        Ok(())
    }
}

pub async fn load_preferences(pool: &SqlitePool) -> Result<AlertPreferences, AppError> {
    let raw: Option<String> = sqlx::query_scalar("SELECT value_json FROM settings WHERE key = ?1")
        .bind(PREFERENCES_KEY)
        .fetch_optional(pool)
        .await?;
    // A value that no longer parses falls back to the defaults.
    Ok(raw
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default())
}

pub async fn save_preferences(
    pool: &SqlitePool,
    preferences: &AlertPreferences,
) -> Result<(), AppError> {
    preferences.validate()?;
    let json = serde_json::to_string(preferences)
        .map_err(|e| AppError::BadRequest(format!("invalid preferences: {e}")))?;
    sqlx::query(
        "INSERT INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3) \
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, \
         updated_at = excluded.updated_at",
    )
    .bind(PREFERENCES_KEY)
    .bind(json)
    .bind(now_iso())
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn list_targets(pool: &SqlitePool) -> Result<Vec<PushTarget>, AppError> {
    Ok(sqlx::query_as::<_, PushTarget>(
        "SELECT id, endpoint, p256dh, auth FROM push_subscriptions ORDER BY created_at",
    )
    .fetch_all(pool)
    .await?)
}

/// Totals of one push round, for the test button and the logs.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PushSummary {
    pub delivered: u32,
    /// Devices the push service said are gone; their registration was deleted.
    pub pruned: u32,
    pub failed: u32,
}

/// Sends `payload` to every registered device and updates their health.
pub async fn push_to_all(
    state: &AppState,
    client: &WebPushClient,
    payload: &PushPayload,
) -> Result<PushSummary, AppError> {
    let mut summary = PushSummary::default();
    for target in list_targets(&state.pool).await? {
        match client.send(&target, payload).await {
            PushOutcome::Delivered => {
                summary.delivered += 1;
                sqlx::query(
                    "UPDATE push_subscriptions SET failure_count = 0, last_used_at = ?1 WHERE id = ?2",
                )
                .bind(now_iso())
                .bind(&target.id)
                .execute(&state.pool)
                .await?;
            }
            PushOutcome::Gone => {
                summary.pruned += 1;
                sqlx::query("DELETE FROM push_subscriptions WHERE id = ?1")
                    .bind(&target.id)
                    .execute(&state.pool)
                    .await?;
            }
            PushOutcome::Failed(reason) => {
                summary.failed += 1;
                tracing::warn!(reason, "web push failed");
                sqlx::query(
                    "UPDATE push_subscriptions SET failure_count = failure_count + 1 WHERE id = ?1",
                )
                .bind(&target.id)
                .execute(&state.pool)
                .await?;
                sqlx::query("DELETE FROM push_subscriptions WHERE id = ?1 AND failure_count >= ?2")
                    .bind(&target.id)
                    .bind(MAX_FAILURES)
                    .execute(&state.pool)
                    .await?;
            }
        }
    }
    Ok(summary)
}

/// Claims `event_key` and pushes it once. Returns whether anything was sent.
async fn push_once(
    state: &AppState,
    client: &WebPushClient,
    event_key: &str,
    payload: &PushPayload,
) -> Result<bool, AppError> {
    let claimed = sqlx::query(
        "INSERT OR IGNORE INTO alert_deliveries (id, channel, event_key) VALUES (?1, 'web_push', ?2)",
    )
    .bind(new_id())
    .bind(event_key)
    .execute(&state.pool)
    .await?
    .rows_affected()
        == 1;
    if !claimed {
        return Ok(false);
    }
    let summary = push_to_all(state, client, payload).await?;
    if summary.delivered == 0 {
        // Nobody got it: release the claim so a later run tries again.
        sqlx::query("DELETE FROM alert_deliveries WHERE channel = 'web_push' AND event_key = ?1")
            .bind(event_key)
            .execute(&state.pool)
            .await?;
        return Ok(false);
    }
    Ok(true)
}

#[derive(sqlx::FromRow)]
struct ReplyRow {
    id: String,
    last_message_at: Option<String>,
    job_id: String,
    company: String,
    title: String,
}

#[derive(sqlx::FromRow)]
struct EventRow {
    id: String,
    job_id: Option<String>,
    title: String,
    company: Option<String>,
}

#[derive(sqlx::FromRow)]
struct FollowupRow {
    job_id: String,
    next_followup_at: String,
    company: String,
    title: String,
}

#[derive(sqlx::FromRow)]
struct MatchRow {
    id: String,
    company: String,
    title: String,
}

fn stamp(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn job_url(job_id: &str, tab: &str) -> String {
    format!("/jobs/{job_id}?tab={tab}")
}

/// Pushes whatever is due and not yet sent. Safe to call as often as you like.
/// Returns how many pushes went out.
pub async fn dispatch_due(state: &AppState) -> Result<u32, AppError> {
    dispatch_due_at(state, Utc::now()).await
}

pub async fn dispatch_due_at(state: &AppState, now: DateTime<Utc>) -> Result<u32, AppError> {
    let push_client = state.push();
    let Some(client) = push_client.as_ref() else {
        return Ok(0);
    };
    let prefs = load_preferences(&state.pool).await?;
    if prefs
        .quiet_hours_utc
        .is_some_and(|quiet| quiet.contains(now.hour()))
    {
        return Ok(0);
    }
    let subscribed: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM push_subscriptions")
        .fetch_one(&state.pool)
        .await?;
    if subscribed == 0 {
        return Ok(0);
    }

    let fresh_after = stamp(now - Duration::hours(FRESH_HOURS));
    let now_s = stamp(now);
    let mut sent = 0;

    if prefs.replies {
        let rows = sqlx::query_as::<_, ReplyRow>(
            "SELECT t.id, t.last_message_at, a.job_id, j.company, j.title \
             FROM mail_threads t \
             JOIN applications a ON a.id = t.application_id \
             JOIN jobs j ON j.id = a.job_id \
             WHERE t.needs_reply = 1 AND t.last_message_at >= ?1 \
             ORDER BY t.last_message_at DESC LIMIT ?2",
        )
        .bind(&fresh_after)
        .bind(PER_KIND_LIMIT)
        .fetch_all(&state.pool)
        .await?;
        for row in rows {
            let key = format!(
                "reply:{}:{}",
                row.id,
                row.last_message_at.as_deref().unwrap_or_default()
            );
            let payload = PushPayload::new(
                "Reply needed",
                &format!("{} · {}", row.company, row.title),
                &job_url(&row.job_id, "activity"),
            );
            sent += u32::from(push_once(state, client, &key, &payload).await?);
        }
    }

    if prefs.interviews {
        let rows = sqlx::query_as::<_, EventRow>(
            "SELECT e.id, a.job_id, e.title, j.company \
             FROM calendar_events e \
             LEFT JOIN applications a ON a.id = e.application_id \
             LEFT JOIN jobs j ON j.id = a.job_id \
             WHERE e.kind = 'interview' AND e.starts_at >= ?1 AND e.starts_at <= ?2 \
             ORDER BY e.starts_at LIMIT ?3",
        )
        .bind(&now_s)
        .bind(stamp(now + Duration::minutes(INTERVIEW_LEAD_MINUTES)))
        .bind(PER_KIND_LIMIT)
        .fetch_all(&state.pool)
        .await?;
        for row in rows {
            let key = format!("interview:{}:1h", row.id);
            let what = row.company.unwrap_or(row.title);
            let url = row
                .job_id
                .as_deref()
                .map_or_else(|| "/".to_string(), |id| job_url(id, "activity"));
            let payload = PushPayload::new("Interview within the hour", &what, &url);
            sent += u32::from(push_once(state, client, &key, &payload).await?);
        }
    }

    if prefs.followups {
        let rows = sqlx::query_as::<_, FollowupRow>(
            "SELECT a.job_id, a.next_followup_at, j.company, j.title \
             FROM applications a JOIN jobs j ON j.id = a.job_id \
             WHERE a.next_followup_at IS NOT NULL AND a.stage != 'closed' \
               AND a.next_followup_at <= ?1 AND a.next_followup_at >= ?2 \
             ORDER BY a.next_followup_at LIMIT ?3",
        )
        .bind(&now_s)
        .bind(&fresh_after)
        .bind(PER_KIND_LIMIT)
        .fetch_all(&state.pool)
        .await?;
        for row in rows {
            let due_day = row.next_followup_at.get(..10).unwrap_or_default();
            let key = format!("followup:{}:{due_day}", row.job_id);
            let payload = PushPayload::new(
                "Follow-up due",
                &format!("{} · {}", row.company, row.title),
                &job_url(&row.job_id, "activity"),
            );
            sent += u32::from(push_once(state, client, &key, &payload).await?);
        }
    }

    if prefs.high_fit {
        let rows = sqlx::query_as::<_, MatchRow>(
            "SELECT id, company, title FROM jobs \
             WHERE triage_status = 'pending_triage' AND tier1_score >= ?1 AND updated_at >= ?2 \
               AND created_at >= ?3 \
             ORDER BY tier1_score DESC LIMIT ?4",
        )
        .bind(f64::from(prefs.high_fit_min_score))
        .bind(&fresh_after)
        // A bulk rescore or edit touches `updated_at` on old jobs; only recent finds alert.
        .bind(stamp(now - Duration::days(MATCH_MAX_AGE_DAYS)))
        .bind(PER_KIND_LIMIT)
        .fetch_all(&state.pool)
        .await?;
        for row in rows {
            let key = format!("highfit:{}", row.id);
            let payload = PushPayload::new(
                "New high-fit match",
                &format!("{} · {}", row.company, row.title),
                &job_url(&row.id, "overview"),
            );
            sent += u32::from(push_once(state, client, &key, &payload).await?);
        }
    }

    if sent > 0 {
        tracing::info!(sent, "web push alerts sent");
    }
    Ok(sent)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::AppConfig,
        db::init_pool,
        integrations::web_push::tests::{browser_keys, mock_push_service, vapid_config},
    };

    async fn state_with_push() -> (
        AppState,
        std::sync::Arc<std::sync::Mutex<crate::integrations::web_push::tests::Received>>,
    ) {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let config = AppConfig {
            scheduler_enabled: false,
            web_push: vapid_config(),
            ..Default::default()
        };
        let state = AppState::for_test(pool, config.clone(), Arc::new(MockAiProvider));
        state
            .live
            .update(|set| set.push = WebPushClient::loopback(&config.web_push));
        let (endpoint, received) = mock_push_service(201).await;
        add_device(&state, &endpoint).await;
        (state, received)
    }

    async fn add_device(state: &AppState, endpoint: &str) {
        let (p256dh, auth) = browser_keys();
        sqlx::query(
            "INSERT INTO push_subscriptions (id, endpoint, p256dh, auth) VALUES (?1, ?2, ?3, ?4)",
        )
        .bind(new_id())
        .bind(endpoint)
        .bind(p256dh)
        .bind(auth)
        .execute(&state.pool)
        .await
        .unwrap();
    }

    async fn seed(state: &AppState, now: DateTime<Utc>) {
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, tier1_score, updated_at) VALUES \
             ('j-hi','k1','https://jobs.example/1','Example Co','Platform Engineer','manual','pending_triage',92,?1), \
             ('j-lo','k2','https://jobs.example/2','Other Co','Support','manual','pending_triage',40,?1), \
             ('j-app','k3','https://jobs.example/3','Applied Co','SRE','manual','shortlisted',NULL,?1)",
        )
        .bind(stamp(now))
        .execute(&state.pool)
        .await
        .unwrap();
        // Found a month ago, then rescored today: not a new match.
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, tier1_score, created_at, updated_at) \
             VALUES ('j-old','k4','https://jobs.example/4','Old Co','Infra','manual','pending_triage',99,?1,?2)",
        )
        .bind(stamp(now - Duration::days(30)))
        .bind(stamp(now))
        .execute(&state.pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO applications (id, job_id, stage, next_followup_at) VALUES \
             ('app-1','j-app','applied',?1)",
        )
        .bind(stamp(now - Duration::hours(2)))
        .execute(&state.pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO mail_threads (id, thread_id, application_id, needs_reply, last_message_at, provider) \
             VALUES ('t-1','mid-1','app-1',1,?1,'imap')",
        )
        .bind(stamp(now - Duration::hours(1)))
        .execute(&state.pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO calendar_events (id, gcal_event_id, application_id, kind, title, starts_at, ends_at) VALUES \
             ('ev-1','g-ev-1','app-1','interview','Interview',?1,?2), \
             ('ev-2','g-ev-2','app-1','interview','Too far',?3,?3)",
        )
        .bind(stamp(now + Duration::minutes(30)))
        .bind(stamp(now + Duration::minutes(75)))
        .bind(stamp(now + Duration::hours(5)))
        .execute(&state.pool)
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn dispatches_each_due_alert_exactly_once() {
        let (state, received) = state_with_push().await;
        let now = Utc::now();
        seed(&state, now).await;

        // reply + interview + follow-up + high-fit match
        assert_eq!(dispatch_due_at(&state, now).await.unwrap(), 4);
        assert_eq!(received.lock().unwrap().requests.len(), 4);
        // A second run, as after a restart or an overlapping tick, sends nothing.
        assert_eq!(dispatch_due_at(&state, now).await.unwrap(), 0);
        assert_eq!(received.lock().unwrap().requests.len(), 4);

        let keys: Vec<String> =
            sqlx::query_scalar("SELECT event_key FROM alert_deliveries ORDER BY event_key")
                .fetch_all(&state.pool)
                .await
                .unwrap();
        assert!(keys.iter().any(|k| k.starts_with("reply:t-1:")));
        assert!(keys.contains(&"interview:ev-1:1h".to_string()));
        assert!(keys.contains(&"highfit:j-hi".to_string()));
        assert!(!keys.contains(&"highfit:j-old".to_string()));
        assert!(keys.iter().any(|k| k.starts_with("followup:j-app:")));
    }

    #[tokio::test]
    async fn preferences_and_quiet_hours_gate_dispatch() {
        let (state, received) = state_with_push().await;
        let now = Utc::now();
        seed(&state, now).await;

        let quiet = QuietHours {
            start_hour: now.hour() as u8,
            end_hour: ((now.hour() + 2) % 24) as u8,
        };
        save_preferences(
            &state.pool,
            &AlertPreferences {
                quiet_hours_utc: Some(quiet),
                ..AlertPreferences::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(dispatch_due_at(&state, now).await.unwrap(), 0);

        save_preferences(
            &state.pool,
            &AlertPreferences {
                replies: false,
                interviews: false,
                followups: false,
                high_fit_min_score: 95,
                ..AlertPreferences::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(dispatch_due_at(&state, now).await.unwrap(), 0);
        assert!(received.lock().unwrap().requests.is_empty());

        save_preferences(
            &state.pool,
            &AlertPreferences {
                replies: false,
                interviews: false,
                followups: false,
                ..AlertPreferences::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(dispatch_due_at(&state, now).await.unwrap(), 1);
    }

    #[tokio::test]
    async fn a_gone_device_is_deleted_and_the_alert_is_retried() {
        let (state, _) = state_with_push().await;
        let now = Utc::now();
        seed(&state, now).await;
        let (gone, _) = mock_push_service(410).await;
        sqlx::query("DELETE FROM push_subscriptions")
            .execute(&state.pool)
            .await
            .unwrap();
        add_device(&state, &gone).await;

        assert_eq!(dispatch_due_at(&state, now).await.unwrap(), 0);
        let (devices, claims): (i64, i64) = sqlx::query_as(
            "SELECT (SELECT COUNT(*) FROM push_subscriptions), (SELECT COUNT(*) FROM alert_deliveries)",
        )
        .fetch_one(&state.pool)
        .await
        .unwrap();
        // The dead registration is gone; nothing was delivered, so nothing is
        // marked as sent.
        assert_eq!((devices, claims), (0, 0));
    }

    #[tokio::test]
    async fn repeated_failures_prune_a_device_after_five() {
        let (state, _) = state_with_push().await;
        let (down, _) = mock_push_service(503).await;
        sqlx::query("DELETE FROM push_subscriptions")
            .execute(&state.pool)
            .await
            .unwrap();
        add_device(&state, &down).await;
        let client = state.push().unwrap();
        let payload = PushPayload::new("t", "b", "/");
        for round in 1..=MAX_FAILURES {
            let summary = push_to_all(&state, &client, &payload).await.unwrap();
            assert_eq!(summary.failed, 1, "round {round}");
        }
        let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM push_subscriptions")
            .fetch_one(&state.pool)
            .await
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn quiet_hours_wrap_midnight() {
        let night = QuietHours {
            start_hour: 22,
            end_hour: 7,
        };
        assert!(
            night.contains(23) && night.contains(3) && !night.contains(7) && !night.contains(12)
        );
        let day = QuietHours {
            start_hour: 9,
            end_hour: 17,
        };
        assert!(day.contains(9) && !day.contains(17));
        assert!(!QuietHours {
            start_hour: 5,
            end_hour: 5
        }
        .contains(5));
    }

    #[test]
    fn preferences_validate_ranges() {
        assert!(AlertPreferences::default().validate().is_ok());
        assert!(AlertPreferences {
            high_fit_min_score: 101,
            ..Default::default()
        }
        .validate()
        .is_err());
        assert!(AlertPreferences {
            quiet_hours_utc: Some(QuietHours {
                start_hour: 24,
                end_hour: 1
            }),
            ..Default::default()
        }
        .validate()
        .is_err());
    }
}
