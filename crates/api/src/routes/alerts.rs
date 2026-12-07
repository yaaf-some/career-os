//! Web Push devices and alert preferences (`EVO-27a`).
//!
//! `VAPID_PRIVATE_KEY` and `SMTP_PASSWORD` stay in `.env`; nothing here returns
//! them. The VAPID public key is public by design (the browser needs it).

use axum::{extract::Path, Json};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    alerts::{
        list_targets, load_preferences, push_to_all, save_preferences, AlertPreferences,
        PushSummary,
    },
    db::{new_id, now_iso},
    error::{AppError, ErrorResponse},
    integrations::web_push::PushPayload,
    scanner::http::check_public_https,
    state::{AppState, UserState},
};

const MAX_DEVICES: i64 = 20;
const MAX_ENDPOINT_CHARS: usize = 2048;
const MAX_LABEL_CHARS: usize = 80;

#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct DeviceRecord {
    pub id: String,
    pub device_label: Option<String>,
    pub created_at: String,
    pub last_used_at: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AlertsStatusResponse {
    pub vapid_configured: bool,
    pub vapid_public_key: Option<String>,
    pub subscription_count: i64,
    pub subscriptions: Vec<DeviceRecord>,
    pub smtp_configured: bool,
    pub smtp_digest_enabled: bool,
    pub preferences: AlertPreferences,
    /// Configuration problems that keep push or the digest off until fixed.
    pub problems: Vec<String>,
}

#[utoipa::path(
    get,
    path = "/api/alerts/status",
    responses((status = 200, description = "Push and digest state, registered devices and preferences (no secrets)", body = AlertsStatusResponse)),
    tag = "alerts"
)]
pub async fn get_alerts_status(
    UserState(state): UserState,
) -> Result<Json<AlertsStatusResponse>, AppError> {
    let subscriptions = sqlx::query_as::<_, DeviceRecord>(
        "SELECT id, device_label, created_at, last_used_at FROM push_subscriptions ORDER BY created_at",
    )
    .fetch_all(&state.pool)
    .await?;
    let live = state.integrations();
    let web_push = &live.web_push_cfg;
    let smtp = &live.smtp_cfg;
    let problems = web_push
        .config_errors
        .iter()
        .chain(smtp.config_errors.iter())
        .cloned()
        .collect();
    Ok(Json(AlertsStatusResponse {
        vapid_configured: state.push().is_some(),
        vapid_public_key: state.push().map(|p| p.public_key().to_string()),
        subscription_count: subscriptions.len() as i64,
        subscriptions,
        smtp_configured: smtp.is_configured(),
        smtp_digest_enabled: smtp.digest_enabled && smtp.is_configured(),
        preferences: load_preferences(&state.pool).await?,
        problems,
    }))
}

