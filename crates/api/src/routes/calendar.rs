//! Calendar reminders for a job (JOB-6 PR B).

use axum::{extract::Path, Json};
use chrono::{DateTime, Duration, SecondsFormat, Utc};
use serde::Deserialize;
use utoipa::ToSchema;

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    middleware::confirm::Confirm,
    outside_writes,
    routes::{
        jobs::{get_job, JobDetailResponse},
        tracker::{ensure_application, ensure_job},
    },
    state::{AppState, UserState},
};

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarReminderRequest {
    pub title: String,
    /// RFC 3339 start time; the event lasts 30 minutes.
    pub starts_at: String,
    #[serde(default)]
    pub notes: String,
    /// `followup` (default, also sets the application's follow-up date), `prep` or `interview`.
    pub kind: Option<String>,
}

#[utoipa::path(
    post,
    path = "/api/jobs/{id}/calendar-reminder",
    params(("id" = String, Path, description = "Job UUID")),
    request_body = CalendarReminderRequest,
    responses(
        (status = 200, description = "Google Calendar event created and linked", body = JobDetailResponse),
        (status = 400, description = "Invalid time, title or kind", body = crate::error::ErrorResponse),
        (status = 404, description = "Job not found", body = crate::error::ErrorResponse),
        (status = 409, description = "GOOGLE_NOT_CONNECTED / GOOGLE_RECONNECT_REQUIRED", body = crate::error::ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn create_calendar_reminder(
    UserState(state): UserState,
    Path(job_id): Path<String>,
    confirm: Confirm,
    Json(req): Json<CalendarReminderRequest>,
) -> Result<Json<JobDetailResponse>, AppError> {
    let idempotency_key = confirm.require()?;
    outside_writes::ensure_google_writes(&state)?;
    let title = req.title.trim();
    if title.is_empty() || title.len() > 200 || req.notes.len() > 8_000 {
        return Err(AppError::BadRequest(
            "title is required (max 200 chars)".into(),
        ));
    }
    let kind = req.kind.as_deref().unwrap_or("followup");
    if !matches!(kind, "followup" | "prep" | "interview") {
        return Err(AppError::BadRequest(format!("invalid kind: {kind}")));
    }
    let start = DateTime::parse_from_rfc3339(&req.starts_at)
        .map_err(|_| AppError::BadRequest("startsAt must be an RFC 3339 time".into()))?
        .with_timezone(&Utc);
    let starts_at = start.to_rfc3339_opts(SecondsFormat::Secs, true);
    let ends_at = (start + Duration::minutes(30)).to_rfc3339_opts(SecondsFormat::Secs, true);

    // Google first: a reminder that can't be made must not change the pipeline.
    ensure_job(&state, &job_id).await?;
    let token = state.require_google_access_token().await?;
    let notes = (!req.notes.trim().is_empty()).then_some(req.notes.as_str());
    // JOB-15: counts against the daily Calendar limit.
    let writes = outside_writes::reserve_keyed(
        &state,
        outside_writes::Kind::Event,
        1,
        Some(&job_id),
        &format!("Reminder: {title}"),
        idempotency_key,
    )
    .await?;
    let event = match state
        .calendar
        .create_event(&token, title, notes, &starts_at, &ends_at)
        .await
    {
        Ok(event) => {
            writes
                .done(
                    0,
                    &format!("Reminder: {title}"),
                    Some(&event.id),
                    event.html_link.as_deref(),
                )
                .await;
            event
        }
        Err(err) => {
            writes.failed(0, &err.to_string()).await;
            return Err(err);
        }
    };
    let app_id = ensure_application(&state, &job_id).await?;

    sqlx::query(
        r#"
        INSERT INTO calendar_events (id, gcal_event_id, application_id, kind, title, starts_at, ends_at, html_link, notes)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        ON CONFLICT(gcal_event_id) DO UPDATE SET application_id = excluded.application_id
        "#,
    )
    .bind(new_id())
    .bind(&event.id)
    .bind(&app_id)
    .bind(kind)
    .bind(title)
    .bind(&starts_at)
    .bind(&ends_at)
    .bind(&event.html_link)
    .bind(notes)
    .execute(&state.pool)
    .await?;

    if kind == "followup" {
        sqlx::query("UPDATE applications SET next_followup_at = ?1, updated_at = ?2 WHERE id = ?3")
            .bind(&starts_at)
            .bind(now_iso())
            .bind(&app_id)
            .execute(&state.pool)
            .await?;
    }

    get_job(UserState(state), Path(job_id)).await
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new().route(
        "/api/jobs/{id}/calendar-reminder",
        axum::routing::post(create_calendar_reminder),
    )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(create_calendar_reminder))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::{extract::Request, http::StatusCode, response::IntoResponse, Router};
    use tokio::net::TcpListener;

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::AppConfig,
        crypto::TokenCipher,
        db::init_pool,
        integrations::{
            calendar::CalendarClient,
            gmail::GmailClient,
            google_auth::{store_google_tokens, GoogleTokenResponse},
        },
    };

    /// Fake Calendar (+ Gmail threads for workspace sync test).
    async fn fake_calendar() -> (String, Arc<Mutex<Vec<String>>>) {
        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let log = seen.clone();
        let app = Router::new().fallback(move |req: Request| {
            let log = log.clone();
            async move {
                let line = format!("{} {}", req.method(), req.uri().path());
                log.lock().unwrap().push(line.clone());
                match line.as_str() {
                    "POST /calendars/primary/events" => axum::Json(serde_json::json!({
                        "id": "gcal-1",
                        "htmlLink": "https://calendar.example.com/event/gcal-1",
                        "start": {"dateTime": "2026-12-01T17:00:00Z"},
                        "end": {"dateTime": "2026-12-01T17:30:00Z"}
                    }))
                    .into_response(),
                    "GET /users/me/threads" => {
                        axum::Json(serde_json::json!({"threads": []})).into_response()
                    }
                    "GET /calendars/primary/events" => axum::Json(serde_json::json!({"items": [{
                        "id": "gcal-live",
                        "summary": "Example Co onsite",
                        "htmlLink": "https://calendar.example.com/event/gcal-live",
                        "start": {"dateTime": "2099-01-05T19:00:00+02:00"},
                        "end": {"dateTime": "2099-01-05T20:00:00+02:00"}
                    }]}))
                    .into_response(),
                    _ => StatusCode::NOT_FOUND.into_response(),
                }
            }
        });
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}"), seen)
    }

    async fn state(google_base: &str, connected: bool) -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('job-1','k1','https://jobs.example.com/1','Example Co','Engineer','manual')",
        )
        .execute(&pool)
        .await
        .unwrap();
        let cipher =
            TokenCipher::from_encoded_key(&TokenCipher::generate_random_key_b64()).unwrap();
        if connected {
            store_google_tokens(
                &pool,
                &cipher,
                Some("you@example.com"),
                &GoogleTokenResponse {
                    access_token: "test-access".into(),
                    refresh_token: None,
                    expires_in: Some(3600),
                    token_type: Some("Bearer".into()),
                    scope: None,
                },
            )
            .await
            .unwrap();
        }
        let mut st = AppState::for_test(
            pool,
            AppConfig {
                scheduler_enabled: false,
                ..AppConfig::default()
            },
            Arc::new(MockAiProvider),
        );
        st.cipher = Some(cipher);
        st.gmail = GmailClient::new().with_base_url(google_base.to_string());
        st.calendar = CalendarClient::new().with_base_url(google_base.to_string());
        st
    }

    #[tokio::test]
    async fn calendar_reminder_creates_linked_event_and_sets_follow_up() {
        let (base, seen) = fake_calendar().await;
        let st = state(&base, true).await;
        let d = create_calendar_reminder(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(CalendarReminderRequest {
                title: "Follow up with Example Co".into(),
                starts_at: "2026-12-01T09:00:00-08:00".into(),
                notes: "Ask about the panel".into(),
                kind: None,
            }),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(
            seen.lock().unwrap().as_slice(),
            ["POST /calendars/primary/events"]
        );
        let evt = &d.calendar_events[0];
        assert_eq!(evt.kind, "followup");
        assert_eq!(evt.starts_at, "2026-12-01T17:00:00Z");
        assert_eq!(evt.ends_at, "2026-12-01T17:30:00Z");
        assert_eq!(evt.notes.as_deref(), Some("Ask about the panel"));
        assert_eq!(
            d.application.as_ref().unwrap().next_followup_at.as_deref(),
            Some("2026-12-01T17:00:00Z")
        );

        // Prep reminders don't move the follow-up date; bad input is 400.
        for (starts_at, kind, code) in [
            ("tomorrow", None, "BAD_REQUEST"),
            ("2026-12-02T09:00:00Z", Some("party"), "BAD_REQUEST"),
        ] {
            let err = create_calendar_reminder(
                UserState(st.clone()),
                Path("job-1".into()),
                Confirm::yes(),
                Json(CalendarReminderRequest {
                    title: "x".into(),
                    starts_at: starts_at.into(),
                    notes: String::new(),
                    kind: kind.map(str::to_string),
                }),
            )
            .await
            .unwrap_err();
            assert_eq!(err.status_and_code().1, code);
        }
        let not_connected = state(&base, false).await;
        let err = create_calendar_reminder(
            UserState(not_connected),
            Path("job-1".into()),
            Confirm::yes(),
            Json(CalendarReminderRequest {
                title: "x".into(),
                starts_at: "2026-12-02T09:00:00Z".into(),
                notes: String::new(),
                kind: Some("prep".into()),
            }),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "GOOGLE_NOT_CONNECTED");
    }

    #[tokio::test]
    async fn only_a_created_reminder_adds_the_job_to_the_pipeline() {
        let (base, _seen) = fake_calendar().await;
        let reminder = || CalendarReminderRequest {
            title: "Prep".into(),
            starts_at: "2026-12-02T09:00:00Z".into(),
            notes: String::new(),
            kind: Some("prep".into()),
        };
        let offline = state(&base, false).await;
        create_calendar_reminder(
            UserState(offline.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(reminder()),
        )
        .await
        .unwrap_err();
        let applications: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM applications")
            .fetch_one(&offline.pool)
            .await
            .unwrap();
        assert_eq!(applications, 0);

        let st = state(&base, true).await;
        let d = create_calendar_reminder(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(reminder()),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(d.calendar_events[0].kind, "prep");
        assert_eq!(d.application.unwrap().next_followup_at, None);
        let events: Vec<(String, String)> = sqlx::query_as("SELECT kind, to_value FROM job_events")
            .fetch_all(&st.pool)
            .await
            .unwrap();
        assert_eq!(events, [("stage".into(), "shortlisted".into())]);
    }

    #[tokio::test]
    async fn sync_normalizes_times_and_prunes_events_deleted_in_google() {
        let (base, _seen) = fake_calendar().await;
        let st = state(&base, true).await;
        sqlx::query(
            "INSERT INTO calendar_events (id, gcal_event_id, kind, title, starts_at, ends_at) VALUES
             ('stale','gcal-deleted','prep','Deleted in Google','2099-01-04T10:00:00Z','2099-01-04T10:30:00Z'),
             ('past','gcal-past','interview','Last month','2000-01-01T10:00:00Z','2000-01-01T11:00:00Z')",
        )
        .execute(&st.pool)
        .await
        .unwrap();

        st.sync_google_workspace().await.unwrap();

        let rows: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT gcal_event_id, starts_at, ends_at FROM calendar_events ORDER BY gcal_event_id",
        )
        .fetch_all(&st.pool)
        .await
        .unwrap();
        assert_eq!(
            rows,
            vec![
                (
                    "gcal-live".into(),
                    "2099-01-05T17:00:00Z".into(),
                    "2099-01-05T18:00:00Z".into()
                ),
                (
                    "gcal-past".into(),
                    "2000-01-01T10:00:00Z".into(),
                    "2000-01-01T11:00:00Z".into()
                ),
            ]
        );
    }
}
