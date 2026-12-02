//! Apple Mail IMAP status and manual sync endpoints (`EVO-27a`).
//!
//! Exposes connection state and triggers `run_mail_sync`; secrets
//! (`IMAP_PASSWORD`) remain strictly in `.env` and are never returned.

use axum::Json;
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    error::{AppError, ErrorResponse},
    routes::settings::SyncRunRecord,
    scheduler::run_mail_sync,
    state::{AppState, UserState},
};

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MailStatusResponse {
    pub configured: bool,
    pub host: Option<String>,
    pub inbox_mailbox: String,
    pub drafts_mailbox: Option<String>,
    pub sent_mailbox: Option<String>,
    pub sync_interval_hours: u64,
    pub problems: Vec<String>,
    pub last_sync: Option<String>,
    pub last_run: Option<SyncRunRecord>,
}

#[utoipa::path(
    get,
    path = "/api/mail/status",
    responses(
        (status = 200, description = "Apple Mail IMAP connection state (no credentials) and latest sync run", body = MailStatusResponse)
    ),
    tag = "mail"
)]
pub async fn get_mail_status(
    UserState(state): UserState,
) -> Result<Json<MailStatusResponse>, AppError> {
    let last_run = sqlx::query_as::<_, SyncRunRecord>(
        "SELECT id, run_type, status, items_fetched, items_ingested, items_filtered, \
                items_errored, meta_json, error_message, started_at, finished_at \
         FROM sync_runs \
         WHERE run_type = 'mail_sync' \
         ORDER BY started_at DESC, rowid DESC \
         LIMIT 1",
    )
    .fetch_optional(&state.pool)
    .await?;

    let live = state.integrations();
    let cfg = &live.imap_cfg;
    let last_sync = last_run
        .as_ref()
        .and_then(|r| r.finished_at.clone().or_else(|| Some(r.started_at.clone())));

    Ok(Json(MailStatusResponse {
        configured: state.imap().is_configured(),
        host: cfg.host.clone(),
        inbox_mailbox: cfg.inbox_mailbox.clone(),
        drafts_mailbox: cfg.drafts_mailbox.clone(),
        sent_mailbox: cfg.sent_mailbox.clone(),
        sync_interval_hours: cfg.sync_interval_hours,
        problems: cfg.config_errors.clone(),
        last_sync,
        last_run,
    }))
}

#[utoipa::path(
    post,
    path = "/api/sync/mail",
    responses(
        (status = 200, description = "Ran one Apple Mail IMAP sync and linked threads", body = SyncRunRecord),
        (status = 409, description = "MAIL_NOT_CONFIGURED or SYNC_IN_PROGRESS", body = ErrorResponse)
    ),
    tag = "mail"
)]
pub async fn sync_mail_now(UserState(state): UserState) -> Result<Json<SyncRunRecord>, AppError> {
    Ok(Json(run_mail_sync(&state).await?))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/api/mail/status", axum::routing::get(get_mail_status))
        .route("/api/sync/mail", axum::routing::post(sync_mail_now))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(get_mail_status, sync_mail_now))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::{AppConfig, ImapConfig},
        db::init_pool,
        integrations::imap::{
            tests::{loopback_config, spawn_mock_imap, MockImapServerState, MockMessage},
            ImapClient,
        },
    };

    #[tokio::test]
    async fn mail_status_never_exposes_password_and_sync_mail_runs_against_loopback() {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let cfg = AppConfig {
            scheduler_enabled: false,
            imap: ImapConfig {
                host: Some("imap.example.com".into()),
                port: 993,
                user: Some("you@example.com".into()),
                password: Some("super-secret-imap-password".into()),
                ..Default::default()
            },
            ..Default::default()
        };
        let st = AppState::for_test(pool.clone(), cfg, Arc::new(MockAiProvider));
        let status = get_mail_status(UserState(st)).await.unwrap().0;
        let json_str = serde_json::to_string(&status).unwrap();
        assert!(status.configured);
        assert!(!json_str.contains("super-secret-imap-password"));

        let mut mock_state = MockImapServerState::default();
        mock_state
            .mailboxes
            .get_mut("INBOX")
            .unwrap()
            .push(MockMessage {
                uid: 1,
                rfc822: concat!(
                    "From: Jane <jane@example.com>\r\n",
                    "To: you@example.com\r\n",
                    "Subject: Example Co interview\r\n",
                    "Date: Tue, 01 Dec 2026 10:00:00 +0000\r\n",
                    "Message-ID: <m1@example.com>\r\n\r\n",
                    "Can we talk?"
                )
                .as_bytes()
                .to_vec(),
                flags: Vec::new(),
                has_attachment_bodystructure: false,
                declared_size: None,
            });
        let server_state = Arc::new(Mutex::new(mock_state));
        let (port, handle) = spawn_mock_imap(server_state).await;

        let live = AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider));
        live.live
            .update(|set| set.imap = ImapClient::from_loopback_config(loopback_config(port)));

        let run = sync_mail_now(UserState(live.clone())).await.unwrap().0;
        assert_eq!(run.run_type, "mail_sync");
        assert_eq!(run.status, "succeeded");
        assert_eq!(run.items_fetched, 1);

        let guard = live.mail_sync_lock.lock().await;
        let err = sync_mail_now(UserState(live.clone())).await.unwrap_err();
        assert_eq!(err.status_and_code().1, "SYNC_IN_PROGRESS");
        drop(guard);

        let after = get_mail_status(UserState(live)).await.unwrap().0;
        assert!(after.last_sync.is_some());
        assert_eq!(after.last_run.as_ref().unwrap().items_fetched, 1);

        handle.abort();
    }
}