#[utoipa::path(
    put,
    path = "/api/alerts/preferences",
    request_body = AlertPreferences,
    responses(
        (status = 200, description = "Preferences saved", body = AlertPreferences),
        (status = 400, description = "A value is out of range", body = ErrorResponse)
    ),
    tag = "alerts"
)]
pub async fn put_alert_preferences(
    UserState(state): UserState,
    Json(preferences): Json<AlertPreferences>,
) -> Result<Json<AlertPreferences>, AppError> {
    save_preferences(&state.pool, &preferences).await?;
    Ok(Json(preferences))
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SubscribeRequest {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
    pub device_label: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SubscribeResponse {
    pub id: String,
}

fn decoded_len(value: &str) -> Option<(usize, u8)> {
    let bytes = URL_SAFE_NO_PAD.decode(value.trim_end_matches('=')).ok()?;
    Some((bytes.len(), *bytes.first()?))
}

#[utoipa::path(
    post,
    path = "/api/alerts/push/subscribe",
    request_body = SubscribeRequest,
    responses(
        (status = 200, description = "Device registered (or its keys refreshed)", body = SubscribeResponse),
        (status = 400, description = "The endpoint or keys are not a valid browser subscription", body = ErrorResponse),
        (status = 409, description = "PUSH_NOT_CONFIGURED or too many devices", body = ErrorResponse)
    ),
    tag = "alerts"
)]
pub async fn subscribe_push(
    UserState(state): UserState,
    Json(req): Json<SubscribeRequest>,
) -> Result<Json<SubscribeResponse>, AppError> {
    if state.push().is_none() {
        return Err(AppError::ConflictCode(
            "PUSH_NOT_CONFIGURED",
            "Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT in .env first".into(),
        ));
    }
    let endpoint = req.endpoint.trim();
    if endpoint.is_empty() || endpoint.chars().count() > MAX_ENDPOINT_CHARS {
        return Err(AppError::BadRequest("endpoint has the wrong length".into()));
    }
    // https, the default port, no credentials, no non-public address literal.
    // A host name is checked again, at connect time, on every send.
    check_public_https(endpoint)
        .map_err(|_| AppError::BadRequest("endpoint must be a public https URL".into()))?;
    if !matches!(decoded_len(&req.p256dh), Some((65, 0x04))) {
        return Err(AppError::BadRequest(
            "p256dh must be an uncompressed P-256 key".into(),
        ));
    }
    if !matches!(decoded_len(&req.auth), Some((16, _))) {
        return Err(AppError::BadRequest("auth must be 16 bytes".into()));
    }
    let label = req
        .device_label
        .as_deref()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .map(|l| l.chars().take(MAX_LABEL_CHARS).collect::<String>());

    let existing: Option<String> =
        sqlx::query_scalar("SELECT id FROM push_subscriptions WHERE endpoint = ?1")
            .bind(endpoint)
            .fetch_optional(&state.pool)
            .await?;
    if let Some(id) = existing {
        sqlx::query(
            "UPDATE push_subscriptions SET p256dh = ?1, auth = ?2, device_label = COALESCE(?3, device_label), \
             failure_count = 0 WHERE id = ?4",
        )
        .bind(req.p256dh.trim())
        .bind(req.auth.trim())
        .bind(label)
        .bind(&id)
        .execute(&state.pool)
        .await?;
        return Ok(Json(SubscribeResponse { id }));
    }

    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM push_subscriptions")
        .fetch_one(&state.pool)
        .await?;
    if count >= MAX_DEVICES {
        return Err(AppError::ConflictCode(
            "TOO_MANY_DEVICES",
            format!("at most {MAX_DEVICES} devices; remove one first"),
        ));
    }
    let id = new_id();
    sqlx::query(
        "INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, device_label, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )
    .bind(&id)
    .bind(endpoint)
    .bind(req.p256dh.trim())
    .bind(req.auth.trim())
    .bind(label)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;
    Ok(Json(SubscribeResponse { id }))
}

#[utoipa::path(
    delete,
    path = "/api/alerts/push/subscriptions/{id}",
    params(("id" = String, Path, description = "push_subscriptions row id")),
    responses(
        (status = 204, description = "Device removed"),
        (status = 404, description = "No such device", body = ErrorResponse)
    ),
    tag = "alerts"
)]
pub async fn delete_push_subscription(
    UserState(state): UserState,
    Path(id): Path<String>,
) -> Result<axum::http::StatusCode, AppError> {
    let removed = sqlx::query("DELETE FROM push_subscriptions WHERE id = ?1")
        .bind(&id)
        .execute(&state.pool)
        .await?
        .rows_affected();
    if removed == 0 {
        return Err(AppError::NotFound("no such device".into()));
    }
    Ok(axum::http::StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/alerts/push/test",
    responses(
        (status = 200, description = "One visible test notification sent to every device", body = PushSummary),
        (status = 409, description = "PUSH_NOT_CONFIGURED or NO_DEVICES", body = ErrorResponse)
    ),
    tag = "alerts"
)]
pub async fn send_test_push(UserState(state): UserState) -> Result<Json<PushSummary>, AppError> {
    let push_client = state.push();
    let Some(client) = push_client.as_ref() else {
        return Err(AppError::ConflictCode(
            "PUSH_NOT_CONFIGURED",
            "Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT in .env first".into(),
        ));
    };
    if list_targets(&state.pool).await?.is_empty() {
        return Err(AppError::ConflictCode(
            "NO_DEVICES",
            "Enable push alerts on a device first".into(),
        ));
    }
    let payload = PushPayload::new("Career OS", "Test notification: alerts are working.", "/");
    Ok(Json(push_to_all(&state, client, &payload).await?))
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DigestTestResponse {
    /// Items in the digest that was sent (0 means "nothing today").
    pub items: usize,
}

#[utoipa::path(
    post,
    path = "/api/alerts/digest/test",
    responses(
        (status = 200, description = "Today's digest sent to SMTP_TO, and to no one else", body = DigestTestResponse),
        (status = 409, description = "SMTP_NOT_CONFIGURED", body = ErrorResponse),
        (status = 502, description = "The SMTP server did not accept the message", body = ErrorResponse)
    ),
    tag = "alerts"
)]
pub async fn send_test_digest(
    UserState(state): UserState,
) -> Result<Json<DigestTestResponse>, AppError> {
    let digest = crate::digest::send_test_digest(&state).await?;
    Ok(Json(DigestTestResponse {
        items: digest.replies.len()
            + digest.events.len()
            + digest.followups.len()
            + digest.matches.len(),
    }))
}

