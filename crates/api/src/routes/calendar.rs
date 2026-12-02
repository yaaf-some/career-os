//! Calendar events (`VEVENT`) and follow-up reminders (`VTODO`) via Radicale CalDAV (EVO-26).

use axum::{extract::Path, Json};
use chrono::{DateTime, Duration, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    db::{new_id, now_iso},
    error::{AppError, ErrorResponse},
    routes::{
        jobs::{get_job, JobDetailResponse},
        tracker::{ensure_application, ensure_job},
    },
    state::{AppState, UserState},
    sync::caldav::{
        delete_event_best_effort, push_event_best_effort, push_or_delete_todo_best_effort,
        upsert_open_todo_for_followup,
    },
};

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarReminderRequest {
    pub title: String,
    /// RFC 3339 start time; events default to 30 minutes.
    pub starts_at: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub location: Option<String>,
    /// `followup` (default, sets application follow-up date & Apple Reminders VTODO), `prep` or `interview` (Apple Calendar VEVENT).
    pub kind: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeleteCalendarEventResponse {
    pub deleted: String,
}

#[utoipa::path(
    post,
    path = "/api/jobs/{id}/calendar-reminder",
    params(("id" = String, Path, description = "Job UUID")),
    request_body = CalendarReminderRequest,
    responses(
        (status = 200, description = "Calendar event or follow-up reminder saved and queued for Radicale CalDAV", body = JobDetailResponse),
        (status = 400, description = "Invalid time, title, location or kind", body = ErrorResponse),
        (status = 404, description = "Job not found", body = ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn create_calendar_reminder(
    UserState(state): UserState,
    Path(job_id): Path<String>,
    Json(req): Json<CalendarReminderRequest>,
) -> Result<Json<JobDetailResponse>, AppError> {
    let title = req.title.trim();
    if title.is_empty() || title.chars().count() > 200 || req.notes.chars().count() > 8_000 {
        return Err(AppError::BadRequest(
            "title is required (max 200 chars)".into(),
        ));
    }
    let kind = req.kind.as_deref().unwrap_or("followup");
    if !matches!(kind, "followup" | "prep" | "interview") {
        return Err(AppError::BadRequest(format!("invalid kind: {kind}")));
    }
    let location = req
        .location
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if location
        .as_deref()
        .is_some_and(|loc| loc.chars().count() > 300)
    {
        return Err(AppError::BadRequest(
            "location is too long (max 300 chars)".into(),
        ));
    }
    let start = DateTime::parse_from_rfc3339(&req.starts_at)
        .map_err(|_| AppError::BadRequest("startsAt must be an RFC 3339 time".into()))?
        .with_timezone(&Utc);
    let starts_at = start.to_rfc3339_opts(SecondsFormat::Secs, true);
    let ends_at = (start + Duration::minutes(30)).to_rfc3339_opts(SecondsFormat::Secs, true);

    ensure_job(&state, &job_id).await?;
    let app_id = ensure_application(&state, &job_id).await?;
    let notes = (!req.notes.trim().is_empty()).then_some(req.notes.trim());
    let now = now_iso();

    if kind == "followup" {
        sqlx::query("UPDATE applications SET next_followup_at = ?1, updated_at = ?2 WHERE id = ?3")
            .bind(&starts_at)
            .bind(&now)
            .bind(&app_id)
            .execute(&state.pool)
            .await?;

        if let Some(todo_id) = upsert_open_todo_for_followup(
            &state.pool,
            &app_id,
            Some(&starts_at),
            Some(title),
            notes,
        )
        .await?
        {
            push_or_delete_todo_best_effort(&state, &todo_id).await;
        }
    } else {
        let event_id = new_id();
        let caldav_uid = format!("career-os-evt-{}", new_id());
        let gcal_event_id = format!("caldav:{caldav_uid}");

        sqlx::query(
            r#"
            INSERT INTO calendar_events (
                id, gcal_event_id, caldav_uid, application_id, kind, title,
                starts_at, ends_at, location, notes, source, sync_state, updated_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'caldav', 'pending_push', ?11)
            "#,
        )
        .bind(&event_id)
        .bind(&gcal_event_id)
        .bind(&caldav_uid)
        .bind(&app_id)
        .bind(kind)
        .bind(title)
        .bind(&starts_at)
        .bind(&ends_at)
        .bind(location.as_deref())
        .bind(notes)
        .bind(&now)
        .execute(&state.pool)
        .await?;

        push_event_best_effort(&state, &event_id).await;
    }

    get_job(UserState(state), Path(job_id)).await
}

#[utoipa::path(
    delete,
    path = "/api/calendar-events/{id}",
    params(("id" = String, Path, description = "Calendar event UUID")),
    responses(
        (status = 200, description = "Calendar event deleted locally and queued/deleted in Radicale", body = DeleteCalendarEventResponse),
        (status = 404, description = "Calendar event not found", body = ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn delete_calendar_event(
    UserState(state): UserState,
    Path(id): Path<String>,
) -> Result<Json<DeleteCalendarEventResponse>, AppError> {
    if !delete_event_best_effort(&state, &id).await? {
        return Err(AppError::NotFound(format!("calendar event {id} not found")));
    }
    Ok(Json(DeleteCalendarEventResponse { deleted: id }))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route(
            "/api/jobs/{id}/calendar-reminder",
            axum::routing::post(create_calendar_reminder),
        )
        .route(
            "/api/calendar-events/{id}",
            axum::routing::delete(delete_calendar_event),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(create_calendar_reminder, delete_calendar_event))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::{
        body::Bytes,
        extract::{Request, State},
        http::{HeaderMap, StatusCode},
        response::{IntoResponse, Response},
        Router,
    };
    use tokio::net::TcpListener;

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::{AppConfig, CaldavConfig},
        db::init_pool,
        integrations::caldav::CaldavClient,
    };

    #[derive(Default)]
    struct FakeCaldav {
        seen: Vec<String>,
        bodies: Vec<String>,
        fail: bool,
    }

    async fn fake_radicale(
        State(st): State<Arc<Mutex<FakeCaldav>>>,
        headers: HeaderMap,
        req: Request,
    ) -> Response {
        let method = req.method().as_str().to_string();
        let path = req.uri().path().to_string();
        let bytes: Bytes = axum::body::to_bytes(req.into_body(), 1024 * 1024)
            .await
            .unwrap_or_default();
        let body = String::from_utf8_lossy(&bytes).to_string();
        let mut s = st.lock().unwrap();
        s.seen.push(format!("{method} {path}"));
        if !body.is_empty() {
            s.bodies.push(body);
        }
        if s.fail {
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        }
        match method.as_str() {
            "PROPFIND" => {
                let _ = headers.get("depth");
                (
                    StatusCode::MULTI_STATUS,
                    r#"<?xml version="1.0"?><multistatus xmlns="DAV:"/>"#,
                )
                    .into_response()
            }
            "PUT" => (
                [(axum::http::header::ETAG, "\"etag-1\"")],
                StatusCode::CREATED,
            )
                .into_response(),
            "DELETE" => StatusCode::NO_CONTENT.into_response(),
            _ => StatusCode::OK.into_response(),
        }
    }

    async fn state(radicale_url: Option<String>) -> (AppState, Arc<Mutex<FakeCaldav>>) {
        let fake = Arc::new(Mutex::new(FakeCaldav::default()));
        let base = if radicale_url.is_some() {
            radicale_url
        } else {
            None
        };
        let caldav_cfg = CaldavConfig {
            url: base,
            username: Some("demo_user".into()),
            password: Some("secret".into()),
            ..CaldavConfig::default()
        };
        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES ('job-1','k1','https://jobs.example.com/1','Example Co','Engineer','manual')",
        )
        .execute(&pool)
        .await
        .unwrap();
        let cfg = AppConfig {
            scheduler_enabled: false,
            caldav: caldav_cfg.clone(),
            ..AppConfig::default()
        };
        let st = AppState::for_test(pool, cfg, Arc::new(MockAiProvider));
        st.live
            .update(|set| set.caldav = CaldavClient::from_config(&caldav_cfg));
        (st, fake)
    }

    async fn start_fake() -> (String, Arc<Mutex<FakeCaldav>>) {
        let fake = Arc::new(Mutex::new(FakeCaldav::default()));
        let app = Router::new()
            .fallback(fake_radicale)
            .with_state(fake.clone());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}"), fake)
    }

    #[tokio::test]
    async fn interview_writes_vevent_with_location_and_followup_writes_vtodo() {
        let (base, fake) = start_fake().await;
        let (st, _) = state(Some(base)).await;
        let caldav_cfg = st.config.caldav.clone();
        st.live
            .update(|set| set.caldav = CaldavClient::from_config(&caldav_cfg));

        // Interview -> VEVENT in calendar_events + pushed to Radicale.
        let d = create_calendar_reminder(
            UserState(st.clone()),
            Path("job-1".into()),
            Json(CalendarReminderRequest {
                title: "Example Co: System Design".into(),
                starts_at: "2026-12-01T09:00:00-08:00".into(),
                notes: "Focus on reliability".into(),
                location: Some("Zoom Room A".into()),
                kind: Some("interview".into()),
            }),
        )
        .await
        .unwrap()
        .0;

        assert_eq!(d.calendar_events.len(), 1);
        let evt = &d.calendar_events[0];
        assert_eq!(evt.kind, "interview");
        assert_eq!(evt.location.as_deref(), Some("Zoom Room A"));
        assert_eq!(evt.source, "caldav");
        assert_eq!(evt.sync_state, "synced");
        assert_eq!(evt.starts_at, "2026-12-01T17:00:00Z");

        // Follow-up -> VTODO in caldav_todos + next_followup_at, no extra calendar_event.
        let d2 = create_calendar_reminder(
            UserState(st.clone()),
            Path("job-1".into()),
            Json(CalendarReminderRequest {
                title: "Follow up with Example Co".into(),
                starts_at: "2026-12-05T15:00:00Z".into(),
                notes: "Ping recruiter".into(),
                location: None,
                kind: None,
            }),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(d2.calendar_events.len(), 1);
        assert_eq!(
            d2.application.as_ref().unwrap().next_followup_at.as_deref(),
            Some("2026-12-05T15:00:00Z")
        );
        let todos: Vec<(String, String)> =
            sqlx::query_as("SELECT status, sync_state FROM caldav_todos")
                .fetch_all(&st.pool)
                .await
                .unwrap();
        assert_eq!(todos, [("needs_action".into(), "synced".into())]);

        // Delete event removes locally and sends DELETE to Radicale.
        let del = delete_calendar_event(UserState(st.clone()), Path(evt.id.clone()))
            .await
            .unwrap()
            .0;
        assert_eq!(del.deleted, evt.id);
        let remaining: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM calendar_events")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(remaining, 0);
        let seen = fake.lock().unwrap().seen.clone();
        assert!(seen
            .iter()
            .any(|l| l.starts_with("PUT /demo_user/interviews/")));
        assert!(seen
            .iter()
            .any(|l| l.starts_with("PUT /demo_user/followups/")));
        assert!(seen
            .iter()
            .any(|l| l.starts_with("DELETE /demo_user/interviews/")));
    }

    #[tokio::test]
    async fn unconfigured_caldav_succeeds_locally_and_queues_pending_push() {
        let (st, _) = state(None).await;
        let d = create_calendar_reminder(
            UserState(st.clone()),
            Path("job-1".into()),
            Json(CalendarReminderRequest {
                title: "Prep".into(),
                starts_at: "2026-12-02T09:00:00Z".into(),
                notes: String::new(),
                location: None,
                kind: Some("prep".into()),
            }),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(d.calendar_events[0].sync_state, "pending_push");
        assert_eq!(d.application.unwrap().next_followup_at, None);

        // Validation errors return 400.
        for (starts_at, kind) in [("tomorrow", None), ("2026-12-02T09:00:00Z", Some("party"))] {
            let err = create_calendar_reminder(
                UserState(st.clone()),
                Path("job-1".into()),
                Json(CalendarReminderRequest {
                    title: "x".into(),
                    starts_at: starts_at.into(),
                    notes: String::new(),
                    location: None,
                    kind: kind.map(str::to_string),
                }),
            )
            .await
            .unwrap_err();
            assert_eq!(err.status_and_code().1, "BAD_REQUEST");
        }
    }
}
