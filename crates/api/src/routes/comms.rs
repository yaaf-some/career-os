//! Apple Mail drafts for a job (`EVO-27a`, `ADR-011`).
//!
//! IMAP is **drafts only**: this module never sends email; confirmed drafts
//! append to the user's IMAP `\Drafts` mailbox (`\Draft \Seen`) so the user
//! can review and send from Apple Mail.

use axum::{extract::Path, Json};
use serde::Deserialize;
use utoipa::ToSchema;

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    integrations::imap::DraftMessage,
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
    /// When true (and IMAP is configured), append the draft to IMAP `\Drafts`. Never sends.
    #[serde(default)]
    pub confirmed: bool,
}

#[utoipa::path(
    post,
    path = "/api/jobs/{id}/email-draft",
    params(("id" = String, Path, description = "Job UUID")),
    request_body = EmailDraftRequest,
    responses(
        (status = 200, description = "Draft saved (and, if confirmed, appended to Apple Mail Drafts; never sent)", body = JobDetailResponse),
        (status = 400, description = "Invalid recipient or too long", body = crate::error::ErrorResponse),
        (status = 404, description = "Job not found", body = crate::error::ErrorResponse),
        (status = 409, description = "MAIL_NOT_CONFIGURED (draft text kept locally)", body = crate::error::ErrorResponse)
    ),
    tag = "tracker"
)]
pub async fn save_email_draft(
    UserState(state): UserState,
    Path(job_id): Path<String>,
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

    // Save locally first so any IMAP refusal or network error never loses the user's text.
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
    .bind(false)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;

    if req.confirmed {
        if !state.imap().is_configured() {
            return Err(AppError::ConflictCode(
                "MAIL_NOT_CONFIGURED",
                "Configure Apple Mail (IMAP) in .env first".into(),
            ));
        }

        let existing_uid: Option<i64> =
            sqlx::query_scalar("SELECT imap_uid FROM email_drafts WHERE application_id = ?1")
                .bind(&app_id)
                .fetch_one(&state.pool)
                .await?;
        let previous_uid = existing_uid.and_then(|u| u32::try_from(u).ok());

        let reply_headers: Option<(Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT message_id, references_header FROM mail_threads \
             WHERE application_id = ?1 AND message_id IS NOT NULL \
             ORDER BY last_message_at DESC, rowid DESC LIMIT 1",
        )
        .bind(&app_id)
        .fetch_optional(&state.pool)
        .await?;
        let (in_reply_to, references) = match reply_headers {
            Some((Some(mid), refs)) => {
                let chained_refs = match refs {
                    Some(existing) if !existing.trim().is_empty() => format!("{existing} {mid}"),
                    _ => mid.clone(),
                };
                (Some(mid), Some(chained_refs))
            }
            _ => (None, None),
        };

        let msg = DraftMessage {
            to: req.to.trim().to_string(),
            subject: req.subject.clone(),
            body: req.body.clone(),
            in_reply_to: in_reply_to.clone(),
            references,
        };
        let appended = state.imap().append_draft(&msg, previous_uid).await?;

        sqlx::query(
            "UPDATE email_drafts \
             SET imap_uid = ?1, imap_message_id = ?2, in_reply_to = ?3, confirmed = 1 \
             WHERE application_id = ?4",
        )
        .bind(appended.uid.map(i64::from))
        .bind(&appended.message_id)
        .bind(&in_reply_to)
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

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::AppConfig,
        db::init_pool,
        integrations::imap::{
            tests::{loopback_config, spawn_mock_imap, MockImapServerState, MockMessage},
            ImapClient,
        },
    };

    async fn state(imap_port: Option<u16>) -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) \
             VALUES ('job-1','k1','https://jobs.example.com/1','Example Co','Engineer','manual')",
        )
        .execute(&pool)
        .await
        .unwrap();

        let st = AppState::for_test(
            pool,
            AppConfig {
                scheduler_enabled: false,
                ..AppConfig::default()
            },
            Arc::new(MockAiProvider),
        );
        if let Some(port) = imap_port {
            st.live
                .update(|set| set.imap = ImapClient::from_loopback_config(loopback_config(port)));
        }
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
    async fn email_draft_saves_locally_then_appends_to_imap_drafts_never_sends() {
        let server_state = Arc::new(Mutex::new(MockImapServerState::default()));
        let (port, handle) = spawn_mock_imap(Arc::clone(&server_state)).await;
        let st = state(Some(port)).await;

        // Unconfirmed: local only, no IMAP call.
        let d = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Json(draft(false, "v1")),
        )
        .await
        .unwrap()
        .0;
        let saved_v1 = d.mail_draft.as_ref().unwrap();
        assert_eq!(saved_v1.body, "v1");
        assert!(!saved_v1.confirmed);
        assert!(saved_v1.imap_uid.is_none());
        assert!(server_state.lock().unwrap().commands.is_empty());

        // Seed a linked mail thread with Message-ID so confirmed draft attaches In-Reply-To.
        let app_id = d.application.as_ref().unwrap().id.clone();
        sqlx::query(
            "INSERT INTO mail_threads (id, thread_id, application_id, message_id, references_header) \
             VALUES ('mt-1', '<root@example.com>', ?1, '<latest@example.com>', '<root@example.com>')",
        )
        .bind(&app_id)
        .execute(&st.pool)
        .await
        .unwrap();

        // Confirmed: append to Drafts, then supersede on update.
        let d2 = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Json(draft(true, "v2")),
        )
        .await
        .unwrap()
        .0;
        let saved_v2 = d2.mail_draft.as_ref().unwrap();
        assert!(saved_v2.confirmed);
        assert!(saved_v2.imap_uid.is_some());
        assert_eq!(
            saved_v2.in_reply_to.as_deref(),
            Some("<latest@example.com>")
        );

        let d3 = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Json(draft(true, "v3")),
        )
        .await
        .unwrap()
        .0;
        assert_ne!(d3.mail_draft.as_ref().unwrap().imap_uid, saved_v2.imap_uid);

        {
            let guard = server_state.lock().unwrap();
            assert_eq!(guard.mailboxes["Apple Drafts"].len(), 1);
            let raw = String::from_utf8_lossy(&guard.mailboxes["Apple Drafts"][0].rfc822);
            assert!(raw.contains("v3"));
            assert!(raw.contains("In-Reply-To: <latest@example.com>"));
            assert!(raw.contains("References: <root@example.com> <latest@example.com>"));
            assert!(guard.commands.iter().all(|c| !c.contains("SEND")));
            let _: &MockMessage = &guard.mailboxes["Apple Drafts"][0];
        }

        // Bad recipient rejected; unknown job is 404.
        let mut bad = draft(true, "x");
        bad.to = "not an email".into();
        let err = save_email_draft(UserState(st.clone()), Path("job-1".into()), Json(bad))
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().1, "BAD_REQUEST");

        let err = save_email_draft(UserState(st), Path("nope".into()), Json(draft(false, "x")))
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().1, "NOT_FOUND");

        handle.abort();
    }

    #[tokio::test]
    async fn email_draft_without_imap_keeps_text_and_returns_409() {
        let st = state(None).await;
        let err = save_email_draft(
            UserState(st.clone()),
            Path("job-1".into()),
            Json(draft(true, "keep me")),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "MAIL_NOT_CONFIGURED");

        let (body, confirmed): (String, bool) =
            sqlx::query_as("SELECT body, confirmed FROM email_drafts")
                .fetch_one(&st.pool)
                .await
                .unwrap();
        assert_eq!(body, "keep me");
        assert!(!confirmed);
    }
}
