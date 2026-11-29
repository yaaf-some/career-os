//! Weekly goal, funnel and the dated actions behind streaks and small wins.
//! Instants are returned as they happened: the browser groups them into days
//! and weeks, because only it knows the user's time zone. Archived jobs are left
//! out of everything here.

use crate::users::UserState;
use std::collections::HashMap;

use axum::Json;
use chrono::{DateTime, Duration, NaiveDate, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use utoipa::ToSchema;

use crate::{
    db::now_iso,
    error::{AppError, ErrorResponse},
    state::AppState,
};

const WEEKLY_APPLICATIONS_KEY: &str = "weekly_applications";
const MAX_WEEKLY_GOAL: i64 = 200;
/// How far back actions go, which also caps the longest streak shown.
const ACTION_DAYS: i64 = 366;
const MILESTONE_DAYS: i64 = 14;

/// Funnel steps, in order. A job's rank is the index of the furthest one.
const FUNNEL: [&str; 6] = [
    "found",
    "saved",
    "applied",
    "recruiter",
    "interviewing",
    "offer",
];
const SAVED: usize = 1;
const APPLIED: usize = 2;

/// The rank of a DB stage; `closed` says nothing about how far a job got.
fn stage_rank(stage: &str) -> Option<usize> {
    match stage {
        "shortlisted" => Some(SAVED),
        other => FUNNEL.iter().position(|s| *s == other),
    }
}

/// Jobs that reached this step or a later one.
#[derive(Debug, Serialize, ToSchema, PartialEq)]
pub struct FunnelStep {
    /// `found`, `saved`, `applied`, `recruiter`, `interviewing` or `offer`.
    pub stage: String,
    pub count: i64,
}

#[derive(Debug, Serialize, ToSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppliedJob {
    pub job_id: String,
    pub company: String,
    pub role: String,
    pub applied_at: String,
}

/// Something the user did: `triage`, `stage`, `followup` or `activity`.
#[derive(Debug, Serialize, FromRow, ToSchema, PartialEq)]
pub struct DatedAction {
    pub kind: String,
    pub at: String,
}

/// A recent move to a recruiter screen, interview or offer.
#[derive(Debug, Serialize, FromRow, ToSchema, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Milestone {
    pub job_id: String,
    pub company: String,
    pub role: String,
    pub stage: String,
    pub reached_at: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MomentumResponse {
    /// Applications per week the user aims for; null when no goal is set.
    pub weekly_goal: Option<i64>,
    /// Each job that was applied to, dated when it first was.
    pub applications: Vec<AppliedJob>,
    /// The last year, oldest first.
    pub actions: Vec<DatedAction>,
    /// The last 14 days, newest first.
    pub milestones: Vec<Milestone>,
    pub funnel: Vec<FunnelStep>,
}

#[derive(FromRow)]
struct JobProgress {
    job_id: String,
    company: String,
    role: String,
    triage_status: String,
    stage: Option<String>,
    applied_at: Option<String>,
}

#[derive(FromRow)]
struct StageEvent {
    job_id: String,
    from_value: Option<String>,
    to_value: String,
    created_at: String,
}

/// An open application is where it is now, so a corrected mistake doesn't count.
/// A closed one got as far as its history shows.
fn furthest_rank(job: &JobProgress, history: &[StageEvent]) -> usize {
    match job.stage.as_deref() {
        None => usize::from(job.triage_status == "shortlisted"),
        Some("closed") => history
            .iter()
            .flat_map(|e| [Some(e.to_value.as_str()), e.from_value.as_deref()])
            .flatten()
            .filter_map(stage_rank)
            .chain(job.applied_at.as_ref().map(|_| APPLIED))
            .fold(SAVED, usize::max),
        Some(stage) => stage_rank(stage).unwrap_or(SAVED),
    }
}

/// For ordering. A bare date counts as its midday.
fn instant(raw: &str) -> Option<DateTime<Utc>> {
    if let Ok(t) = DateTime::parse_from_rfc3339(raw) {
        return Some(t.with_timezone(&Utc));
    }
    let day = NaiveDate::parse_from_str(raw, "%Y-%m-%d").ok()?;
    day.and_hms_opt(12, 0, 0).map(|t| t.and_utc())
}

