//! The user's Anthropic opt-in (ADR-016): the provider choice, the sealed key,
//! and the per-user confirmation with its timestamp.
//!
//! Anthropic is used only when all of these hold: the user chose it, the
//! model is on the allow-list, a key is stored and opens, and the user has
//! confirmed the warning. Otherwise the local provider is used. Nothing here
//! ever switches a user from local to Anthropic on its own, or back.

use serde::Serialize;
use utoipa::ToSchema;

use super::{
    anthropic::{is_allowed_model, AnthropicProvider, ANTHROPIC_BASE_URL, ANTHROPIC_MODELS},
    live::ActiveAi,
    settings::SettingsSource,
};
use crate::{
    config::AppConfig, crypto::TokenCipher, db::now_iso, error::AppError, secrets::SecretStore,
    state::AppState,
};

/// What is sent to Anthropic, listed once so the card and the docs agree.
pub const SENT_TO_ANTHROPIC: [&str; 5] = [
    "Your fact bank: the facts you have entered about your work and education.",
    "The text of the CV and cover letter the app writes for you.",
    "The text of each job posting the app scores or evaluates.",
    "Your project reports, when the app digests them.",
    "The instructions the app sends with each of these, which contain that text.",
];

/// The stored row, read as is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stored {
    pub active: bool,
    pub model: Option<String>,
    pub key_ciphertext: Option<String>,
    pub confirmed_at: Option<String>,
}

type StoredRow = (i64, Option<String>, Option<String>, Option<String>);

pub async fn load(pool: &sqlx::SqlitePool) -> Result<Option<Stored>, sqlx::Error> {
    let row: Option<StoredRow> = sqlx::query_as(
        "SELECT active, model, key_ciphertext, confirmed_at FROM ai_anthropic_settings WHERE id = 1",
    )
    .fetch_optional(pool)
    .await?;
    Ok(
        row.map(|(active, model, key_ciphertext, confirmed_at)| Stored {
            active: active == 1,
            model,
            key_ciphertext,
            confirmed_at,
        }),
    )
}

/// Upserts the row. `None` keeps a column's stored value.
async fn write(
    pool: &sqlx::SqlitePool,
    active: bool,
    model: Option<&str>,
    key_ciphertext: Option<Option<&str>>,
    confirmed_at: Option<Option<&str>>,
) -> Result<(), sqlx::Error> {
    let current = load(pool).await?;
    let (cur_model, cur_key, cur_confirmed) = current
        .map(|s| (s.model, s.key_ciphertext, s.confirmed_at))
        .unwrap_or((None, None, None));
    let model = model.map(str::to_string).or(cur_model);
    let key = match key_ciphertext {
        Some(k) => k.map(str::to_string),
        None => cur_key,
    };
    let confirmed = match confirmed_at {
        Some(c) => c.map(str::to_string),
        None => cur_confirmed,
    };
    sqlx::query(
        "INSERT INTO ai_anthropic_settings (id, active, model, key_ciphertext, confirmed_at, updated_at) \
         VALUES (1, ?1, ?2, ?3, ?4, ?5) \
         ON CONFLICT(id) DO UPDATE SET active = excluded.active, model = excluded.model, \
         key_ciphertext = excluded.key_ciphertext, confirmed_at = excluded.confirmed_at, \
         updated_at = excluded.updated_at",
    )
    .bind(i64::from(active))
    .bind(model)
    .bind(key)
    .bind(confirmed)
    .bind(now_iso())
    .execute(pool)
    .await?;
    Ok(())
}

/// Chooses Anthropic: stores the model, the confirmation time and, when given,
/// the sealed key. The caller has checked the model, the key shape and `confirm`.
pub async fn choose_anthropic(
    pool: &sqlx::SqlitePool,
    cipher: &TokenCipher,
    model: &str,
    new_key: Option<&str>,
) -> Result<(), AppError> {
    let sealed = match new_key {
        Some(key) => Some(
            cipher
                .encrypt(key)
                .map_err(|_| AppError::Internal(anyhow::anyhow!("could not seal the API key")))?,
        ),
        None => None,
    };
    write(
        pool,
        true,
        Some(model),
        sealed.as_deref().map(Some),
        Some(Some(&now_iso())),
    )
    .await?;
    Ok(())
}

