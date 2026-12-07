//! Today view and manual thread linking (JOB-6).
//! Responses are camelCase; job rows inside them use the API job shape
//! (`JobRecord`), which the web maps with `web/src/api/jobs.ts`.

use crate::state::UserState;
mod followups;
mod momentum;

use axum::{
    extract::{Path, Query},
    Json,
};
use chrono::{DateTime, Duration, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::{IntoParams, ToSchema};

use crate::{
    config::FitMode,
    error::AppError,
    routes::jobs::{rank_column, JobRecord, JOB_COLUMNS},
    state::AppState,
};

#[derive(Debug, Serialize, Deserialize, FromRow, ToSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TodayReplyItem {
    /// Row id in `mail_threads`.
    pub thread_id: String,
    /// Mail thread key (`Message-ID` root or legacy Gmail thread id).
    pub mail_thread_id: String,
    pub provider: String,
    pub job_id: String,
    pub company: String,
    pub role: String,
    pub sender: String,
    pub subject: String,
    pub snippet: String,
    pub received_at: String,
}

#[derive(Debug, Serialize, Deserialize, FromRow, ToSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TodayAgendaItem {
    pub id: String,
    pub job_id: Option<String>,
    pub kind: String,
    pub title: String,
    pub starts_at: String,
    pub ends_at: String,
    pub html_link: Option<String>,
    pub location: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, FromRow, ToSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TodayFollowUpItem {
    pub job_id: String,
    pub company: String,
    pub role: String,
    pub due_at: String,
    pub overdue: bool,
    /// DB stage (`shortlisted|applied|recruiter|interviewing|offer|closed`).
    pub stage: String,
    pub followup_count: i64,
    /// A follow-up reminder made for this job that is at the due time or still
    /// ahead. Done and snooze never change it.
    pub calendar_starts_at: Option<String>,
    pub calendar_link: Option<String>,
}

/// A saved job that has not been applied to.
#[derive(Debug, Serialize, Deserialize, FromRow, ToSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TodayToApplyItem {
    pub job_id: String,
    pub company: String,
    pub role: String,
    pub score: Option<f64>,
}

/// The latest stage change of one application.
#[derive(Debug, Serialize, Deserialize, FromRow, ToSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TodayMoveItem {
    pub job_id: String,
    pub company: String,
    pub role: String,
    pub from_stage: Option<String>,
    pub to_stage: String,
    pub moved_at: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TodayResponse {
    /// UTC calendar date, `YYYY-MM-DD`.
    pub date: String,
    pub unread_replies: Vec<TodayReplyItem>,
    pub agenda: Vec<TodayAgendaItem>,
    /// Open follow-ups due by `dayEnd`, oldest first (at most 30).
    pub follow_ups_due: Vec<TodayFollowUpItem>,
    /// Open follow-ups after `dayEnd` in the next 7 days.
    pub follow_ups_upcoming: Vec<TodayFollowUpItem>,
    /// Best-scored jobs still in triage (API job shape).
    pub top_matches: Vec<JobRecord>,
    /// Jobs in the triage queue, scored or not.
    pub triage_waiting: i64,
    /// Saved, not applied yet, best score first (at most 5).
    pub to_apply: Vec<TodayToApplyItem>,
    pub to_apply_total: i64,
    /// Applications moved in the last 14 days, newest first (at most 8).
    pub recent_moves: Vec<TodayMoveItem>,
}

