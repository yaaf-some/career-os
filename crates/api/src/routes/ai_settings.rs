//! The local AI server, set from the app (AI settings card, ADR-007).
//!
//! Reading is open to the signed-in owner. Saving, clearing and testing need a
//! recent passkey unlock, as the connection settings do. A save rebuilds the
//! AI provider, so it applies with no restart. Testing a server changes nothing
//! on it and never echoes its response body.

use axum::Json;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    ai::{
        live::active_ai,
        settings::{self, AiLocalSettings, ConnectionReport, SettingsSource},
    },
    config::AppConfig,
    error::{AppError, ErrorResponse},
    middleware::unlock::Unlocked,
    state::{AppState, UserState},
};

/// The body for save and test. `provider` is `llamacpp` or `ollama`.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsBody {
    pub provider: String,
    pub base_url: String,
    pub model: String,
}

/// The settings in use now, and where they came from.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsResponse {
    /// `llamacpp` or `ollama`.
    pub provider: String,
    /// The server address. `null` when no server is set anywhere.
    pub base_url: Option<String>,
    pub model: String,
    /// `saved` when the owner saved a server in the app, `env` for `.env` values.
    pub source: SettingsSource,
    /// False when no server is set: the AI routes answer 503.
    pub configured: bool,
}

/// What the app is using now, read from the saved row or the env config.
pub(crate) async fn current_settings(state: &AppState) -> Result<AiSettingsResponse, AppError> {
    let active = state.ai.current();
    let configured = active.provider.is_enabled();
    if let Some(saved) = settings::load(&state.pool).await? {
        return Ok(AiSettingsResponse {
            provider: saved.provider,
            base_url: Some(saved.base_url),
            model: saved.model,
            source: SettingsSource::Saved,
            configured,
        });
    }
    let env = &state.config.ai_local;
    Ok(AiSettingsResponse {
        provider: settings::provider_name(&env.provider)
            .unwrap_or("ollama")
            .to_string(),
        base_url: env.url.clone(),
        model: env.model.clone(),
        source: SettingsSource::Env,
        configured,
    })
}

/// The saved row must not be applied in demo mode: the demo always uses the mock.
fn refuse_in_demo(config: &AppConfig) -> Result<(), AppError> {
    if config.ai_demo_mode {
        return Err(AppError::BadRequest(
            "AI_DEMO_MODE is on, so the app runs the demo model. Turn demo mode off to use a local server."
                .into(),
        ));
    }
    Ok(())
}

fn checked(body: &AiSettingsBody) -> Result<AiLocalSettings, AppError> {
    AiLocalSettings::validated(&body.provider, &body.base_url, &body.model)
        .map_err(AppError::BadRequest)
}

#[utoipa::path(
    get,
    path = "/api/ai/settings",
    responses((status = 200, description = "The local AI server in use, and whether it was saved in the app or comes from .env", body = AiSettingsResponse)),
    tag = "ai"
)]
pub async fn get_ai_settings(
    UserState(state): UserState,
) -> Result<Json<AiSettingsResponse>, AppError> {
    Ok(Json(current_settings(&state).await?))
}

#[utoipa::path(
    put,
    path = "/api/ai/settings",
    request_body = AiSettingsBody,
    responses(
        (status = 200, description = "Saved; the new provider is in place with no restart", body = AiSettingsResponse),
        (status = 400, description = "The provider, address or model is not allowed", body = ErrorResponse),
        (status = 401, description = "Locked", body = ErrorResponse)
    ),
    tag = "ai"
)]
pub async fn put_ai_settings(
    UserState(state): UserState,
    _unlocked: Unlocked,
    Json(body): Json<AiSettingsBody>,
) -> Result<Json<AiSettingsResponse>, AppError> {
    refuse_in_demo(&state.config)?;
    let saved = checked(&body)?;
    settings::save(&state.pool, &saved).await?;
    state.ai.replace(active_ai(&state.config, Some(&saved)));
    Ok(Json(current_settings(&state).await?))
}

