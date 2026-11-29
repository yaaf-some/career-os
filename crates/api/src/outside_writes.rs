//! Writes the app makes outside itself (JOB-15 PR B): Google Docs, Gmail
//! drafts, Calendar events and Linear issues.
//!
//! Every such write reserves a row first. The reservation counts the caller's
//! rows of that kind in the last 24 hours (failures count too, so retries
//! can't hammer Google) and refuses with `429 OUTSIDE_WRITE_LIMIT` at the
//! limit, before any outside call. Each row is then finished as `done` or
//! `failed`, or `released` when nothing was attempted. The rows live in the
//! user's own database and are listed in Settings.
//!
//! JOB-16 adds, in this order before the daily check: the Google kill switch
//! (`GOOGLE_WRITES_ENABLED`), a repeated `Idempotency-Key` (the first write's
//! links come back instead of a second write), and the hourly Doc cap.

use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use tokio::sync::Mutex;
use utoipa::{IntoParams, ToSchema};

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    state::AppState,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Doc,
    Draft,
    Event,
    Linear,
}

impl Kind {
    pub const ALL: [Kind; 4] = [Kind::Doc, Kind::Draft, Kind::Event, Kind::Linear];

    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Doc => "doc",
            Kind::Draft => "draft",
            Kind::Event => "event",
            Kind::Linear => "linear",
        }
    }

    fn noun(self, n: u32) -> &'static str {
        match (self, n == 1) {
            (Kind::Doc, true) => "Google Doc",
            (Kind::Doc, false) => "Google Docs",
            (Kind::Draft, true) => "Gmail draft",
            (Kind::Draft, false) => "Gmail drafts",
            (Kind::Event, true) => "Calendar event",
            (Kind::Event, false) => "Calendar events",
            (Kind::Linear, true) => "Linear issue",
            (Kind::Linear, false) => "Linear issues",
        }
    }

    pub fn limit(self, state: &AppState) -> u32 {
        let l = state.config.outside_write_limits;
        match self {
            Kind::Doc => l.docs,
            Kind::Draft => l.drafts,
            Kind::Event => l.events,
            Kind::Linear => l.linear,
        }
    }

    /// Docs, drafts and events go to Google; Linear doesn't.
    pub fn is_google(self) -> bool {
        !matches!(self, Kind::Linear)
    }
}

/// JOB-16: where new Docs go. Never the top of My Drive: with no output
/// folder (the per-user overlay already drops one equal to the projects
/// folder), Doc writes refuse with `409 OUTPUT_FOLDER_REQUIRED`.
pub fn require_output_folder(state: &AppState) -> Result<String, AppError> {
    state
        .config
        .google_drive_output_folder_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .filter(|out| {
            state
                .config
                .google_drive_projects_folder_id
                .as_deref()
                .map(str::trim)
                != Some(*out)
        })
        .map(str::to_string)
        .ok_or_else(|| {
            AppError::ConflictCode(
                "OUTPUT_FOLDER_REQUIRED",
                "Choose an output folder in Settings \u{2192} Connections first. \
                 Docs are never created at the top of My Drive."
                    .into(),
            )
        })
}

/// Refuses with `403 GOOGLE_WRITES_DISABLED` while the kill switch is off.
/// Called before anything is reserved, so a refusal uses up no limit.
pub fn ensure_google_writes(state: &AppState) -> Result<(), AppError> {
    if state.config.google_writes_enabled {
        Ok(())
    } else {
        Err(AppError::ForbiddenCode(
            "GOOGLE_WRITES_DISABLED",
            "Writing to Google is turned off on this server (GOOGLE_WRITES_ENABLED is not true). \
             Nothing was created."
                .into(),
        ))
    }
}

/// Count-then-insert must not interleave between two requests.
static RESERVE_LOCK: Mutex<()> = Mutex::const_new(());

const COUNTED: &str = "status IN ('started', 'done', 'failed')";

fn hours_ago(hours: i64) -> String {
    (chrono::Utc::now() - chrono::Duration::hours(hours))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

async fn used_within(state: &AppState, kind: Kind, hours: i64) -> Result<u32, AppError> {
    let n: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT COUNT(*) FROM outside_writes WHERE kind = ?1 AND created_at >= ?2 AND {COUNTED}"
    )))
    .bind(kind.as_str())
    .bind(hours_ago(hours))
    .fetch_one(&state.pool)
    .await?;
    Ok(n.max(0) as u32)
}