/// Open follow-ups with `after < due <= until`, for jobs that are not archived.
/// Compared as instants: stored times differ in precision and offset.
async fn follow_ups_between(
    pool: &sqlx::SqlitePool,
    now: &str,
    after: Option<&str>,
    until: &str,
) -> Result<Vec<TodayFollowUpItem>, AppError> {
    // The reminder at the due time wins; otherwise the next one still ahead.
    let reminder = |column: &str| {
        format!(
            "(SELECT e.{column} FROM calendar_events e \
              WHERE e.application_id = a.id AND e.kind = 'followup' \
                AND (julianday(e.starts_at) = julianday(a.next_followup_at) \
                     OR julianday(e.ends_at) >= julianday(?1)) \
              ORDER BY julianday(e.starts_at) = julianday(a.next_followup_at) DESC, \
                       julianday(e.starts_at), e.id LIMIT 1)"
        )
    };
    let sql = format!(
        "SELECT j.id AS job_id, j.company, j.title AS role, a.next_followup_at AS due_at, \
                (julianday(a.next_followup_at) < julianday(?1)) AS overdue, a.stage, \
                a.followup_count, {starts} AS calendar_starts_at, {link} AS calendar_link \
         FROM applications a JOIN jobs j ON j.id = a.job_id \
         WHERE julianday(a.next_followup_at) <= julianday(?3) \
           AND (?2 IS NULL OR julianday(a.next_followup_at) > julianday(?2)) \
           AND a.stage <> 'closed' AND j.archived_at IS NULL \
         ORDER BY julianday(a.next_followup_at), j.id \
         LIMIT 30",
        starts = reminder("starts_at"),
        link = reminder("html_link"),
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(now)
        .bind(after)
        .bind(until)
        .fetch_all(pool)
        .await?)
}