/// The earlier of the recorded applied date and the first move to Applied; else
/// the first move past it. `history` is oldest first.
fn first_applied_at(job: &JobProgress, history: &[StageEvent]) -> Option<String> {
    let first_move = |wanted: fn(usize) -> bool| {
        history
            .iter()
            .find(|e| stage_rank(&e.to_value).is_some_and(wanted))
            .map(|e| e.created_at.clone())
    };
    [job.applied_at.clone(), first_move(|r| r == APPLIED)]
        .into_iter()
        .flatten()
        .min_by_key(|at| instant(at).unwrap_or(DateTime::<Utc>::MAX_UTC))
        .or_else(|| first_move(|r| r > APPLIED))
}

async fn weekly_goal(pool: &SqlitePool) -> Result<Option<i64>, AppError> {
    Ok(sqlx::query_scalar("SELECT value FROM goals WHERE key = ?1")
        .bind(WEEKLY_APPLICATIONS_KEY)
        .fetch_optional(pool)
        .await?)
}

pub async fn build_momentum(
    pool: &SqlitePool,
    now: DateTime<Utc>,
) -> Result<MomentumResponse, AppError> {
    let jobs: Vec<JobProgress> = sqlx::query_as(
        "SELECT j.id AS job_id, j.company, j.title AS role, j.triage_status, a.stage, a.applied_at \
         FROM jobs j LEFT JOIN applications a ON a.job_id = j.id \
         WHERE j.archived_at IS NULL ORDER BY j.id",
    )
    .fetch_all(pool)
    .await?;
    let events: Vec<StageEvent> = sqlx::query_as(
        "SELECT job_id, from_value, to_value, created_at FROM job_events \
         WHERE kind = 'stage' ORDER BY julianday(created_at), rowid",
    )
    .fetch_all(pool)
    .await?;
    let mut history: HashMap<String, Vec<StageEvent>> = HashMap::new();
    for event in events {
        history.entry(event.job_id.clone()).or_default().push(event);
    }

    let mut counts = [0_i64; FUNNEL.len()];
    let mut applications = Vec::new();
    for job in jobs {
        let moves = history.get(&job.job_id).map_or(&[][..], Vec::as_slice);
        let rank = furthest_rank(&job, moves);
        for count in &mut counts[..=rank] {
            *count += 1;
        }
        if rank >= APPLIED {
            if let Some(applied_at) = first_applied_at(&job, moves) {
                applications.push(AppliedJob {
                    job_id: job.job_id,
                    company: job.company,
                    role: job.role,
                    applied_at,
                });
            }
        }
    }

    let ago = |days| (now - Duration::days(days)).to_rfc3339_opts(SecondsFormat::Secs, true);
    // Every job event records a user action; AI scoring writes none of its own.
    let actions = sqlx::query_as(
        "SELECT x.kind, x.at FROM ( \
             SELECT job_id, kind, created_at AS at FROM job_events \
             UNION ALL \
             SELECT job_id, 'activity' AS kind, occurred_at AS at FROM activities \
         ) x JOIN jobs j ON j.id = x.job_id \
         WHERE j.archived_at IS NULL \
           AND julianday(x.at) >= julianday(?1) AND julianday(x.at) <= julianday(?2) \
         ORDER BY julianday(x.at)",
    )
    .bind(ago(ACTION_DAYS))
    .bind(now.to_rfc3339_opts(SecondsFormat::Millis, true))
    .fetch_all(pool)
    .await?;

    // Only while the application is still there or further on, or has closed.
    let milestones = sqlx::query_as(
        "SELECT j.id AS job_id, j.company, j.title AS role, e.to_value AS stage, \
                MAX(e.created_at) AS reached_at \
         FROM job_events e \
         JOIN jobs j ON j.id = e.job_id \
         JOIN applications a ON a.job_id = j.id \
         WHERE e.kind = 'stage' AND j.archived_at IS NULL \
           AND e.to_value IN ('recruiter', 'interviewing', 'offer') \
           AND (a.stage IN (e.to_value, 'closed') \
                OR (e.to_value = 'recruiter' AND a.stage IN ('interviewing', 'offer')) \
                OR (e.to_value = 'interviewing' AND a.stage = 'offer')) \
           AND julianday(e.created_at) >= julianday(?1) \
         GROUP BY j.id, e.to_value \
         ORDER BY julianday(reached_at) DESC, j.id \
         LIMIT 10",
    )
    .bind(ago(MILESTONE_DAYS))
    .fetch_all(pool)
    .await?;

    Ok(MomentumResponse {
        weekly_goal: weekly_goal(pool).await?,
        applications,
        actions,
        milestones,
        funnel: FUNNEL
            .iter()
            .zip(counts)
            .map(|(stage, count)| FunnelStep {
                stage: (*stage).to_string(),
                count,
            })
            .collect(),
    })
}