/// Chooses local. The key and model stay so switching back is quick, but the
/// confirmation is cleared: turning Anthropic on again asks again.
pub async fn choose_local(pool: &sqlx::SqlitePool) -> Result<(), sqlx::Error> {
    write(pool, false, None, None, Some(None)).await
}

/// Forgets everything: the key, the model and the confirmation.
pub async fn forget(pool: &sqlx::SqlitePool) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM ai_anthropic_settings WHERE id = 1")
        .execute(pool)
        .await?;
    Ok(())
}

/// A decrypted key and its model, ready to build the provider. Debug redacts the key.
#[derive(Clone)]
pub struct Runtime {
    pub model: String,
    pub api_key: String,
}

impl std::fmt::Debug for Runtime {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Runtime")
            .field("model", &self.model)
            .field("api_key", &"<redacted>")
            .finish()
    }
}

/// The Anthropic runtime for this user, or `None` when it must not be used:
/// not chosen, not confirmed, model not allowed, or no key that opens.
pub async fn runtime(pool: &sqlx::SqlitePool, secrets: &SecretStore) -> Option<Runtime> {
    let stored = match load(pool).await {
        Ok(Some(s)) => s,
        Ok(None) => return None,
        Err(err) => {
            tracing::warn!(error = %err, "could not read the Anthropic settings: using local");
            return None;
        }
    };
    if !stored.active {
        return None;
    }
    if stored.confirmed_at.is_none() {
        tracing::warn!("Anthropic is chosen but not confirmed: using local");
        return None;
    }
    let model = stored.model.filter(|m| is_allowed_model(m))?;
    let sealed = stored.key_ciphertext?;
    let cipher = match secrets.cipher() {
        Ok(Some(c)) => c,
        _ => {
            tracing::warn!("no secrets key available: Anthropic is off, using local");
            return None;
        }
    };
    match cipher.decrypt(&sealed) {
        Ok(api_key) => Some(Runtime { model, api_key }),
        Err(_) => {
            tracing::warn!("the stored Anthropic key does not open: using local");
            None
        }
    }
}

/// Layers the Anthropic choice over the local settings. Demo mode always wins.
/// If the provider cannot be built, the local one stays in place.
pub fn apply(active: ActiveAi, config: &AppConfig, runtime: Option<&Runtime>) -> ActiveAi {
    if config.ai_demo_mode {
        return active;
    }
    let Some(rt) = runtime else {
        return active;
    };
    match AnthropicProvider::new(
        ANTHROPIC_BASE_URL.to_string(),
        rt.api_key.clone(),
        rt.model.clone(),
        config.ai_local.concurrency,
    ) {
        Ok(provider) => {
            tracing::info!(model = %rt.model, "AI via Anthropic (opted in by the user)");
            ActiveAi {
                provider: std::sync::Arc::new(provider),
                server: None,
                source: SettingsSource::Saved,
            }
        }
        Err(err) => {
            tracing::warn!(%err, "Anthropic settings refused: using local");
            active
        }
    }
}

/// Rebuilds the live provider from the saved local settings and the Anthropic
/// choice. Every save or clear calls this, so the next AI call uses it.
pub async fn rebuild_active(state: &AppState) -> Result<(), AppError> {
    let saved = super::settings::load(&state.pool).await?;
    let runtime = runtime(&state.pool, &state.secrets).await;
    let base = super::live::active_ai(&state.config, saved.as_ref());
    state
        .ai
        .replace(apply(base, &state.config, runtime.as_ref()));
    Ok(())
}