pub async fn used_today(state: &AppState, kind: Kind) -> Result<u32, AppError> {
    used_within(state, kind, 24).await
}

/// A repeated key within 24 hours: the first write's links, or a note that
/// it is still running. Failed or released rows don't block a retry from the
/// same dialog.
async fn earlier_write(
    state: &AppState,
    kind: Kind,
    key: &str,
) -> Result<Option<String>, AppError> {
    let rows: Vec<(String, Option<String>)> = sqlx::query_as(
        "SELECT status, target_url FROM outside_writes
         WHERE kind = ?1 AND idempotency_key = ?2 AND created_at >= ?3
           AND status IN ('started', 'done')
         ORDER BY created_at ASC",
    )
    .bind(kind.as_str())
    .bind(key)
    .bind(hours_ago(24))
    .fetch_all(&state.pool)
    .await?;
    if rows.is_empty() {
        return Ok(None);
    }
    let links: Vec<String> = rows.iter().filter_map(|(_, url)| url.clone()).collect();
    let still_running = rows.iter().any(|(status, _)| status == "started");
    let mut msg = String::from("This confirm was already sent, so nothing new was created.");
    if !links.is_empty() {
        msg.push_str(&format!(" Created earlier: {}.", links.join(" and ")));
    } else if still_running {
        msg.push_str(" The first request is still running; refresh in a moment.");
    }
    Ok(Some(msg))
}

/// Reserved rows for `n` writes. Finish each slot with `done` or `failed`;
/// `release_rest` marks slots never attempted as `released`.
pub struct Reservation {
    pool: sqlx::SqlitePool,
    ids: Vec<String>,
}

/// Reserves `n` writes of `kind` for the caller, or refuses with 429.
pub async fn reserve(
    state: &AppState,
    kind: Kind,
    n: u32,
    job_id: Option<&str>,
    title: &str,
) -> Result<Reservation, AppError> {
    reserve_keyed(state, kind, n, job_id, title, None).await
}

/// [`reserve`] for a confirmed request. A key already used for this kind in
/// the last 24 hours refuses with `409 ALREADY_WRITTEN`, naming the first
/// write's links, so a retry or double click makes nothing new.
pub async fn reserve_keyed(
    state: &AppState,
    kind: Kind,
    n: u32,
    job_id: Option<&str>,
    title: &str,
    key: Option<&str>,
) -> Result<Reservation, AppError> {
    if kind.is_google() {
        ensure_google_writes(state)?;
    }
    let limit = kind.limit(state);
    if limit == 0 {
        return Err(AppError::RateLimitedCode(
            "OUTSIDE_WRITE_LIMIT",
            format!(
                "Creating {} is turned off (OUTSIDE_WRITE_LIMIT_{} = 0).",
                kind.noun(2),
                kind.as_str().to_ascii_uppercase()
            ),
        ));
    }
    let _guard = RESERVE_LOCK.lock().await;
    if let Some(key) = key {
        if let Some(msg) = earlier_write(state, kind, key).await? {
            return Err(AppError::ConflictCode("ALREADY_WRITTEN", msg));
        }
    }
    if kind == Kind::Doc {
        let hourly = state.config.outside_write_limits.docs_hourly;
        let used_hour = used_within(state, kind, 1).await?;
        if used_hour + n > hourly {
            let frees_at = next_free_at(state, kind, 1, used_hour + n - hourly).await?;
            return Err(AppError::RateLimitedCode(
                "OUTSIDE_WRITE_LIMIT",
                format!(
                    "Hourly limit reached: {hourly} {} per hour. This needs {n}; {} left. \
                     The next one frees up at {frees_at}.",
                    kind.noun(hourly),
                    hourly.saturating_sub(used_hour)
                ),
            ));
        }
    }
    let used = used_today(state, kind).await?;
    if used + n > limit {
        let frees_at = next_free_at(state, kind, 24, used + n - limit).await?;
        let wanted = if n == 1 {
            String::new()
        } else {
            format!(" This needs {n}; {} left.", limit.saturating_sub(used))
        };
        return Err(AppError::RateLimitedCode(
            "OUTSIDE_WRITE_LIMIT",
            format!(
                "Daily limit reached: {limit} {} per 24 hours.{wanted} The next one frees up at {frees_at}.",
                kind.noun(limit)
            ),
        ));
    }
    let title: String = title.chars().take(200).collect();
    let mut ids = Vec::with_capacity(n as usize);
    for _ in 0..n {
        let id = new_id();
        sqlx::query(
            "INSERT INTO outside_writes (id, created_at, kind, job_id, title, status, idempotency_key) VALUES (?1, ?2, ?3, ?4, ?5, 'started', ?6)",
        )
        .bind(&id)
        .bind(now_iso())
        .bind(kind.as_str())
        .bind(job_id)
        .bind(&title)
        .bind(key)
        .execute(&state.pool)
        .await?;
        ids.push(id);
    }
    Ok(Reservation {
        pool: state.pool.clone(),
        ids,
    })
}