#[utoipa::path(
    get,
    path = "/api/momentum",
    responses((status = 200, description = "Weekly goal, applications, actions, milestones and funnel", body = MomentumResponse)),
    tag = "tracker"
)]
pub async fn get_momentum(UserState(state): UserState) -> Result<Json<MomentumResponse>, AppError> {
    Ok(Json(build_momentum(&state.pool, Utc::now()).await?))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct WeeklyGoalRequest {
    /// Applications per week, up to 200. 0 removes the goal.
    pub value: i64,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyGoalResponse {
    pub weekly_goal: Option<i64>,
}

#[utoipa::path(
    put,
    path = "/api/goals/weekly-applications",
    request_body = WeeklyGoalRequest,
    responses(
        (status = 200, description = "The goal now in effect", body = WeeklyGoalResponse),
        (status = 400, description = "Out of range", body = ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn set_weekly_goal(
    UserState(state): UserState,
    Json(req): Json<WeeklyGoalRequest>,
) -> Result<Json<WeeklyGoalResponse>, AppError> {
    if !(0..=MAX_WEEKLY_GOAL).contains(&req.value) {
        return Err(AppError::BadRequest(format!(
            "goal must be between 0 and {MAX_WEEKLY_GOAL}"
        )));
    }
    if req.value == 0 {
        sqlx::query("DELETE FROM goals WHERE key = ?1")
            .bind(WEEKLY_APPLICATIONS_KEY)
            .execute(&state.pool)
            .await?;
    } else {
        sqlx::query(
            "INSERT INTO goals (key, value, updated_at) VALUES (?1, ?2, ?3) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        )
        .bind(WEEKLY_APPLICATIONS_KEY)
        .bind(req.value)
        .bind(now_iso())
        .execute(&state.pool)
        .await?;
    }
    Ok(Json(WeeklyGoalResponse {
        weekly_goal: weekly_goal(&state.pool).await?,
    }))
}

pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/api/momentum", axum::routing::get(get_momentum))
        .route(
            "/api/goals/weekly-applications",
            axum::routing::put(set_weekly_goal),
        )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::workspace::tests::{fixed_now, seeded_pool, test_state};

    async fn run(pool: &SqlitePool, sql: &'static str) {
        sqlx::query(sql).execute(pool).await.unwrap();
    }

    fn counts(m: &MomentumResponse) -> Vec<i64> {
        m.funnel.iter().map(|s| s.count).collect()
    }

    #[tokio::test]
    async fn an_empty_database_has_a_zero_funnel() {
        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        let m = build_momentum(&pool, fixed_now()).await.unwrap();
        assert_eq!(counts(&m), [0; 6]);
        assert_eq!(m.weekly_goal, None);
        assert!(m.applications.is_empty() && m.actions.is_empty() && m.milestones.is_empty());
    }

    #[tokio::test]
    async fn funnel_is_cumulative_and_closed_jobs_keep_how_far_they_got() {
        let pool = seeded_pool().await;
        // job-1 interviewing, job-2 applied, job-3 and job-4 only found.
        let m = build_momentum(&pool, fixed_now()).await.unwrap();
        assert_eq!(counts(&m), [4, 2, 2, 1, 1, 0]);

        run(
            &pool,
            "UPDATE applications SET stage = 'closed' WHERE id = 'app-1'",
        )
        .await;
        run(
            &pool,
            "INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at) VALUES
            ('e1','job-1','stage','applied','interviewing','2026-11-24T09:00:00.000Z'),
            ('e2','job-1','stage','interviewing','closed','2026-11-26T09:00:00.000Z')",
        )
        .await;
        let m = build_momentum(&pool, fixed_now()).await.unwrap();
        assert_eq!(counts(&m), [4, 2, 2, 1, 1, 0]);
        assert_eq!(m.milestones.len(), 1);
    }

    #[tokio::test]
    async fn applications_are_dated_when_first_applied_and_corrections_do_not_count() {
        let pool = seeded_pool().await;
        run(
            &pool,
            "UPDATE applications SET applied_at = '2026-11-25T09:00:00.000Z' WHERE id = 'app-2'",
        )
        .await;
        run(
            &pool,
            "INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at) VALUES
            ('e1','job-2','stage','shortlisted','applied','2026-11-23T09:00:00.000Z'),
            ('e2','job-1','stage','shortlisted','recruiter','2026-11-20T09:00:00.000Z')",
        )
        .await;
        let m = build_momentum(&pool, fixed_now()).await.unwrap();
        let dated: Vec<_> = m
            .applications
            .iter()
            .map(|a| (a.job_id.as_str(), a.applied_at.as_str()))
            .collect();
        assert_eq!(
            dated,
            [
                ("job-1", "2026-11-20T09:00:00.000Z"),
                ("job-2", "2026-11-23T09:00:00.000Z")
            ]
        );

        // Moved back to Saved: it no longer counts as applied.
        run(
            &pool,
            "UPDATE applications SET stage = 'shortlisted' WHERE id = 'app-2'",
        )
        .await;
        let m = build_momentum(&pool, fixed_now()).await.unwrap();
        assert_eq!(m.applications.len(), 1);
        assert_eq!(counts(&m)[APPLIED], 1);
        // The recruiter screen still holds while the job is further along.
        assert_eq!(m.milestones.len(), 1);
    }

    #[tokio::test]
    async fn a_backdated_applied_date_wins_over_a_later_move() {
        let pool = seeded_pool().await;
        run(
            &pool,
            "UPDATE applications SET applied_at = '2026-11-10' WHERE id = 'app-2'",
        )
        .await;
        run(
            &pool,
            "INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at) VALUES
            ('e1','job-2','stage','shortlisted','applied','2026-11-23T09:00:00.000Z')",
        )
        .await;
        let m = build_momentum(&pool, fixed_now()).await.unwrap();
        let job_2 = m.applications.iter().find(|a| a.job_id == "job-2").unwrap();
        assert_eq!(job_2.applied_at, "2026-11-10");
    }

    #[tokio::test]
    async fn actions_skip_the_future_and_archived_jobs_are_left_out() {
        let pool = seeded_pool().await;
        run(&pool, "INSERT INTO activities (id, job_id, kind, title, occurred_at, created_at) VALUES
            ('a1','job-1','call','Call','2026-11-26T09:00:00.000Z','2026-11-26T09:00:00.000Z'),
            ('a2','job-1','interview','Later','2026-12-02T09:00:00.000Z','2026-11-26T09:00:00.000Z')").await;
        run(
            &pool,
            "INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at) VALUES
            ('e1','job-3','triage',NULL,'pending_triage','2026-11-25T09:00:00.000Z'),
            ('e2','job-1','stage','recruiter','interviewing','2026-11-25T10:00:00.000Z')",
        )
        .await;
        let m = build_momentum(&pool, fixed_now()).await.unwrap();
        let kinds: Vec<_> = m.actions.iter().map(|a| a.kind.as_str()).collect();
        assert_eq!(kinds, ["triage", "stage", "activity"]);

        run(
            &pool,
            "UPDATE jobs SET archived_at = '2026-11-27T00:00:00Z'",
        )
        .await;
        let m = build_momentum(&pool, fixed_now()).await.unwrap();
        assert_eq!(counts(&m), [0; 6]);
        assert!(m.applications.is_empty() && m.actions.is_empty() && m.milestones.is_empty());
    }

    #[tokio::test]
    async fn weekly_goal_is_set_changed_removed_and_bounded() {
        let state = test_state(seeded_pool().await);
        let set =
            |value| set_weekly_goal(UserState(state.clone()), Json(WeeklyGoalRequest { value }));
        for (value, want) in [(5, Some(5)), (3, Some(3)), (0, None)] {
            assert_eq!(set(value).await.unwrap().0.weekly_goal, want);
        }
        for value in [-1, 201] {
            assert!(set(value).await.is_err());
        }
    }
}
