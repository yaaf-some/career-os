//! Builds and sends the owner-only morning digest (IMAP / alerts, tier 3).
//!
//! Once per UTC day, at `SMTP_DIGEST_UTC`, the digest claims
//! `('smtp_digest', 'digest:YYYY-MM-DD')` in `alert_deliveries` before it
//! builds anything, so restarts and overlapping ticks never send it twice.
//! A quiet morning sends nothing unless `SMTP_DIGEST_SEND_EMPTY=true`.

use chrono::{DateTime, Duration, Timelike, Utc};
use sqlx::SqlitePool;

use crate::{
    alerts::load_preferences,
    db::{new_id, now_iso},
    error::AppError,
    integrations::smtp::{DigestLine, MorningDigest},
    state::AppState,
};

const LIMIT: i64 = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DigestRun {
    Sent,
    /// Nothing to report and `SMTP_DIGEST_SEND_EMPTY` is off.
    Empty,
    /// Today's digest was already handled.
    AlreadyDone,
}

#[derive(sqlx::FromRow)]
struct LabelRow {
    company: Option<String>,
    title: String,
    extra: Option<String>,
}

impl LabelRow {
    fn line(&self, detail: impl FnOnce(&str) -> String) -> DigestLine {
        let label = match &self.company {
            Some(company) => format!("{company} · {}", self.title),
            None => self.title.clone(),
        };
        DigestLine::new(&label, &detail(self.extra.as_deref().unwrap_or_default()))
    }
}