pub fn router() -> axum::Router<AppState> {
    use axum::routing::{delete, get, post, put};
    axum::Router::new()
        .route("/api/alerts/status", get(get_alerts_status))
        .route("/api/alerts/preferences", put(put_alert_preferences))
        .route("/api/alerts/push/subscribe", post(subscribe_push))
        .route(
            "/api/alerts/push/subscriptions/{id}",
            delete(delete_push_subscription),
        )
        .route("/api/alerts/push/test", post(send_test_push))
        .route("/api/alerts/digest/test", post(send_test_digest))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    get_alerts_status,
    put_alert_preferences,
    subscribe_push,
    delete_push_subscription,
    send_test_push,
    send_test_digest
))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::AppConfig,
        db::init_pool,
        integrations::web_push::{
            tests::{browser_keys, mock_push_service, vapid_config},
            WebPushClient,
        },
    };

    async fn state(push: bool) -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let config = AppConfig {
            scheduler_enabled: false,
            web_push: if push {
                vapid_config()
            } else {
                Default::default()
            },
            ..Default::default()
        };
        let state = AppState::for_test(pool, config.clone(), Arc::new(MockAiProvider));
        if push {
            state
                .live
                .update(|set| set.push = WebPushClient::loopback(&config.web_push));
        }
        state
    }

    fn request(endpoint: &str) -> SubscribeRequest {
        let (p256dh, auth) = browser_keys();
        SubscribeRequest {
            endpoint: endpoint.into(),
            p256dh,
            auth,
            device_label: Some("  My   iPhone ".into()),
        }
    }

    #[tokio::test]
    async fn subscribe_refuses_unsafe_endpoints_and_bad_keys() {
        let st = state(true).await;
        for endpoint in [
            "http://push.example.com/x",
            "https://127.0.0.1/x",
            "https://192.168.1.4/x",
            "https://100.100.1.1/x",
            "https://push.example.com:8443/x",
            "https://u:p@push.example.invalid/x",
            "not a url",
        ] {
            let err = subscribe_push(UserState(st.clone()), Json(request(endpoint)))
                .await
                .unwrap_err();
            assert!(matches!(err, AppError::BadRequest(_)), "{endpoint}");
        }
        let mut bad = request("https://push.example.com/x");
        bad.p256dh = "AAAA".into();
        assert!(subscribe_push(UserState(st.clone()), Json(bad))
            .await
            .is_err());
        let mut bad = request("https://push.example.com/x");
        bad.auth = "AAAA".into();
        assert!(subscribe_push(UserState(st), Json(bad)).await.is_err());
    }

    #[tokio::test]
    async fn subscribe_needs_vapid_keys() {
        let st = state(false).await;
        let err = subscribe_push(UserState(st), Json(request("https://push.example.com/x")))
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().1, "PUSH_NOT_CONFIGURED");
    }

    #[tokio::test]
    async fn subscribe_upserts_by_endpoint_and_delete_removes() {
        let st = state(true).await;
        let a = subscribe_push(
            UserState(st.clone()),
            Json(request("https://push.example.com/abc")),
        )
        .await
        .unwrap()
        .0;
        let b = subscribe_push(
            UserState(st.clone()),
            Json(request("https://push.example.com/abc")),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(a.id, b.id);

        let status = get_alerts_status(UserState(st.clone())).await.unwrap().0;
        assert_eq!(status.subscription_count, 1);
        assert_eq!(
            status.subscriptions[0].device_label.as_deref(),
            Some("My iPhone")
        );
        assert!(status.vapid_configured);
        let json = serde_json::to_string(&status).unwrap();
        assert!(!json.contains(
            st.integrations()
                .web_push_cfg
                .vapid_private_key
                .as_deref()
                .unwrap()
        ));
        assert!(!json.contains("endpoint"));

        delete_push_subscription(UserState(st.clone()), Path(a.id.clone()))
            .await
            .unwrap();
        let err = delete_push_subscription(UserState(st), Path(a.id))
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));
    }

    #[tokio::test]
    async fn test_push_reports_delivered_and_pruned_devices() {
        let st = state(true).await;
        let err = send_test_push(UserState(st.clone())).await.unwrap_err();
        assert_eq!(err.status_and_code().1, "NO_DEVICES");

        let (ok, _) = mock_push_service(201).await;
        let (gone, _) = mock_push_service(410).await;
        for endpoint in [&ok, &gone] {
            let (p256dh, auth) = browser_keys();
            sqlx::query("INSERT INTO push_subscriptions (id, endpoint, p256dh, auth) VALUES (?1, ?2, ?3, ?4)")
                .bind(new_id())
                .bind(endpoint)
                .bind(p256dh)
                .bind(auth)
                .execute(&st.pool)
                .await
                .unwrap();
        }
        let summary = send_test_push(UserState(st.clone())).await.unwrap().0;
        assert_eq!(
            summary,
            PushSummary {
                delivered: 1,
                pruned: 1,
                failed: 0
            }
        );
        let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM push_subscriptions")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(left, 1);
    }

    #[tokio::test]
    async fn preferences_round_trip_and_reject_bad_values() {
        let st = state(false).await;
        let prefs = AlertPreferences {
            high_fit_min_score: 70,
            ..Default::default()
        };
        let saved = put_alert_preferences(UserState(st.clone()), Json(prefs.clone()))
            .await
            .unwrap()
            .0;
        assert_eq!(saved, prefs);
        assert_eq!(
            get_alerts_status(UserState(st.clone()))
                .await
                .unwrap()
                .0
                .preferences,
            prefs
        );
        let bad = AlertPreferences {
            high_fit_min_score: 101,
            ..Default::default()
        };
        assert!(put_alert_preferences(UserState(st), Json(bad))
            .await
            .is_err());
    }
}