/// `day_end` is when the user's day ends, as an instant: the server doesn't
/// know their time zone.
pub async fn build_today(
    pool: &sqlx::SqlitePool,
    mode: FitMode,
    now: DateTime<Utc>,
    day_end: DateTime<Utc>,
) -> Result<TodayResponse, AppError> {
    let rank = rank_column(mode);
    let now_s = now.to_rfc3339_opts(SecondsFormat::Secs, true);
    let day_end_s = day_end.to_rfc3339_opts(SecondsFormat::Millis, true);
    let week_s = (now + Duration::days(7)).to_rfc3339_opts(SecondsFormat::Secs, true);
    let moved_since = (now - Duration::days(14)).to_rfc3339_opts(SecondsFormat::Secs, true);

    let unread_replies = sqlx::query_as::<_, TodayReplyItem>(
        r#"
        SELECT t.id AS thread_id, t.thread_id AS mail_thread_id, t.provider,
               j.id AS job_id, j.company, j.title AS role,
               COALESCE(t.from_email, '') AS sender, COALESCE(t.subject, '') AS subject,
               COALESCE(t.snippet, '') AS snippet,
               COALESCE(t.last_message_at, t.synced_at) AS received_at
        FROM mail_threads t
        JOIN applications a ON a.id = t.application_id
        JOIN jobs j ON j.id = a.job_id
        WHERE t.needs_reply = 1 AND j.archived_at IS NULL
        ORDER BY received_at DESC
        LIMIT 20
        "#,
    )
    .fetch_all(pool)
    .await?;

    let agenda = sqlx::query_as::<_, TodayAgendaItem>(
        r#"
        SELECT e.id, a.job_id, e.kind, e.title, e.starts_at, e.ends_at, e.html_link, e.location
        FROM calendar_events e
        LEFT JOIN applications a ON a.id = e.application_id
        LEFT JOIN jobs j ON j.id = a.job_id
        WHERE e.ends_at >= ?1 AND e.starts_at <= ?2 AND j.archived_at IS NULL
          AND e.sync_state <> 'pending_delete'
        ORDER BY e.starts_at ASC
        LIMIT 30
        "#,
    )
    .bind(&now_s)
    .bind(&week_s)
    .fetch_all(pool)
    .await?;

    let follow_ups_due = follow_ups_between(pool, &now_s, None, &day_end_s).await?;
    let follow_ups_upcoming = follow_ups_between(pool, &now_s, Some(&day_end_s), &week_s).await?;

    let top_matches = sqlx::query_as::<_, JobRecord>(sqlx::AssertSqlSafe(format!(
        r#"SELECT {JOB_COLUMNS}, {rank} AS rank_score FROM jobs
        WHERE triage_status = 'pending_triage' AND {rank} IS NOT NULL
          AND archived_at IS NULL
        ORDER BY {rank} DESC
        LIMIT 5"#
    )))
    .fetch_all(pool)
    .await?;

    // The same jobs the triage deck shows.
    let triage_waiting = sqlx::query_scalar(
        "SELECT COUNT(*) FROM jobs \
         WHERE triage_status IN ('pending_scoring', 'pending_triage') AND archived_at IS NULL",
    )
    .fetch_one(pool)
    .await?;

    const TO_APPLY_FROM: &str = "FROM jobs j LEFT JOIN applications a ON a.job_id = j.id \
        WHERE j.archived_at IS NULL \
          AND ((a.stage = 'shortlisted' AND j.triage_status NOT IN ('skipped', 'blacklisted')) \
               OR (a.id IS NULL AND j.triage_status = 'shortlisted'))";
    let to_apply = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT j.id AS job_id, j.company, j.title AS role, j.{rank} AS score \
         {TO_APPLY_FROM} ORDER BY j.{rank} DESC, j.id LIMIT 5"
    )))
    .fetch_all(pool)
    .await?;
    let to_apply_total = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT COUNT(*) {TO_APPLY_FROM}"
    )))
    .fetch_one(pool)
    .await?;

    // Only each job's latest change, and only while it still holds.
    let recent_moves = sqlx::query_as(
        r#"
        SELECT j.id AS job_id, j.company, j.title AS role, e.from_value AS from_stage,
               e.to_value AS to_stage, e.created_at AS moved_at
        FROM job_events e
        JOIN jobs j ON j.id = e.job_id
        JOIN applications a ON a.job_id = j.id AND a.stage = e.to_value
        WHERE e.kind = 'stage' AND e.to_value <> 'shortlisted' AND j.archived_at IS NULL
          AND julianday(e.created_at) >= julianday(?1)
          AND e.rowid = (SELECT l.rowid FROM job_events l
                         WHERE l.job_id = e.job_id AND l.kind = 'stage'
                         ORDER BY julianday(l.created_at) DESC, l.rowid DESC LIMIT 1)
        ORDER BY julianday(e.created_at) DESC, e.rowid DESC
        LIMIT 8
        "#,
    )
    .bind(&moved_since)
    .fetch_all(pool)
    .await?;

    Ok(TodayResponse {
        date: now.format("%Y-%m-%d").to_string(),
        unread_replies,
        agenda,
        follow_ups_due,
        follow_ups_upcoming,
        top_matches,
        triage_waiting,
        to_apply,
        to_apply_total,
        recent_moves,
    })
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(rename_all = "camelCase")]
#[into_params(parameter_in = Query)]
pub struct TodayParams {
    /// When the user's local day ends (RFC 3339). Defaults to the end of the UTC day.
    pub day_end: Option<String>,
}

fn parse_day_end(raw: Option<&str>, now: DateTime<Utc>) -> Result<DateTime<Utc>, AppError> {
    let Some(raw) = raw else {
        let last = now.date_naive().and_hms_opt(23, 59, 59).unwrap();
        return Ok(last.and_utc());
    };
    let day_end = DateTime::parse_from_rfc3339(raw)
        .map_err(|_| AppError::BadRequest("dayEnd must be an RFC 3339 time".into()))?
        .with_timezone(&Utc);
    // A local day ends within about a day of now; the slack allows clock drift.
    if day_end < now - Duration::days(1) || day_end > now + Duration::days(2) {
        return Err(AppError::BadRequest("dayEnd is not today".into()));
    }
    Ok(day_end)
}