fn stamp(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub async fn build_digest(
    pool: &SqlitePool,
    now: DateTime<Utc>,
) -> Result<MorningDigest, AppError> {
    let prefs = load_preferences(pool).await?;
    let now_s = stamp(now);

    let replies = sqlx::query_as::<_, LabelRow>(
        "SELECT j.company AS company, j.title AS title, NULL AS extra \
         FROM mail_threads t \
         JOIN applications a ON a.id = t.application_id \
         JOIN jobs j ON j.id = a.job_id \
         WHERE t.needs_reply = 1 ORDER BY t.last_message_at DESC LIMIT ?1",
    )
    .bind(LIMIT + 1)
    .fetch_all(pool)
    .await?;

    let events = sqlx::query_as::<_, LabelRow>(
        "SELECT j.company AS company, e.title AS title, \
                e.kind || ' ' || substr(e.starts_at, 12, 5) || ' UTC' AS extra \
         FROM calendar_events e \
         LEFT JOIN applications a ON a.id = e.application_id \
         LEFT JOIN jobs j ON j.id = a.job_id \
         WHERE e.kind != 'followup' AND e.starts_at >= ?1 AND e.starts_at < ?2 \
         ORDER BY e.starts_at LIMIT ?3",
    )
    .bind(&now_s)
    .bind(stamp(now + Duration::hours(24)))
    .bind(LIMIT + 1)
    .fetch_all(pool)
    .await?;

    let followups = sqlx::query_as::<_, LabelRow>(
        "SELECT j.company AS company, j.title AS title, substr(a.next_followup_at, 1, 10) AS extra \
         FROM applications a JOIN jobs j ON j.id = a.job_id \
         WHERE a.next_followup_at IS NOT NULL AND a.stage != 'closed' \
           AND a.next_followup_at < ?1 AND a.next_followup_at >= ?2 \
         ORDER BY a.next_followup_at LIMIT ?3",
    )
    .bind(stamp(now + Duration::hours(24)))
    .bind(stamp(now - Duration::days(14)))
    .bind(LIMIT + 1)
    .fetch_all(pool)
    .await?;

    let matches =
        if prefs.high_fit {
            sqlx::query_as::<_, LabelRow>(
            "SELECT company, title, CAST(CAST(tier1_score AS INTEGER) AS TEXT) AS extra FROM jobs \
             WHERE triage_status = 'pending_triage' AND tier1_score >= ?1 AND updated_at >= ?2 \
               AND created_at >= ?3 \
             ORDER BY tier1_score DESC LIMIT ?4",
        )
        .bind(f64::from(prefs.high_fit_min_score))
        .bind(stamp(now - Duration::hours(36)))
        .bind(stamp(now - Duration::days(crate::alerts::MATCH_MAX_AGE_DAYS)))
        .bind(LIMIT + 1)
        .fetch_all(pool)
        .await?
        } else {
            Vec::new()
        };

    let lines = |rows: Vec<LabelRow>, detail: &dyn Fn(&str) -> String| -> Vec<DigestLine> {
        rows.iter().map(|row| row.line(detail)).collect()
    };
    Ok(MorningDigest {
        date: now.format("%Y-%m-%d").to_string(),
        replies: lines(replies, &|_| String::new()),
        events: lines(events, &|extra| extra.to_string()),
        followups: lines(followups, &|extra| format!("due {extra}")),
        matches: lines(matches, &|extra| format!("score {extra}")),
    })
}

/// True from `SMTP_DIGEST_UTC` until midnight UTC.
pub fn is_due(now: DateTime<Utc>, digest_utc_minute: u16) -> bool {
    now.hour() * 60 + now.minute() >= u32::from(digest_utc_minute)
}

/// Handles today's digest once: claim, build, send, record.
pub async fn run_daily_digest(state: &AppState, now: DateTime<Utc>) -> Result<DigestRun, AppError> {
    let smtp_client = state.smtp();
    let Some(client) = smtp_client.as_ref() else {
        return Err(AppError::ConflictCode(
            "SMTP_NOT_CONFIGURED",
            "Set SMTP_HOST, SMTP_FROM and SMTP_TO in .env first".into(),
        ));
    };
    let key = format!("digest:{}", now.format("%Y-%m-%d"));
    let claimed = sqlx::query(
        "INSERT OR IGNORE INTO alert_deliveries (id, channel, event_key) VALUES (?1, 'smtp_digest', ?2)",
    )
    .bind(new_id())
    .bind(&key)
    .execute(&state.pool)
    .await?
    .rows_affected()
        == 1;
    if !claimed {
        return Ok(DigestRun::AlreadyDone);
    }

    let release = || async {
        sqlx::query("DELETE FROM alert_deliveries WHERE channel = 'smtp_digest' AND event_key = ?1")
            .bind(&key)
            .execute(&state.pool)
            .await
    };
    let digest = match build_digest(&state.pool, now).await {
        Ok(digest) => digest,
        Err(err) => {
            release().await?;
            return Err(err);
        }
    };
    if digest.is_empty() && !state.integrations().smtp_cfg.send_empty {
        return Ok(DigestRun::Empty);
    }

    let run_id = new_id();
    sqlx::query(
        "INSERT INTO sync_runs (id, run_type, status, started_at) VALUES (?1, 'digest_send', 'running', ?2)",
    )
    .bind(&run_id)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;
    let lines = (digest.replies.len()
        + digest.events.len()
        + digest.followups.len()
        + digest.matches.len()) as i64;

    match client.send_digest(&digest).await {
        Ok(()) => {
            sqlx::query(
                "UPDATE sync_runs SET status = 'succeeded', items_fetched = ?1, finished_at = ?2 WHERE id = ?3",
            )
            .bind(lines)
            .bind(now_iso())
            .bind(&run_id)
            .execute(&state.pool)
            .await?;
            Ok(DigestRun::Sent)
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
            // Not sent, so not claimed: a later attempt today may try again.
            release().await?;
            Err(err)
        }
    }
}

/// Sends today's digest now, whatever the clock and the dedup say. Backs the
/// Settings test button; still goes only to `SMTP_TO`.
pub async fn send_test_digest(state: &AppState) -> Result<MorningDigest, AppError> {
    let smtp_client = state.smtp();
    let Some(client) = smtp_client.as_ref() else {
        return Err(AppError::ConflictCode(
            "SMTP_NOT_CONFIGURED",
            "Set SMTP_HOST, SMTP_FROM and SMTP_TO in .env first".into(),
        ));
    };
    let digest = build_digest(&state.pool, Utc::now()).await?;
    client.send_digest(&digest).await?;
    Ok(digest)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use lettre::transport::stub::AsyncStubTransport;

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::{AppConfig, SmtpConfig},
        db::init_pool,
        integrations::smtp::SmtpDigestClient,
    };

    async fn state(send_empty: bool) -> (AppState, AsyncStubTransport) {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let config = AppConfig {
            scheduler_enabled: false,
            smtp: SmtpConfig {
                send_empty,
                ..Default::default()
            },
            ..Default::default()
        };
        let state = AppState::for_test(pool, config, Arc::new(MockAiProvider));
        let stub = AsyncStubTransport::new_ok();
        state.live.update(|set| {
            set.smtp = Some(SmtpDigestClient::stub(
                "career-os@example.com",
                "you@example.com",
                stub.clone(),
            ))
        });
        (state, stub)
    }

    async fn seed(state: &AppState, now: DateTime<Utc>) {
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, tier1_score, updated_at) VALUES \
             ('j-hi','k1','https://jobs.example/1','Example Co','Platform Engineer','manual','pending_triage',91.4,?1), \
             ('j-app','k3','https://jobs.example/3','Applied Co','SRE','manual','shortlisted',NULL,?1)",
        )
        .bind(stamp(now))
        .execute(&state.pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO applications (id, job_id, stage, next_followup_at) VALUES ('app-1','j-app','applied',?1)",
        )
        .bind(stamp(now - Duration::hours(3)))
        .execute(&state.pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO mail_threads (id, thread_id, application_id, needs_reply, last_message_at, provider, subject, snippet) \
             VALUES ('t-1','m-1','app-1',1,?1,'imap','Secret subject line','Secret email body text')",
        )
        .bind(stamp(now - Duration::hours(1)))
        .execute(&state.pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO calendar_events (id, gcal_event_id, application_id, kind, title, starts_at, ends_at) \
             VALUES ('ev-1','g1','app-1','interview','Panel',?1,?1)",
        )
        .bind(stamp(now + Duration::hours(2)))
        .execute(&state.pool)
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn digest_lists_company_and_role_never_mail_text() {
        let (state, _) = state(false).await;
        let now = Utc::now();
        seed(&state, now).await;
        let digest = build_digest(&state.pool, now).await.unwrap();
        assert_eq!(digest.replies.len(), 1);
        assert_eq!(digest.events.len(), 1);
        assert_eq!(digest.followups.len(), 1);
        assert_eq!(digest.matches.len(), 1);
        assert_eq!(digest.matches[0].detail, "score 91");
        let text = format!("{}\n{}", digest.subject(), digest.body());
        assert!(text.contains("Applied Co · SRE"));
        assert!(!text.contains("Secret"));
    }

    #[tokio::test]
    async fn the_digest_is_sent_once_per_utc_day_to_the_owner_only() {
        let (state, stub) = state(false).await;
        let now = Utc::now();
        seed(&state, now).await;

        assert_eq!(
            run_daily_digest(&state, now).await.unwrap(),
            DigestRun::Sent
        );
        assert_eq!(
            run_daily_digest(&state, now).await.unwrap(),
            DigestRun::AlreadyDone
        );
        assert_eq!(
            run_daily_digest(&state, now + Duration::minutes(1))
                .await
                .unwrap(),
            DigestRun::AlreadyDone
        );

        let sent = stub.messages().await;
        assert_eq!(sent.len(), 1);
        let to: Vec<String> = sent[0].0.to().iter().map(ToString::to_string).collect();
        assert_eq!(to, vec!["you@example.com"]);

        let runs: Vec<(String, String)> =
            sqlx::query_as("SELECT run_type, status FROM sync_runs WHERE run_type = 'digest_send'")
                .fetch_all(&state.pool)
                .await
                .unwrap();
        assert_eq!(runs, vec![("digest_send".into(), "succeeded".into())]);
        let key: String = sqlx::query_scalar(
            "SELECT event_key FROM alert_deliveries WHERE channel = 'smtp_digest'",
        )
        .fetch_one(&state.pool)
        .await
        .unwrap();
        assert_eq!(key, format!("digest:{}", now.format("%Y-%m-%d")));
    }

    #[tokio::test]
    async fn a_quiet_morning_sends_nothing_unless_asked() {
        let (state, stub) = state(false).await;
        assert_eq!(
            run_daily_digest(&state, Utc::now()).await.unwrap(),
            DigestRun::Empty
        );
        assert!(stub.messages().await.is_empty());

        let (state, stub) = self::state(true).await;
        assert_eq!(
            run_daily_digest(&state, Utc::now()).await.unwrap(),
            DigestRun::Sent
        );
        assert_eq!(stub.messages().await.len(), 1);
    }

    #[tokio::test]
    async fn a_failed_send_is_recorded_and_can_be_retried() {
        let (state, _) = state(true).await;
        state.live.update(|set| {
            set.smtp = Some(SmtpDigestClient::stub(
                "career-os@example.com",
                "you@example.com",
                AsyncStubTransport::new_error(),
            ))
        });
        let now = Utc::now();
        assert!(run_daily_digest(&state, now).await.is_err());
        let (claims, failed): (i64, i64) = sqlx::query_as(
            "SELECT (SELECT COUNT(*) FROM alert_deliveries), \
                    (SELECT COUNT(*) FROM sync_runs WHERE run_type = 'digest_send' AND status = 'failed')",
        )
        .fetch_one(&state.pool)
        .await
        .unwrap();
        assert_eq!((claims, failed), (0, 1));

        let ok = AsyncStubTransport::new_ok();
        state.live.update(|set| {
            set.smtp = Some(SmtpDigestClient::stub(
                "career-os@example.com",
                "you@example.com",
                ok.clone(),
            ))
        });
        assert_eq!(
            run_daily_digest(&state, now).await.unwrap(),
            DigestRun::Sent
        );
        assert_eq!(ok.messages().await.len(), 1);
    }

    #[test]
    fn due_from_the_configured_utc_minute() {
        let at = |h, m| Utc::now().with_hour(h).unwrap().with_minute(m).unwrap();
        assert!(!is_due(at(12, 59), 13 * 60));
        assert!(is_due(at(13, 0), 13 * 60));
        assert!(is_due(at(23, 59), 13 * 60));
    }

    #[tokio::test]
    async fn without_smtp_the_digest_is_a_409() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let state = AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider));
        let err = run_daily_digest(&state, Utc::now()).await.unwrap_err();
        assert_eq!(err.status_and_code().1, "SMTP_NOT_CONFIGURED");
        assert!(send_test_digest(&state).await.is_err());
    }
}