/// When the `nth` oldest counted row of the last `hours` ages out (UTC).
async fn next_free_at(
    state: &AppState,
    kind: Kind,
    hours: i64,
    nth: u32,
) -> Result<String, AppError> {
    let created: Option<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT created_at FROM outside_writes WHERE kind = ?1 AND created_at >= ?2 AND {COUNTED}
         ORDER BY created_at ASC LIMIT 1 OFFSET ?3"
    )))
    .bind(kind.as_str())
    .bind(hours_ago(hours))
    .bind(i64::from(nth.saturating_sub(1)))
    .fetch_optional(&state.pool)
    .await?;
    Ok(created
        .and_then(|c| chrono::DateTime::parse_from_rfc3339(&c).ok())
        .map(|t| {
            (t + chrono::Duration::hours(hours))
                .with_timezone(&chrono::Utc)
                .format("%H:%M UTC")
                .to_string()
        })
        .unwrap_or_else(|| "a later time".into()))
}

impl Reservation {
    pub async fn done(
        &self,
        slot: usize,
        title: &str,
        target_id: Option<&str>,
        target_url: Option<&str>,
    ) {
        let Some(id) = self.ids.get(slot) else { return };
        let title: String = title.chars().take(200).collect();
        let res = sqlx::query(
            "UPDATE outside_writes SET status = 'done', title = ?1, target_id = ?2, target_url = ?3, finished_at = ?4 WHERE id = ?5",
        )
        .bind(title)
        .bind(target_id)
        .bind(target_url)
        .bind(now_iso())
        .bind(id)
        .execute(&self.pool)
        .await;
        if let Err(err) = res {
            tracing::warn!(error = %err, "could not finish an outside-write record");
        }
    }

    pub async fn failed(&self, slot: usize, error: &str) {
        let Some(id) = self.ids.get(slot) else { return };
        let error: String = error.chars().take(300).collect();
        let res = sqlx::query(
            "UPDATE outside_writes SET status = 'failed', error = ?1, finished_at = ?2 WHERE id = ?3",
        )
        .bind(error)
        .bind(now_iso())
        .bind(id)
        .execute(&self.pool)
        .await;
        if let Err(err) = res {
            tracing::warn!(error = %err, "could not finish an outside-write record");
        }
    }

    /// Slots still `started` were never attempted: they stop counting.
    pub async fn release_rest(&self) {
        for id in &self.ids {
            let res = sqlx::query(
                "UPDATE outside_writes SET status = 'released', finished_at = ?1 WHERE id = ?2 AND status = 'started'",
            )
            .bind(now_iso())
            .bind(id)
            .execute(&self.pool)
            .await;
            if let Err(err) = res {
                tracing::warn!(error = %err, "could not release an outside-write record");
            }
        }
    }
}

// ---- GET /api/outside-writes ----