#[utoipa::path(
    get,
    path = "/api/today",
    params(TodayParams),
    responses(
        (status = 200, description = "What needs the user now", body = TodayResponse),
        (status = 400, description = "Invalid dayEnd", body = crate::error::ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn get_today(
    UserState(state): UserState,
    Query(params): Query<TodayParams>,
) -> Result<Json<TodayResponse>, AppError> {
    let now = Utc::now();
    let day_end = parse_day_end(params.day_end.as_deref(), now)?;
    Ok(Json(
        build_today(&state.pool, state.config.fit.mode, now, day_end).await?,
    ))
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct LinkThreadRequest {
    /// Application to link to, or null to unlink. Either way the link becomes manual.
    pub application_id: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct LinkThreadResponse {
    pub id: String,
    pub application_id: Option<String>,
    pub link_source: String,
}

#[utoipa::path(
    put,
    path = "/api/mail-threads/{id}/application",
    params(("id" = String, Path, description = "mail_threads row id")),
    request_body = LinkThreadRequest,
    responses(
        (status = 200, description = "Thread linked manually (kept across syncs)", body = LinkThreadResponse),
        (status = 404, description = "Thread or application not found", body = crate::error::ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn link_thread(
    UserState(state): UserState,
    Path(id): Path<String>,
    Json(req): Json<LinkThreadRequest>,
) -> Result<Json<LinkThreadResponse>, AppError> {
    if let Some(app_id) = &req.application_id {
        let exists: Option<String> =
            sqlx::query_scalar("SELECT id FROM applications WHERE id = ?1")
                .bind(app_id)
                .fetch_optional(&state.pool)
                .await?;
        if exists.is_none() {
            return Err(AppError::NotFound(format!(
                "application {app_id} not found"
            )));
        }
    }
    let res = sqlx::query(
        "UPDATE mail_threads SET application_id = ?1, link_source = 'manual' WHERE id = ?2",
    )
    .bind(&req.application_id)
    .bind(&id)
    .execute(&state.pool)
    .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound(format!("thread {id} not found")));
    }
    Ok(Json(LinkThreadResponse {
        id,
        application_id: req.application_id,
        link_source: "manual".into(),
    }))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::routes::tracker::list_tracker_entries;

    /// Seeds two applications (one with a reply waiting, an interview and an
    /// overdue follow-up), one scored job in triage and one unlinked thread.
    pub(crate) async fn seeded_pool() -> sqlx::SqlitePool {
        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        for sql in [
            r#"INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, tier1_score, created_at, updated_at) VALUES
               ('job-1','k1','https://jobs.example.com/staff','Example Co','Staff Platform Engineer','manual','shortlisted',87.5,'2026-11-20T09:00:00Z','2026-11-20T09:00:00Z'),
               ('job-2','k2','https://boards.greenhouse.io/globex/2','Globex','Backend Engineer','ats_board','shortlisted',72,'2026-11-21T09:00:00Z','2026-11-21T09:00:00Z'),
               ('job-3','k3','https://jobs.example.com/sre','Initech','Site Reliability Engineer','manual','pending_triage',91,'2026-11-22T09:00:00Z','2026-11-22T09:00:00Z'),
               ('job-4','k4','https://jobs.example.com/unscored','Hooli','Data Engineer','manual','pending_scoring',NULL,'2026-11-23T09:00:00Z','2026-11-23T09:00:00Z')"#,
            r#"INSERT INTO applications (id, job_id, stage, next_followup_at, notes, updated_at) VALUES
               ('app-1','job-1','interviewing','2026-11-27T09:00:00Z','Panel next week','2026-11-24T10:00:00Z'),
               ('app-2','job-2','applied',NULL,NULL,'2026-11-22T10:00:00Z')"#,
            r#"INSERT INTO mail_threads (id, thread_id, application_id, subject, from_email, snippet, needs_reply, last_message_at, synced_at, provider) VALUES
               ('thr-1','g1','app-1','Example Co: next steps','Recruiter <recruiting@example.com>','Are you free Tuesday?',1,'2026-11-26T15:00:00Z','2026-11-26T16:00:00Z','imap'),
               ('thr-2','g2','app-2','Globex application received','no-reply@greenhouse.io','Thanks for applying to Globex',0,'2026-11-23T08:00:00Z','2026-11-26T16:00:00Z','imap'),
               ('thr-3','g3',NULL,'Newsletter','news@example.org','Weekly digest',1,'2026-11-26T07:00:00Z','2026-11-26T16:00:00Z','imap')"#,
            r#"INSERT INTO calendar_events (id, gcal_event_id, application_id, kind, title, starts_at, ends_at, html_link) VALUES
               ('evt-1','c1','app-1','interview','Example Co interview','2026-11-29T17:00:00Z','2026-11-29T18:00:00Z','https://calendar.example.com/event/1'),
               ('evt-2','c2',NULL,'interview','Dentist','2026-11-28T09:00:00Z','2026-11-28T10:00:00Z',NULL),
               ('evt-3','c3','app-2','followup','Globex follow-up','2026-12-20T09:00:00Z','2026-12-20T09:30:00Z',NULL)"#,
        ] {
            sqlx::query(sql).execute(&pool).await.unwrap();
        }
        pool
    }

    pub(crate) fn test_state(pool: sqlx::SqlitePool) -> AppState {
        let config = crate::config::AppConfig {
            scheduler_enabled: false,
            ..Default::default()
        };
        let ai = std::sync::Arc::new(crate::ai::MockAiProvider);
        AppState::for_test(pool, config, ai)
    }

    #[tokio::test]
    async fn top_matches_and_to_apply_rank_by_the_fit_mode() {
        let pool = seeded_pool().await;
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, tier1_score, fit_score) VALUES \
             ('rank-a','rank-a','https://jobs.example.com/a','Example Co','Platform Engineer','manual','pending_triage',99,10),\
             ('rank-b','rank-b','https://jobs.example.com/b','Example Co','Platform Engineer','manual','pending_triage',10,99)",
        )
        .execute(&pool)
        .await
        .unwrap();
        let now = fixed_now();
        let end = parse_day_end(None, now).unwrap();

        let shadow = build_today(&pool, FitMode::Shadow, now, end).await.unwrap();
        assert_eq!(shadow.top_matches[0].id, "rank-a");
        assert_eq!(shadow.top_matches[0].rank_score, Some(99.0));

        let on = build_today(&pool, FitMode::On, now, end).await.unwrap();
        assert_eq!(on.top_matches[0].id, "rank-b");
        assert_eq!(on.top_matches[0].rank_score, Some(99.0));
        assert!(on.top_matches.iter().all(|job| job.rank_score.is_some()));
    }

    async fn today_at_fixed_now(pool: &sqlx::SqlitePool) -> TodayResponse {
        let now = fixed_now();
        build_today(
            pool,
            FitMode::Shadow,
            now,
            parse_day_end(None, now).unwrap(),
        )
        .await
        .unwrap()
    }

    pub(crate) fn fixed_now() -> chrono::DateTime<Utc> {
        chrono::DateTime::parse_from_rfc3339("2026-11-27T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc)
    }

    fn check_fixture(name: &str, value: &impl Serialize) {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../web/src/__tests__/fixtures")
            .join(name);
        let actual = serde_json::to_string_pretty(value).unwrap() + "\n";
        if std::env::var("UPDATE_FIXTURES").as_deref() == Ok("1") {
            std::fs::write(&path, &actual).unwrap();
        }
        let expected = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("missing {}: {e}", path.display()));
        assert_eq!(
            actual, expected,
            "{name} out of date; rerun with UPDATE_FIXTURES=1"
        );
    }

    #[tokio::test]
    async fn today_collects_replies_agenda_followups_and_matches() {
        let pool = seeded_pool().await;
        let today = today_at_fixed_now(&pool).await;
        assert_eq!(today.date, "2026-11-27");
        // Only linked threads that need a reply.
        assert_eq!(
            today
                .unread_replies
                .iter()
                .map(|r| r.thread_id.as_str())
                .collect::<Vec<_>>(),
            ["thr-1"]
        );
        // Next 7 days, linked or not, soonest first; the December event is out.
        assert_eq!(
            today
                .agenda
                .iter()
                .map(|e| e.id.as_str())
                .collect::<Vec<_>>(),
            ["evt-2", "evt-1"]
        );
        assert_eq!(today.agenda[1].job_id.as_deref(), Some("job-1"));
        assert_eq!(today.follow_ups_due.len(), 1);
        assert!(today.follow_ups_due[0].overdue);
        assert_eq!(
            today
                .top_matches
                .iter()
                .map(|j| j.id.as_str())
                .collect::<Vec<_>>(),
            ["job-3"]
        );
        // job-3 is scored, job-4 is still waiting for a score.
        assert_eq!(today.triage_waiting, 2);
        assert_eq!(today.to_apply_total, 0);
        assert_eq!(today.unread_replies[0].mail_thread_id, "g1");
    }

    async fn run(pool: &sqlx::SqlitePool, sql: &'static str) {
        sqlx::query(sql).execute(pool).await.unwrap();
    }

    #[tokio::test]
    async fn archived_jobs_never_show_up_on_today() {
        let pool = seeded_pool().await;
        run(
            &pool,
            "INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at) VALUES
            ('e1','job-1','stage','applied','interviewing','2026-11-26T09:00:00Z')",
        )
        .await;
        run(
            &pool,
            "UPDATE applications SET stage = 'shortlisted' WHERE id = 'app-2'",
        )
        .await;
        let before = today_at_fixed_now(&pool).await;
        assert_eq!(before.recent_moves.len(), 1);
        assert_eq!(before.to_apply_total, 1);

        run(
            &pool,
            "UPDATE jobs SET archived_at = '2026-11-27T00:00:00Z'",
        )
        .await;
        let today = today_at_fixed_now(&pool).await;
        assert!(today.unread_replies.is_empty());
        assert!(today.follow_ups_due.is_empty());
        assert!(today.follow_ups_upcoming.is_empty());
        assert!(today.top_matches.is_empty());
        assert!(today.to_apply.is_empty());
        assert!(today.recent_moves.is_empty());
        assert_eq!((today.triage_waiting, today.to_apply_total), (0, 0));
        // Only the event that belongs to no job stays.
        assert_eq!(
            today
                .agenda
                .iter()
                .map(|e| e.id.as_str())
                .collect::<Vec<_>>(),
            ["evt-2"]
        );
    }

    #[tokio::test]
    async fn follow_ups_split_at_the_users_day_end_and_compare_instants() {
        let pool = seeded_pool().await;
        // 23:30 in UTC-5 on the 27th is 04:30 UTC on the 28th.
        run(&pool, "UPDATE applications SET next_followup_at = '2026-11-27T23:30:00-05:00' WHERE id = 'app-2'").await;
        let utc = today_at_fixed_now(&pool).await;
        assert_eq!(utc.follow_ups_due.len(), 1);
        assert_eq!(utc.follow_ups_upcoming[0].job_id, "job-2");

        let local_end = parse_day_end(Some("2026-11-28T04:59:59.999Z"), fixed_now()).unwrap();
        let local = build_today(&pool, FitMode::Shadow, fixed_now(), local_end)
            .await
            .unwrap();
        assert_eq!(local.follow_ups_due.len(), 2);
        assert!(!local.follow_ups_due[1].overdue);
        assert!(local.follow_ups_upcoming.is_empty());

        for bad in ["tomorrow", "2026-11-20T00:00:00Z", "2026-12-20T00:00:00Z"] {
            assert!(parse_day_end(Some(bad), fixed_now()).is_err(), "{bad}");
        }
    }

    #[tokio::test]
    async fn follow_ups_carry_the_calendar_reminder_that_snooze_will_not_move() {
        let pool = seeded_pool().await;
        // An old reminder that is neither at the due time nor ahead is not offered.
        run(&pool, "INSERT INTO calendar_events (id, gcal_event_id, application_id, kind, title, starts_at, ends_at, html_link) VALUES
            ('old','c-old','app-1','followup','Old','2026-11-01T09:00:00Z','2026-11-01T09:30:00Z','https://www.google.com/calendar/event?eid=old')").await;
        assert_eq!(
            today_at_fixed_now(&pool).await.follow_ups_due[0].calendar_starts_at,
            None
        );

        run(&pool, "INSERT INTO calendar_events (id, gcal_event_id, application_id, kind, title, starts_at, ends_at, html_link) VALUES
            ('due','c-due','app-1','followup','Due','2026-11-27T09:00:00Z','2026-11-27T09:30:00Z','https://www.google.com/calendar/event?eid=due'),
            ('next','c-next','app-1','followup','Next','2026-11-30T09:00:00Z','2026-11-30T09:30:00Z',NULL)").await;
        let item = &today_at_fixed_now(&pool).await.follow_ups_due[0];
        assert_eq!(
            item.calendar_starts_at.as_deref(),
            Some("2026-11-27T09:00:00Z")
        );
        assert_eq!(
            item.calendar_link.as_deref(),
            Some("https://www.google.com/calendar/event?eid=due")
        );

        // After a snooze moves the date, the reminder still ahead is the one shown.
        run(&pool, "UPDATE applications SET next_followup_at = '2026-11-27T20:00:00.000Z' WHERE id = 'app-1'").await;
        let item = &today_at_fixed_now(&pool).await.follow_ups_due[0];
        assert_eq!(
            item.calendar_starts_at.as_deref(),
            Some("2026-11-30T09:00:00Z")
        );
        assert_eq!(item.calendar_link, None);
    }

    #[tokio::test]
    async fn recent_moves_show_only_the_latest_change_that_still_holds() {
        let pool = seeded_pool().await;
        run(
            &pool,
            "INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at) VALUES
            ('e1','job-1','stage','applied','recruiter','2026-11-25T09:00:00.000Z'),
            ('e2','job-1','stage','recruiter','interviewing','2026-11-26T09:00:00.000Z'),
            ('e3','job-2','stage','shortlisted','applied','2026-11-01T09:00:00.000Z')",
        )
        .await;
        let moves = today_at_fixed_now(&pool).await.recent_moves;
        assert_eq!(moves.len(), 1);
        assert_eq!(moves[0].to_stage, "interviewing");
    }

    #[tokio::test]
    async fn tracker_rows_carry_thread_activity() {
        let pool = seeded_pool().await;
        let entries = list_tracker_entries(&pool, FitMode::Shadow).await.unwrap();
        assert_eq!(entries.len(), 2);
        let first = &entries[0];
        assert_eq!(first.job_id, "job-1");
        assert_eq!(
            first.thread_subject.as_deref(),
            Some("Example Co: next steps")
        );
        assert!(first.threads_need_reply);
        assert_eq!(first.last_activity_at, "2026-11-26T15:00:00Z");
        assert_eq!(entries[1].notes, "");
    }

    /// The web tests read these files. Regenerate with
    /// `UPDATE_FIXTURES=1 cargo test -p career-os-api workspace_fixtures`.
    #[tokio::test]
    async fn workspace_fixtures_match_web() {
        let pool = seeded_pool().await;
        check_fixture("today.json", &today_at_fixed_now(&pool).await);
        check_fixture(
            "tracker.json",
            &crate::routes::tracker::TrackerResponse {
                entries: list_tracker_entries(&pool, FitMode::Shadow).await.unwrap(),
            },
        );
    }
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/api/today", axum::routing::get(get_today))
        .route(
            "/api/mail-threads/{id}/application",
            axum::routing::put(link_thread),
        )
        .merge(followups::router())
        .merge(momentum::router())
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    get_today,
    link_thread,
    followups::complete_follow_up,
    momentum::get_momentum,
    momentum::set_weekly_goal
))]
pub struct Doc;