/// The answer for `GET /api/ai/anthropic`. It never carries the key.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AnthropicResponse {
    /// `anthropic` when the user chose it, else `local`.
    pub provider: String,
    /// True when the next AI call really goes to Anthropic.
    pub in_use: bool,
    pub model: Option<String>,
    pub allowed_models: Vec<String>,
    /// Only whether a key is stored. The key itself is never returned.
    pub key_set: bool,
    /// When the user last confirmed the warning for Anthropic, if they did.
    pub confirmed_at: Option<String>,
    /// Exactly what is sent to Anthropic.
    pub sent: Vec<String>,
}

pub async fn current(state: &AppState) -> Result<AnthropicResponse, AppError> {
    let stored = load(&state.pool).await?;
    let (provider, model, key_set, confirmed_at) = match &stored {
        Some(s) if s.active => (
            "anthropic",
            s.model.clone(),
            s.key_ciphertext.is_some(),
            s.confirmed_at.clone(),
        ),
        Some(s) => ("local", s.model.clone(), s.key_ciphertext.is_some(), None),
        None => ("local", None, false, None),
    };
    Ok(AnthropicResponse {
        provider: provider.to_string(),
        in_use: state.ai.provider().name() == "anthropic",
        model,
        allowed_models: ANTHROPIC_MODELS.iter().map(|m| m.to_string()).collect(),
        key_set,
        confirmed_at,
        sent: SENT_TO_ANTHROPIC.iter().map(|s| s.to_string()).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{live::LiveAi, AiError, AiProvider, AiTask, ChatMessage, ChatRequest};
    use crate::config::{LocalAiConfig, LocalProviderKind};
    use crate::db::init_pool;
    use crate::state::AppState;
    use std::sync::Arc;
    use std::time::Duration;

    const KEY: &str = "sk-ant-FAKE-TESTKEY-0000";

    async fn state_with(config: AppConfig) -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        let provider = super::super::live::active_ai(&config, None).provider;
        AppState::for_test(pool, config, provider)
    }

    fn llama_env() -> AppConfig {
        AppConfig {
            ai_local: LocalAiConfig {
                provider: LocalProviderKind::LlamaCpp,
                url: Some("http://127.0.0.1:8098".into()),
                model: "lfm3-1.7b".into(),
                ..LocalAiConfig::default()
            },
            ..AppConfig::default()
        }
    }

    fn cipher_of(state: &AppState) -> TokenCipher {
        state.secrets.cipher_or_create().unwrap()
    }

    #[tokio::test]
    async fn a_user_who_has_not_confirmed_cannot_use_anthropic() {
        let state = state_with(llama_env()).await;
        let cipher = cipher_of(&state);
        // Chosen and keyed, but no confirmation: the row is written directly to
        // prove the runtime check, not only the API check.
        write(
            &state.pool,
            true,
            Some("claude-haiku-5-5"),
            Some(Some(&cipher.encrypt(KEY).unwrap())),
            Some(None),
        )
        .await
        .unwrap();
        assert!(runtime(&state.pool, &state.secrets).await.is_none());
        rebuild_active(&state).await.unwrap();
        assert_eq!(state.ai.provider().name(), "llamacpp");

        // The real path (confirm=true) is the only way to get a confirmation.
        choose_anthropic(&state.pool, &cipher, "claude-haiku-5-5", Some(KEY))
            .await
            .unwrap();
        rebuild_active(&state).await.unwrap();
        assert_eq!(state.ai.provider().name(), "anthropic");
    }

    #[tokio::test]
    async fn choosing_local_clears_the_confirmation_and_switches_back() {
        let state = state_with(llama_env()).await;
        let cipher = cipher_of(&state);
        choose_anthropic(&state.pool, &cipher, "claude-sonnet-5-5", Some(KEY))
            .await
            .unwrap();
        rebuild_active(&state).await.unwrap();
        assert_eq!(state.ai.provider().name(), "anthropic");

        choose_local(&state.pool).await.unwrap();
        rebuild_active(&state).await.unwrap();
        assert_eq!(state.ai.provider().name(), "llamacpp");
        let stored = load(&state.pool).await.unwrap().unwrap();
        assert!(stored.confirmed_at.is_none() && !stored.active);
        assert!(
            stored.key_ciphertext.is_some(),
            "the key stays sealed for a quick switch back"
        );
    }

    #[tokio::test]
    async fn the_key_is_sealed_and_never_in_the_settings_response() {
        let state = state_with(llama_env()).await;
        let cipher = cipher_of(&state);
        choose_anthropic(&state.pool, &cipher, "claude-haiku-5-5", Some(KEY))
            .await
            .unwrap();

        let stored = load(&state.pool).await.unwrap().unwrap();
        let sealed = stored.key_ciphertext.unwrap();
        assert!(!sealed.contains("TESTKEY") && !sealed.contains("sk-ant"));
        assert_eq!(cipher.decrypt(&sealed).unwrap(), KEY);

        let resp = current(&state).await.unwrap();
        let json = serde_json::to_string(&resp).unwrap();
        assert!(!json.contains("TESTKEY") && !json.contains("sk-ant"));
        assert!(resp.key_set);
        assert_eq!(resp.provider, "anthropic");
        assert_eq!(resp.sent.len(), SENT_TO_ANTHROPIC.len());
    }

    #[tokio::test]
    async fn an_off_list_model_is_never_used_even_if_stored() {
        let state = state_with(llama_env()).await;
        let cipher = cipher_of(&state);
        write(
            &state.pool,
            true,
            Some("qwen3:cloud"),
            Some(Some(&cipher.encrypt(KEY).unwrap())),
            Some(Some("2026-12-08T00:00:00Z")),
        )
        .await
        .unwrap();
        assert!(runtime(&state.pool, &state.secrets).await.is_none());
        assert!(!is_allowed_model("qwen3:cloud"));
    }

    #[tokio::test]
    async fn chosen_anthropic_never_falls_back_to_local_when_it_is_down() {
        // A chosen Anthropic provider with the API unreachable: the call fails
        // or waits. It is never answered by the local server, which is configured.
        let mut config = llama_env();
        config.ai_local.url = Some("http://127.0.0.1:8098".into());
        let base = super::super::live::active_ai(&config, None);
        let rt = Runtime {
            model: "claude-haiku-5-5".into(),
            api_key: KEY.into(),
        };
        let mut active = apply(base, &config, Some(&rt));
        assert_eq!(active.provider.name(), "anthropic");
        // Point the provider at a dead port to simulate Anthropic being down.
        active.provider = Arc::new(
            AnthropicProvider::new(
                "http://127.0.0.1:1".into(),
                KEY.into(),
                "claude-haiku-5-5".into(),
                1,
            )
            .unwrap(),
        );
        let live = LiveAi::new(active);
        let req = ChatRequest {
            task: AiTask::JobScore,
            messages: vec![ChatMessage::user("x")],
            schema: None,
            think: false,
            temperature: 0.1,
            seed: None,
            num_predict: 64,
            num_ctx: 4096,
            timeout: Duration::from_secs(2),
            slot_wait: Duration::from_secs(1),
        };
        let err = live.provider().complete(req).await.unwrap_err();
        assert!(matches!(err, AiError::Unavailable(_)));
        assert_eq!(live.provider().name(), "anthropic");
    }

    #[tokio::test]
    async fn demo_mode_ignores_an_anthropic_choice() {
        let config = AppConfig {
            ai_demo_mode: true,
            ..llama_env()
        };
        let rt = Runtime {
            model: "claude-haiku-5-5".into(),
            api_key: KEY.into(),
        };
        let base = super::super::live::active_ai(&config, None);
        assert_eq!(apply(base, &config, Some(&rt)).provider.name(), "mock");
    }

    #[tokio::test]
    async fn the_provider_name_on_the_audit_path_is_anthropic() {
        let rt = Runtime {
            model: "claude-haiku-5-5".into(),
            api_key: KEY.into(),
        };
        let config = llama_env();
        let active = apply(
            super::super::live::active_ai(&config, None),
            &config,
            Some(&rt),
        );
        let p: Arc<dyn AiProvider> = active.provider;
        assert_eq!((p.name(), p.model()), ("anthropic", "claude-haiku-5-5"));
    }
}