#[derive(Debug, Serialize, FromRow, ToSchema)]
pub struct OutsideWriteRow {
    pub id: String,
    pub created_at: String,
    /// `doc`, `draft`, `event` or `linear`.
    pub kind: String,
    pub job_id: Option<String>,
    pub title: String,
    /// `started`, `done`, `failed` or `released`.
    pub status: String,
    pub target_url: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct OutsideWriteUsage {
    pub kind: Kind,
    /// Counted writes in the last 24 hours.
    pub used: u32,
    /// `0` means turned off.
    pub limit: u32,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct OutsideWritesResponse {
    pub usage: Vec<OutsideWriteUsage>,
    pub writes: Vec<OutsideWriteRow>,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct OutsideWritesQuery {
    /// Most recent first; 1–200, default 50.
    pub limit: Option<i64>,
}

#[utoipa::path(
    get,
    path = "/api/outside-writes",
    params(OutsideWritesQuery),
    responses(
        (status = 200, description = "Your recent writes to Google and Linear, and today's usage against each limit", body = OutsideWritesResponse)
    ),
    tag = "outside-writes"
)]
pub async fn list_outside_writes(
    crate::users::UserState(state): crate::users::UserState,
    axum::extract::Query(q): axum::extract::Query<OutsideWritesQuery>,
) -> Result<axum::Json<OutsideWritesResponse>, AppError> {
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    let writes = sqlx::query_as::<_, OutsideWriteRow>(
        "SELECT id, created_at, kind, job_id, title, status, target_url, error
         FROM outside_writes WHERE status != 'released' ORDER BY created_at DESC LIMIT ?1",
    )
    .bind(limit)
    .fetch_all(&state.pool)
    .await?;
    let mut usage = Vec::with_capacity(Kind::ALL.len());
    for kind in Kind::ALL {
        usage.push(OutsideWriteUsage {
            kind,
            used: used_today(&state, kind).await?,
            limit: kind.limit(&state),
        });
    }
    Ok(axum::Json(OutsideWritesResponse { usage, writes }))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new().route(
        "/api/outside-writes",
        axum::routing::get(list_outside_writes),
    )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(list_outside_writes))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::{AppConfig, OutsideWriteLimits},
        db::init_pool,
    };

    async fn state(docs: u32) -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        AppState::for_test(
            pool,
            AppConfig {
                outside_write_limits: OutsideWriteLimits {
                    docs,
                    ..OutsideWriteLimits::default()
                },
                ..AppConfig::default()
            },
            Arc::new(MockAiProvider),
        )
    }

    fn code(err: AppError) -> &'static str {
        err.status_and_code().1
    }

    #[tokio::test]
    async fn counts_failures_releases_and_refuses_at_the_limit() {
        let st = state(3).await;
        let r = reserve(&st, Kind::Doc, 2, Some("job-1"), "Tailor")
            .await
            .unwrap();
        r.done(
            0,
            "Resume",
            Some("d1"),
            Some("https://docs.google.com/document/d/d1"),
        )
        .await;
        r.failed(1, "drive said no").await;
        assert_eq!(used_today(&st, Kind::Doc).await.unwrap(), 2);

        // Needs 2 with only 1 left: refused before anything is written.
        let err = reserve(&st, Kind::Doc, 2, None, "Tailor")
            .await
            .err()
            .unwrap();
        assert_eq!(code(err), "OUTSIDE_WRITE_LIMIT");
        assert_eq!(used_today(&st, Kind::Doc).await.unwrap(), 2);

        // A slot never attempted stops counting.
        let r = reserve(&st, Kind::Doc, 1, None, "Profile").await.unwrap();
        r.release_rest().await;
        assert_eq!(used_today(&st, Kind::Doc).await.unwrap(), 2);

        let r = reserve(&st, Kind::Doc, 1, None, "Profile").await.unwrap();
        r.done(0, "Profile", None, None).await;
        let err = reserve(&st, Kind::Doc, 1, None, "One more")
            .await
            .err()
            .unwrap();
        assert_eq!(
            err.status_and_code().0,
            axum::http::StatusCode::TOO_MANY_REQUESTS
        );
        assert!(
            err.to_string().contains("3 Google Docs per 24 hours"),
            "{err}"
        );

        // Other kinds have their own limits.
        assert!(reserve(&st, Kind::Event, 1, None, "Reminder").await.is_ok());

        // Rows older than 24 hours stop counting.
        sqlx::query(
            "UPDATE outside_writes SET created_at = '2020-01-01T00:00:00.000Z' WHERE kind = 'doc'",
        )
        .execute(&st.pool)
        .await
        .unwrap();
        assert_eq!(used_today(&st, Kind::Doc).await.unwrap(), 0);
    }

    #[tokio::test]
    async fn a_zero_limit_turns_a_kind_off() {
        let st = state(0).await;
        let err = reserve(&st, Kind::Doc, 1, None, "x").await.err().unwrap();
        assert_eq!(code(err), "OUTSIDE_WRITE_LIMIT");
        let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM outside_writes")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(n, 0);
    }

    #[tokio::test]
    async fn the_list_shows_rows_and_usage() {
        let st = state(12).await;
        let r = reserve(&st, Kind::Draft, 1, Some("job-9"), "Follow-up")
            .await
            .unwrap();
        r.done(0, "Follow-up", Some("draft-1"), None).await;
        let r = reserve(&st, Kind::Doc, 1, None, "Never tried")
            .await
            .unwrap();
        r.release_rest().await;
        let res = list_outside_writes(
            crate::users::UserState(st.clone()),
            axum::extract::Query(OutsideWritesQuery { limit: None }),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(res.writes.len(), 1);
        assert_eq!(res.writes[0].kind, "draft");
        let draft = res.usage.iter().find(|u| u.kind == Kind::Draft).unwrap();
        assert_eq!((draft.used, draft.limit), (1, 30));
        let doc = res.usage.iter().find(|u| u.kind == Kind::Doc).unwrap();
        assert_eq!((doc.used, doc.limit), (0, 12));
    }

    async fn rows(st: &AppState) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM outside_writes")
            .fetch_one(&st.pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn the_kill_switch_refuses_google_writes_before_reserving() {
        let mut st = state(12).await;
        let mut config = (*st.config).clone();
        config.google_writes_enabled = false;
        st.config = Arc::new(config);
        for kind in [Kind::Doc, Kind::Draft, Kind::Event] {
            let err = reserve(&st, kind, 1, None, "x").await.err().unwrap();
            assert_eq!(code(err), "GOOGLE_WRITES_DISABLED");
        }
        assert_eq!(rows(&st).await, 0);
        // Linear isn't Google.
        assert!(reserve(&st, Kind::Linear, 1, None, "Applied").await.is_ok());
    }

    #[tokio::test]
    async fn the_hourly_cap_limits_docs_before_the_daily_one() {
        let st = state(12).await;
        let r = reserve(&st, Kind::Doc, 4, None, "Move").await.unwrap();
        r.done(0, "a", None, None).await;
        // 1 of 5 left this hour: a 2-Doc tailor is refused before either Doc.
        let err = reserve(&st, Kind::Doc, 2, Some("job-1"), "Tailor")
            .await
            .err()
            .unwrap();
        assert!(err.to_string().contains("Hourly limit reached"), "{err}");
        assert_eq!(code(err), "OUTSIDE_WRITE_LIMIT");
        assert_eq!(rows(&st).await, 4);
        assert!(reserve(&st, Kind::Doc, 1, None, "One").await.is_ok());
        // Rows older than an hour stop counting toward the hourly cap only.
        sqlx::query("UPDATE outside_writes SET created_at = ?1")
            .bind(hours_ago(2))
            .execute(&st.pool)
            .await
            .unwrap();
        assert!(reserve(&st, Kind::Doc, 2, None, "Tailor").await.is_ok());
        assert_eq!(used_today(&st, Kind::Doc).await.unwrap(), 7);
    }

    #[tokio::test]
    async fn a_repeated_key_returns_the_first_write() {
        let st = state(12).await;
        let r = reserve_keyed(&st, Kind::Doc, 2, Some("job-1"), "Tailor", Some("k-1"))
            .await
            .unwrap();
        r.done(
            0,
            "Resume",
            Some("d1"),
            Some("https://docs.google.com/document/d/d1"),
        )
        .await;
        r.done(
            1,
            "Cover",
            Some("d2"),
            Some("https://docs.google.com/document/d/d2"),
        )
        .await;
        let err = reserve_keyed(&st, Kind::Doc, 2, Some("job-1"), "Tailor", Some("k-1"))
            .await
            .err()
            .unwrap();
        assert!(err.to_string().contains("document/d/d2"), "{err}");
        assert_eq!(code(err), "ALREADY_WRITTEN");
        assert_eq!(rows(&st).await, 2);
        // A failed write can be retried with the same key.
        let r = reserve_keyed(&st, Kind::Draft, 1, None, "Draft", Some("k-f"))
            .await
            .unwrap();
        r.failed(0, "gmail said no").await;
        assert!(
            reserve_keyed(&st, Kind::Draft, 1, None, "Draft", Some("k-f"))
                .await
                .is_ok()
        );
        // A released key can be used again; another key is a new write.
        let r = reserve_keyed(&st, Kind::Event, 1, None, "Reminder", Some("k-2"))
            .await
            .unwrap();
        r.release_rest().await;
        assert!(
            reserve_keyed(&st, Kind::Event, 1, None, "Reminder", Some("k-2"))
                .await
                .is_ok()
        );
        assert!(
            reserve_keyed(&st, Kind::Doc, 1, None, "Profile", Some("k-3"))
                .await
                .is_ok()
        );
    }
}