#[utoipa::path(
    delete,
    path = "/api/ai/settings",
    responses(
        (status = 200, description = "Forgotten; the .env values apply again", body = AiSettingsResponse),
        (status = 401, description = "Locked", body = ErrorResponse)
    ),
    tag = "ai"
)]
pub async fn delete_ai_settings(
    UserState(state): UserState,
    _unlocked: Unlocked,
) -> Result<Json<AiSettingsResponse>, AppError> {
    settings::clear(&state.pool).await?;
    state.ai.replace(active_ai(&state.config, None));
    Ok(Json(current_settings(&state).await?))
}

#[utoipa::path(
    post,
    path = "/api/ai/settings/test",
    request_body = AiSettingsBody,
    responses(
        (status = 200, description = "Whether the server answers and lists the model. Nothing is saved.", body = ConnectionReport),
        (status = 400, description = "The provider, address or model is not allowed", body = ErrorResponse),
        (status = 401, description = "Locked", body = ErrorResponse)
    ),
    tag = "ai"
)]
pub async fn test_ai_settings(
    _unlocked: Unlocked,
    Json(body): Json<AiSettingsBody>,
) -> Result<Json<ConnectionReport>, AppError> {
    let candidate = checked(&body)?;
    Ok(Json(settings::probe(&candidate).await))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route(
            "/api/ai/settings",
            axum::routing::get(get_ai_settings)
                .put(put_ai_settings)
                .delete(delete_ai_settings),
        )
        .route(
            "/api/ai/settings/test",
            axum::routing::post(test_ai_settings),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(get_ai_settings, put_ai_settings, delete_ai_settings, test_ai_settings))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_pool;

    fn unlocked() -> Unlocked {
        Unlocked { seconds_left: 900 }
    }

    fn body(provider: &str, url: &str, model: &str) -> Json<AiSettingsBody> {
        Json(AiSettingsBody {
            provider: provider.into(),
            base_url: url.into(),
            model: model.into(),
        })
    }

    /// Starts the way the app does: the provider comes from `.env` alone.
    async fn state_with(config: AppConfig) -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let provider = crate::ai::live::active_ai(&config, None).provider;
        AppState::for_test(pool, config, provider)
    }

    #[tokio::test]
    async fn saving_a_server_switches_the_provider_without_a_restart_and_clearing_restores_env() {
        // .env has no server: AI is off until the owner saves one.
        let state = state_with(AppConfig::default()).await;
        let Json(before) = get_ai_settings(UserState(state.clone())).await.unwrap();
        assert_eq!(before.source, SettingsSource::Env);
        assert!(!before.configured);

        let Json(saved) = put_ai_settings(
            UserState(state.clone()),
            unlocked(),
            body("llamacpp", "http://host.docker.internal:8098/", "lfm3-1.7b"),
        )
        .await
        .unwrap();
        assert_eq!(saved.provider, "llamacpp");
        assert_eq!(
            saved.base_url.as_deref(),
            Some("http://host.docker.internal:8098")
        );
        assert_eq!(saved.source, SettingsSource::Saved);
        assert!(saved.configured);
        // The live holder changed, so the next AI call uses the new server.
        assert_eq!(state.ai.provider().name(), "llamacpp");
        assert_eq!(
            state.ai.current().server.as_deref(),
            Some("http://host.docker.internal:8098")
        );

        // Switch to Ollama: the provider name and server follow.
        let _ = put_ai_settings(
            UserState(state.clone()),
            unlocked(),
            body("ollama", "http://127.0.0.1:11434", "qwen3.5:9b"),
        )
        .await
        .unwrap();
        assert_eq!(state.ai.provider().name(), "ollama");

        let Json(cleared) = delete_ai_settings(UserState(state.clone()), unlocked())
            .await
            .unwrap();
        assert_eq!(cleared.source, SettingsSource::Env);
        assert!(!cleared.configured);
        assert!(!state.ai.provider().is_enabled());
    }

    #[tokio::test]
    async fn the_saved_row_round_trips_through_the_database() {
        let state = state_with(AppConfig::default()).await;
        let _ = put_ai_settings(
            UserState(state.clone()),
            unlocked(),
            body("llamacpp", "http://127.0.0.1:8098", "lfm3"),
        )
        .await
        .unwrap();
        let stored = settings::load(&state.pool).await.unwrap().unwrap();
        assert_eq!(
            stored,
            AiLocalSettings {
                provider: "llamacpp".into(),
                base_url: "http://127.0.0.1:8098".into(),
                model: "lfm3".into(),
            }
        );
        // A second save replaces the row; there is only ever one.
        let _ = put_ai_settings(
            UserState(state.clone()),
            unlocked(),
            body("ollama", "http://127.0.0.1:11434", "lfm3"),
        )
        .await
        .unwrap();
        let again = settings::load(&state.pool).await.unwrap().unwrap();
        assert_eq!(again.provider, "ollama");
    }

    #[tokio::test]
    async fn bad_input_is_refused_and_nothing_is_saved_or_switched() {
        let state = state_with(AppConfig::default()).await;
        let refused = [
            body("anthropic", "http://127.0.0.1:8098", "lfm3"),
            body("llamacpp", "file:///etc/passwd", "lfm3"),
            body("llamacpp", "http://user:pw@127.0.0.1:8098", "lfm3"),
            body("llamacpp", "http://169.254.169.254", "lfm3"),
            body("ollama", "http://127.0.0.1:11434", "gpt-oss:120b-cloud"),
            body("ollama", "http://127.0.0.1:11434", "qwen 3.5"),
        ];
        for bad in refused {
            let res = put_ai_settings(UserState(state.clone()), unlocked(), bad).await;
            assert!(matches!(res, Err(AppError::BadRequest(_))), "{res:?}");
        }
        assert_eq!(settings::load(&state.pool).await.unwrap(), None);
        assert!(!state.ai.provider().is_enabled());
    }

    #[tokio::test]
    async fn demo_mode_refuses_a_saved_server_instead_of_hiding_it() {
        let state = state_with(AppConfig {
            ai_demo_mode: true,
            ..AppConfig::default()
        })
        .await;
        let res = put_ai_settings(
            UserState(state.clone()),
            unlocked(),
            body("llamacpp", "http://127.0.0.1:8098", "lfm3"),
        )
        .await;
        assert!(matches!(res, Err(AppError::BadRequest(_))));
        assert_eq!(state.ai.provider().name(), "mock");
    }

    /// A fake llama-server and Ollama on loopback, for the connection test.
    async fn fake_server() -> String {
        use axum::{routing::get, Router};
        let app = Router::new()
            .route("/health", get(|| async { "{\"status\":\"ok\"}" }))
            .route(
                "/v1/models",
                get(|| async { Json(serde_json::json!({"data": [{"id": "lfm3"}]})) }),
            )
            .route(
                "/api/tags",
                get(|| async { Json(serde_json::json!({"models": [{"name": "qwen3.5:9b"}]})) }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn the_test_reports_the_server_and_whether_the_model_is_listed() {
        let url = fake_server().await;
        let Json(ok) = test_ai_settings(unlocked(), body("llamacpp", &url, "lfm3"))
            .await
            .unwrap();
        assert!(ok.reachable && ok.model_listed);
        assert_eq!(ok.models, vec!["lfm3".to_string()]);

        let Json(missing) = test_ai_settings(unlocked(), body("llamacpp", &url, "other"))
            .await
            .unwrap();
        assert!(missing.reachable && !missing.model_listed);
        assert!(missing.message.contains("not in its list"));

        let Json(ollama) = test_ai_settings(unlocked(), body("ollama", &url, "qwen3.5:9b"))
            .await
            .unwrap();
        assert!(ollama.reachable && ollama.model_listed);
        assert!(ollama.message.contains("Ollama server"));
        assert!(!ollama.message.contains("llama.cpp"));
    }

    #[tokio::test]
    async fn an_unreachable_server_says_so_without_echoing_anything() {
        // Port 9 (discard) on loopback is closed here, so the connection is refused.
        let Json(report) =
            test_ai_settings(unlocked(), body("llamacpp", "http://127.0.0.1:9", "lfm3"))
                .await
                .unwrap();
        assert!(!report.reachable && !report.model_listed);
        assert!(report.message.contains("refused") || report.message.contains("timed out"));
        assert!(report.models.is_empty());
    }

    #[tokio::test]
    async fn a_test_saves_nothing() {
        let state = state_with(AppConfig::default()).await;
        let url = fake_server().await;
        let _ = test_ai_settings(unlocked(), body("llamacpp", &url, "lfm3"))
            .await
            .unwrap();
        assert_eq!(settings::load(&state.pool).await.unwrap(), None);
    }
}
