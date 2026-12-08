//! The AI provider the app uses now, and how it is swapped while the app runs.
//!
//! `AppState` holds one [`LiveAi`]. A save in the AI settings card builds a new
//! provider with [`active_ai`] and puts it in place with [`LiveAi::replace`].
//! Calls already running keep the provider they started with. The next call
//! takes the new one. No restart is needed.

use std::sync::{Arc, RwLock};

use super::{
    llamacpp::LlamaCppProvider,
    local::OllamaProvider,
    settings::{AiLocalSettings, SettingsSource},
    AiProvider, DisabledAiProvider, MockAiProvider,
};
use crate::config::{AppConfig, LocalProviderKind};

/// One provider, with the server it talks to and where its settings came from.
#[derive(Clone)]
pub struct ActiveAi {
    pub provider: Arc<dyn AiProvider>,
    /// The server address (`http://…`) for a local server. `None` when AI is
    /// off or the mock answers.
    pub server: Option<String>,
    pub source: SettingsSource,
}

impl std::fmt::Debug for ActiveAi {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ActiveAi")
            .field("provider", &self.provider.name())
            .field("server", &self.server)
            .field("source", &self.source)
            .finish()
    }
}

/// The swappable holder. Cheap to clone: every clone sees the same provider.
#[derive(Clone)]
pub struct LiveAi {
    inner: Arc<RwLock<ActiveAi>>,
}

impl LiveAi {
    pub fn new(active: ActiveAi) -> Self {
        Self {
            inner: Arc::new(RwLock::new(active)),
        }
    }

    /// A holder around a ready provider, with no server and env source (tests).
    pub fn of(provider: Arc<dyn AiProvider>) -> Self {
        Self::new(ActiveAi {
            provider,
            server: None,
            source: SettingsSource::Env,
        })
    }

    /// The provider and its server, as they are now.
    pub fn current(&self) -> ActiveAi {
        self.inner
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    /// The provider to call. Hold it for one call, not across a save.
    pub fn provider(&self) -> Arc<dyn AiProvider> {
        self.current().provider
    }

    /// Puts a new provider in place. Calls already running are not affected.
    pub fn replace(&self, active: ActiveAi) {
        *self
            .inner
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = active;
    }
}

/// Builds the provider from the env config and the saved settings. The saved
/// settings win when they are present and valid; otherwise the env values
/// apply. Demo mode always uses the mock.
pub fn active_ai(config: &AppConfig, saved: Option<&AiLocalSettings>) -> ActiveAi {
    if config.ai_demo_mode {
        tracing::info!("AI_DEMO_MODE=true: using MockAiProvider");
        return ActiveAi {
            provider: Arc::new(MockAiProvider),
            server: None,
            source: SettingsSource::Env,
        };
    }
    let (local, source) = match saved.map(|s| s.over(&config.ai_local)) {
        Some(Ok(local)) => (local, SettingsSource::Saved),
        Some(Err(err)) => {
            // Stored values are checked on save, so this only means a hand edit.
            tracing::warn!(%err, "saved AI server settings are not valid: using .env");
            (config.ai_local.clone(), SettingsSource::Env)
        }
        None => (config.ai_local.clone(), SettingsSource::Env),
    };
    let Some(url) = local.url.clone() else {
        tracing::info!("no local AI server configured: AI routes return 503");
        return ActiveAi {
            provider: Arc::new(DisabledAiProvider),
            server: None,
            source,
        };
    };
    let (model, slots) = (local.model.clone(), local.concurrency);
    let provider: Arc<dyn AiProvider> = match &local.provider {
        LocalProviderKind::Ollama => {
            tracing::info!(model = %model, server = %url, "local AI via Ollama");
            Arc::new(OllamaProvider::new(url.clone(), model, slots))
        }
        LocalProviderKind::LlamaCpp => {
            tracing::info!(model = %model, server = %url, "local AI via llama.cpp (OpenAI-compatible)");
            Arc::new(LlamaCppProvider::new(url.clone(), model, slots))
        }
        LocalProviderKind::Unknown(name) => {
            // Startup validation refuses this; if it ever gets here, fail closed.
            tracing::warn!(provider = %name, "unknown AI_LOCAL_PROVIDER: AI routes return 503");
            return ActiveAi {
                provider: Arc::new(DisabledAiProvider),
                server: None,
                source,
            };
        }
    };
    ActiveAi {
        provider,
        server: Some(url),
        source,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::LocalAiConfig;

    fn env_llama() -> AppConfig {
        AppConfig {
            ai_local: LocalAiConfig {
                provider: LocalProviderKind::LlamaCpp,
                url: Some("http://127.0.0.1:9000".into()),
                model: "env-model".into(),
                ..LocalAiConfig::default()
            },
            ..AppConfig::default()
        }
    }

    #[test]
    fn saved_settings_win_over_env_and_fall_back_when_cleared() {
        let config = env_llama();
        let saved =
            AiLocalSettings::validated("ollama", "http://127.0.0.1:11434", "qwen3.5:9b").unwrap();
        let active = active_ai(&config, Some(&saved));
        assert_eq!(active.provider.name(), "ollama");
        assert_eq!(active.provider.model(), "qwen3.5:9b");
        assert_eq!(active.server.as_deref(), Some("http://127.0.0.1:11434"));
        assert_eq!(active.source, SettingsSource::Saved);

        let back = active_ai(&config, None);
        assert_eq!(back.provider.name(), "llamacpp");
        assert_eq!(back.server.as_deref(), Some("http://127.0.0.1:9000"));
        assert_eq!(back.source, SettingsSource::Env);
    }

    #[test]
    fn a_live_swap_changes_the_provider_without_rebuilding_state() {
        let config = env_llama();
        let live = LiveAi::new(active_ai(&config, None));
        let before = live.clone();
        assert_eq!(live.provider().name(), "llamacpp");

        let saved = AiLocalSettings::validated("ollama", "http://127.0.0.1:11434", "m").unwrap();
        live.replace(active_ai(&config, Some(&saved)));
        // Every clone of the holder sees the switch, and nothing restarted.
        assert_eq!(before.provider().name(), "ollama");
        assert_eq!(
            before.current().server.as_deref(),
            Some("http://127.0.0.1:11434")
        );
    }

    #[test]
    fn no_server_means_ai_is_off_and_demo_wins() {
        let off = active_ai(&AppConfig::default(), None);
        assert!(!off.provider.is_enabled());
        assert_eq!(off.server, None);

        let demo = AppConfig {
            ai_demo_mode: true,
            ..env_llama()
        };
        let saved = AiLocalSettings::validated("ollama", "http://127.0.0.1:11434", "m").unwrap();
        assert_eq!(active_ai(&demo, Some(&saved)).provider.name(), "mock");
    }
}
