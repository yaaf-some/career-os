//! Gmail drafts for a job (JOB-6 PR B).
//! Gmail is **drafts only**: this module never sends mail; the user reviews and
//! sends from Gmail.

use axum::{extract::Path, Json};
use serde::Deserialize;
use utoipa::ToSchema;

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    integrations::gmail::DraftMessage,
    middleware::confirm::Confirm,
    outside_writes,
    routes::{
        contacts::is_email,
        jobs::{get_job, JobDetailResponse},
        tracker::ensure_application,
    },
    state::{AppState, UserState},
};

#[derive(Debug, Deserialize, ToSchema)]
pub struct EmailDraftRequest {
    pub to: String,
    pub subject: String,
    pub body: String,
    /// When true (and Google is connected), save it to Gmail Drafts. Never sends.
    #[serde(default)]
    pub confirmed: bool,
}

#[utoipa::path(
    post,
    path = "/api/jobs/{id}/email-draft",
    params(("id" = String, Path, description = "Job UUID")),
    request_body = EmailDraftRequest,
    responses(
        (status = 200, description = "Draft saved (and, if confirmed, saved to Gmail Drafts; never sent)", body = JobDetailResponse),
        (status = 400, description = "Invalid recipient or too long", body = crate::error::ErrorResponse),
        (status = 404, description = "Job not found", body = crate::error::ErrorResponse),
        (status = 409, description = "GOOGLE_NOT_CONNECTED / GOOGLE_RECONNECT_REQUIRED (draft kept locally)", body = crate::error::ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn save_email_draft(
    UserState(state): UserState,
    Path(job_id): Path<String>,
    confirm: Confirm,
    Json(req): Json<EmailDraftRequest>,
) -> Result<Json<JobDetailResponse>, AppError> {
    if req.subject.len() > 998 || req.body.len() > 100_000 || req.to.len() > 320 {
        return Err(AppError::BadRequest("draft is too long".into()));
    }
    if req.confirmed && !is_email(req.to.trim()) {
        return Err(AppError::BadRequest(
            "recipient must be one email address".into(),
        ));
    }
    let app_id = ensure_application(&state, &job_id).await?;

    sqlx::query(
        r#"
        INSERT INTO email_drafts (id, application_id, to_email, subject, body, confirmed, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        ON CONFLICT(application_id) DO UPDATE SET
            to_email = excluded.to_email,
            subject = excluded.subject,
            body = excluded.body,
            confirmed = excluded.confirmed,
            updated_at = excluded.updated_at
        "#,
    )
    .bind(new_id())
    .bind(&app_id)
    .bind(req.to.trim())
    .bind(&req.subject)
    .bind(&req.body)
    // Only becomes true once Gmail has this exact text.
    .bind(false)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;

    if req.confirmed {
        // Saved locally first, so a refusal here never loses the text. JOB-16:
        // only the Gmail step needs the confirm header and the kill switch.
        let idempotency_key = confirm.require()?;
        outside_writes::ensure_google_writes(&state)?;
        let token = state.require_google_access_token().await?;
        let existing: Option<String> =
            sqlx::query_scalar("SELECT gmail_draft_id FROM email_drafts WHERE application_id = ?1")
                .bind(&app_id)
                .fetch_one(&state.pool)
                .await?;
        let msg = DraftMessage {
            to: req.to.trim(),
            subject: &req.subject,
            body: &req.body,
        };
        // JOB-15: counts against the daily draft limit.
        let writes = outside_writes::reserve_keyed(
            &state,
            outside_writes::Kind::Draft,
            1,
            Some(&job_id),
            &format!("Draft: {}", req.subject),
            idempotency_key,
        )
        .await?;
        let sent = match existing {
            Some(id) => state.gmail.update_draft(&token, &id, &msg).await,
            None => state.gmail.create_draft(&token, &msg).await,
        };
        let draft_id = match sent {
            Ok(id) => {
                writes
                    .done(0, &format!("Draft: {}", req.subject), Some(&id), None)
                    .await;
                id
            }
            Err(err) => {
                writes.failed(0, &err.to_string()).await;
                return Err(err);
            }
        };
        sqlx::query(
            "UPDATE email_drafts SET gmail_draft_id = ?1, confirmed = 1 WHERE application_id = ?2",
        )
        .bind(&draft_id)
        .bind(&app_id)
        .execute(&state.pool)
        .await?;
    }

    get_job(UserState(state), Path(job_id)).await
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new().route(
        "/api/jobs/{id}/email-draft",
        axum::routing::post(save_email_draft),
    )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(save_email_draft))]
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
        routes::calendar::{create_calendar_reminder, CalendarReminderRequest},
    };

    /// Fake Gmail + Calendar. Records every request line; never implements send.
    async fn fake_google() -> (String, Arc<Mutex<Vec<String>>>) {
        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let log = seen.clone();
        let app = Router::new().fallback(move |req: Request| {
            let log = log.clone();
            async move {
                let line = format!("{} {}", req.method(), req.uri().path());
                log.lock().unwrap().push(line.clone());
                match line.as_str() {
                    "POST /users/me/drafts" => {
                        axum::Json(serde_json::json!({"id": "draft-1"})).into_response()
                    }
                    "PUT /users/me/drafts/draft-1" => {
                        axum::Json(serde_json::json!({"id": "draft-1"})).into_response()
                    }
                    "POST /calendars/primary/events" => axum::Json(serde_json::json!({
                        "id": "gcal-1",
                        "htmlLink": "https://calendar.example.com/event/gcal-1",
                        "start": {"dateTime": "2026-12-01T17:00:00Z"},
                        "end": {"dateTime": "2026-12-01T17:30:00Z"}
                    }))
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

    fn draft(confirmed: bool, body: &str) -> EmailDraftRequest {
        EmailDraftRequest {
            to: "recruiting@example.com".into(),
            subject: "Re: next steps".into(),
            body: body.into(),
            confirmed,
        }
    }

    #[tokio::test]
    async fn email_draft_saves_locally_then_to_gmail_drafts_never_sends() {
        let (base, seen) = fake_google().await;
        let st = state(&base, true).await;

        // Unconfirmed: local only, no Google call.
        let d = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(draft(false, "v1")),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(d.email_draft.as_ref().unwrap().body, "v1");
        assert!(d.email_draft.as_ref().unwrap().gmail_draft_id.is_none());
        assert!(seen.lock().unwrap().is_empty());

        // Confirmed: create, then update the same Gmail draft.
        let d = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(draft(true, "v2")),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(
            d.email_draft.as_ref().unwrap().gmail_draft_id.as_deref(),
            Some("draft-1")
        );
        let _ = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(draft(true, "v3")),
        )
        .await
        .unwrap();
        let seen = seen.lock().unwrap().clone();
        assert_eq!(
            seen,
            ["POST /users/me/drafts", "PUT /users/me/drafts/draft-1"]
        );
        assert!(seen.iter().all(|l| !l.contains("send")));

        // Bad recipient rejected when sending to Gmail; unknown job is 404.
        let mut bad = draft(true, "x");
        bad.to = "not an email".into();
        let err = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(bad),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "BAD_REQUEST");
        let err = save_email_draft(
            UserState(st),
            Path("nope".into()),
            Confirm::yes(),
            Json(draft(false, "x")),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "NOT_FOUND");
    }

    #[tokio::test]
    async fn email_draft_without_google_keeps_text_and_returns_409() {
        let (base, seen) = fake_google().await;
        let st = state(&base, false).await;
        let err = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(draft(true, "keep me")),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "GOOGLE_NOT_CONNECTED");
        let body: String = sqlx::query_scalar("SELECT body FROM email_drafts")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(body, "keep me");
        let confirmed: bool = sqlx::query_scalar("SELECT confirmed FROM email_drafts")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert!(!confirmed, "Gmail never got it");
        assert!(seen.lock().unwrap().is_empty());
    }

    /// JOB-16: the kill switch and a missing confirm stop only the Gmail step;
    /// the text is still saved locally.
    #[tokio::test]
    async fn a_refused_gmail_step_still_keeps_the_draft_text() {
        let (base, seen) = fake_google().await;
        let st = state(&base, true).await;
        let mut off = st.clone();
        let mut config = (*off.config).clone();
        config.google.writes_enabled = false;
        off.config = Arc::new(config);
        let err = save_email_draft(
            UserState(off),
            Path("job-1".into()),
            Confirm::yes(),
            Json(draft(true, "kept while off")),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "GOOGLE_WRITES_DISABLED");
        let err = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::default(),
            Json(draft(true, "kept without confirm")),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "CONFIRM_REQUIRED");
        let (body, confirmed): (String, bool) =
            sqlx::query_as("SELECT body, confirmed FROM email_drafts")
                .fetch_one(&st.pool)
                .await
                .unwrap();
        assert_eq!(body, "kept without confirm");
        assert!(!confirmed, "Gmail never got it");
        assert!(seen.lock().unwrap().is_empty());
        let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM outside_writes")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(rows, 0);
    }

    /// JOB-15: every reminder and Gmail draft is recorded with its outcome,
    /// and at the daily limit nothing reaches Google.
    #[tokio::test]
    async fn reminders_and_drafts_are_recorded_and_stop_at_the_limit() {
        let (base, seen) = fake_google().await;
        let mut st = state(&base, true).await;
        let mut cfg = (*st.config).clone();
        cfg.outside_write_limits.events = 1;
        cfg.outside_write_limits.drafts = 1;
        st.config = Arc::new(cfg);
        let reminder = || CalendarReminderRequest {
            title: "Follow up".into(),
            starts_at: "2026-12-01T09:00:00-08:00".into(),
            notes: String::new(),
            kind: None,
        };
        let _ = create_calendar_reminder(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(reminder()),
        )
        .await
        .unwrap();
        let err = create_calendar_reminder(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(reminder()),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "OUTSIDE_WRITE_LIMIT");

        let _ = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(draft(true, "Hi")),
        )
        .await
        .unwrap();
        let err = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            Json(draft(true, "Hi again")),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "OUTSIDE_WRITE_LIMIT");

        // One call each reached Google; the refused ones never did.
        assert_eq!(
            seen.lock().unwrap().as_slice(),
            ["POST /calendars/primary/events", "POST /users/me/drafts"]
        );
        let rows: Vec<(String, String, Option<String>)> = sqlx::query_as(
            "SELECT kind, status, target_id FROM outside_writes ORDER BY created_at",
        )
        .fetch_all(&st.pool)
        .await
        .unwrap();
        assert_eq!(
            rows,
            vec![
                (
                    "event".to_string(),
                    "done".to_string(),
                    Some("gcal-1".to_string())
                ),
                (
                    "draft".to_string(),
                    "done".to_string(),
                    Some("draft-1".to_string())
                ),
            ]
        );
        // The text refused at the limit is still saved locally.
        let body: String = sqlx::query_scalar("SELECT body FROM email_drafts")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(body, "Hi again");
    }
}
