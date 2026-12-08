//! The local model server chosen in the app (AI settings card, ADR-007).
//!
//! One saved row in `ai_local_settings` sets the provider, the server address
//! and the model. With no row the `AI_LOCAL_*` env values apply. Saving
//! rebuilds the provider (see `live.rs`), so the next call uses it with no
//! restart. Context size, timeouts and slots stay on the env values.
//!
//! The address is any `http` or `https` server the owner can reach (a Mac on
//! the host, a server on the tailnet). Userinfo, query strings and link-local
//! addresses (cloud metadata ranges) are refused.

use std::{
    net::{IpAddr, Ipv6Addr},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use utoipa::ToSchema;

use crate::{
    config::{is_cloud_model, LocalAiConfig, LocalProviderKind},
    db::now_iso,
};

pub const MAX_URL_LEN: usize = 300;
pub const MAX_MODEL_LEN: usize = 200;
/// Model names listed back from a server are capped; a long list is trimmed.
const MAX_LISTED_MODELS: usize = 50;

/// What the owner saved, after validation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AiLocalSettings {
    /// `llamacpp` or `ollama`.
    pub provider: String,
    /// The server address, for example `http://host.docker.internal:8098`.
    pub base_url: String,
    /// The model name the server knows it by.
    pub model: String,
}

/// Where the active settings came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum SettingsSource {
    /// Saved in the app: they override `.env`.
    Saved,
    /// No saved row: the `AI_LOCAL_*` env values apply.
    Env,
}

/// The provider name the API and the banner use.
pub fn provider_name(kind: &LocalProviderKind) -> Option<&'static str> {
    match kind {
        LocalProviderKind::Ollama => Some("ollama"),
        LocalProviderKind::LlamaCpp => Some("llamacpp"),
        LocalProviderKind::Unknown(_) => None,
    }
}

/// Checks the provider name. Only `llamacpp` and `ollama` are accepted.
pub fn parse_provider(raw: &str) -> Result<LocalProviderKind, String> {
    match LocalProviderKind::parse(raw) {
        LocalProviderKind::Unknown(_) => Err("Provider must be llamacpp or ollama.".into()),
        kind => Ok(kind),
    }
}

/// Checks the server address and returns it without a trailing slash.
pub fn clean_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Server address is empty. Example: http://127.0.0.1:8098".into());
    }
    if trimmed.len() > MAX_URL_LEN {
        return Err(format!(
            "Server address is longer than {MAX_URL_LEN} characters."
        ));
    }
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| "Server address is not a URL. Example: http://127.0.0.1:8098".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Server address must start with http:// or https://.".into());
    }
    let Some(host) = parsed.host_str().filter(|h| !h.is_empty()) else {
        return Err("Server address has no host name.".into());
    };
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Server address must not contain a user name or password.".into());
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("Server address must not have a query string or #fragment.".into());
    }
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = bare.parse::<IpAddr>() {
        let refused = match ip {
            IpAddr::V4(v4) => v4.is_link_local() || v4.is_unspecified(),
            IpAddr::V6(v6) => is_link_local_v6(v6) || v6.is_unspecified(),
        };
        if refused {
            return Err(
                "Server address is a link-local or unspecified address, which is refused.".into(),
            );
        }
    }
    Ok(parsed.as_str().trim_end_matches('/').to_string())
}

fn is_link_local_v6(ip: Ipv6Addr) -> bool {
    (ip.segments()[0] & 0xffc0) == 0xfe80
}

/// Checks the model name. Cloud models are refused, as in ADR-007.
pub fn clean_model(raw: &str) -> Result<String, String> {
    let model = raw.trim();
    if model.is_empty() {
        return Err("Model name is empty.".into());
    }
    if model.len() > MAX_MODEL_LEN {
        return Err(format!(
            "Model name is longer than {MAX_MODEL_LEN} characters."
        ));
    }
    if model.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Model name must not contain spaces.".into());
    }
    if is_cloud_model(model) {
        return Err(format!(
            "{model} is a cloud model: prompts would leave this machine. Use a local model."
        ));
    }
    Ok(model.to_string())
}

impl AiLocalSettings {
    /// Validates the three fields and returns the stored form.
    pub fn validated(provider: &str, base_url: &str, model: &str) -> Result<Self, String> {
        let kind = parse_provider(provider)?;
        let provider = provider_name(&kind).ok_or("Provider must be llamacpp or ollama.")?;
        Ok(Self {
            provider: provider.to_string(),
            base_url: clean_base_url(base_url)?,
            model: clean_model(model)?,
        })
    }

    /// The config the provider is built from: the saved values over the env values.
    pub fn over(&self, env: &LocalAiConfig) -> Result<LocalAiConfig, String> {
        let checked = Self::validated(&self.provider, &self.base_url, &self.model)?;
        Ok(LocalAiConfig {
            provider: parse_provider(&checked.provider)?,
            url: Some(checked.base_url),
            model: checked.model,
            ..env.clone()
        })
    }
}

/// Reads the saved row, if any.
pub async fn load(pool: &SqlitePool) -> Result<Option<AiLocalSettings>, sqlx::Error> {
    let row: Option<(String, String, String)> =
        sqlx::query_as("SELECT provider, base_url, model FROM ai_local_settings WHERE id = 1")
            .fetch_optional(pool)
            .await?;
    Ok(row.map(|(provider, base_url, model)| AiLocalSettings {
        provider,
        base_url,
        model,
    }))
}

/// Stores the validated settings, replacing any earlier row.
pub async fn save(pool: &SqlitePool, settings: &AiLocalSettings) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO ai_local_settings (id, provider, base_url, model, updated_at) \
         VALUES (1, ?1, ?2, ?3, ?4) \
         ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, \
         base_url = excluded.base_url, model = excluded.model, updated_at = excluded.updated_at",
    )
    .bind(&settings.provider)
    .bind(&settings.base_url)
    .bind(&settings.model)
    .bind(now_iso())
    .execute(pool)
    .await?;
    Ok(())
}

/// Forgets the saved row. The env values apply again.
pub async fn clear(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM ai_local_settings WHERE id = 1")
        .execute(pool)
        .await?;
    Ok(())
}

/// The answer from a test of a server (`POST /api/ai/settings/test`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionReport {
    /// The server answered its health check.
    pub reachable: bool,
    /// The configured model is in the server's list.
    pub model_listed: bool,
    /// The model names the server lists, trimmed to a short list.
    pub models: Vec<String>,
    /// One line for the owner. It never echoes the response body.
    pub message: String,
}

fn lists_model(models: &[String], wanted: &str) -> bool {
    models
        .iter()
        .any(|m| m == wanted || m.strip_suffix(":latest") == Some(wanted))
}

fn server_label(kind: &LocalProviderKind) -> &'static str {
    match kind {
        LocalProviderKind::LlamaCpp => "llama.cpp server",
        _ => "Ollama server",
    }
}

fn failure_text(err: &reqwest::Error) -> &'static str {
    if err.is_timeout() {
        "timed out"
    } else if err.is_connect() {
        "refused the connection or the host is unreachable"
    } else {
        "could not be read"
    }
}

/// Calls the server's health check and model list. Makes no change on the
/// server. The request runs with short timeouts, and it reads only the model names.
pub async fn probe(settings: &AiLocalSettings) -> ConnectionReport {
    let kind = match parse_provider(&settings.provider) {
        Ok(kind) => kind,
        Err(message) => {
            return ConnectionReport {
                reachable: false,
                model_listed: false,
                models: Vec::new(),
                message,
            }
        }
    };
    let label = server_label(&kind);
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    let base = settings.base_url.trim_end_matches('/');

    let (health_path, list_path) = match kind {
        LocalProviderKind::LlamaCpp => ("/health", "/v1/models"),
        _ => ("/api/tags", "/api/tags"),
    };

    // llama-server answers /health with 503 while it loads the model.
    let health = match client.get(format!("{base}{health_path}")).send().await {
        Ok(resp) => resp,
        Err(err) => {
            return ConnectionReport {
                reachable: false,
                model_listed: false,
                models: Vec::new(),
                message: format!(
                    "The {label} at {} {}.",
                    settings.base_url,
                    failure_text(&err)
                ),
            }
        }
    };
    if !health.status().is_success() {
        return ConnectionReport {
            reachable: false,
            model_listed: false,
            models: Vec::new(),
            message: format!(
                "The {label} answered HTTP {} on its health check. It may still be loading the model.",
                health.status().as_u16()
            ),
        };
    }

    let models: Vec<String> = match client.get(format!("{base}{list_path}")).send().await {
        Ok(resp) => match resp.json::<serde_json::Value>().await {
            Ok(body) => {
                let key = if matches!(kind, LocalProviderKind::LlamaCpp) {
                    body["data"].as_array().map(|items| {
                        items
                            .iter()
                            .filter_map(|m| m["id"].as_str().map(str::to_string))
                            .collect()
                    })
                } else {
                    body["models"].as_array().map(|items| {
                        items
                            .iter()
                            .filter_map(|m| m["name"].as_str().map(str::to_string))
                            .collect()
                    })
                };
                key.unwrap_or_default()
            }
            Err(_) => Vec::new(),
        },
        Err(_) => Vec::new(),
    };

    let model_listed = lists_model(&models, &settings.model);
    let message = if model_listed {
        format!(
            "Reached the {label}. The model {} is listed.",
            settings.model
        )
    } else {
        format!(
            "Reached the {label}, but the model {} is not in its list.",
            settings.model
        )
    };
    let models = models.into_iter().take(MAX_LISTED_MODELS).collect();
    ConnectionReport {
        reachable: true,
        model_listed,
        models,
        message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls_are_checked_and_normalised() {
        assert_eq!(
            clean_base_url(" http://host.docker.internal:8098/ ").unwrap(),
            "http://host.docker.internal:8098"
        );
        assert_eq!(
            clean_base_url("https://llm.example.net/prefix/").unwrap(),
            "https://llm.example.net/prefix"
        );
        assert_eq!(
            clean_base_url("http://[::1]:8098").unwrap(),
            "http://[::1]:8098"
        );
        for bad in [
            "",
            "   ",
            "not a url",
            "ftp://127.0.0.1:21",
            "file:///etc/passwd",
            "http://",
            "http://user:secret@127.0.0.1:8098",
            "http://user@127.0.0.1:8098",
            "http://127.0.0.1:8098/?key=1",
            "http://127.0.0.1:8098/#frag",
            "http://169.254.169.254/latest/meta-data",
            "http://0.0.0.0:8098",
            "http://[fe80::1]:8098",
        ] {
            assert!(clean_base_url(bad).is_err(), "should refuse {bad:?}");
        }
        let long = format!("http://127.0.0.1:8098/{}", "a".repeat(MAX_URL_LEN));
        assert!(clean_base_url(&long).is_err());
    }

    #[test]
    fn models_refuse_cloud_names_and_spaces() {
        assert_eq!(clean_model(" lfm2-1.7b ").unwrap(), "lfm2-1.7b");
        assert!(clean_model("").is_err());
        assert!(clean_model("qwen3.5 9b").is_err());
        assert!(clean_model("gpt-oss:120b-cloud").is_err());
        assert!(clean_model("kimi:cloud").is_err());
        assert!(clean_model(&"m".repeat(MAX_MODEL_LEN + 1)).is_err());
    }

    #[test]
    fn providers_are_limited_to_the_two_local_servers() {
        assert!(matches!(
            parse_provider(" LlamaCpp "),
            Ok(LocalProviderKind::LlamaCpp)
        ));
        assert!(matches!(
            parse_provider("ollama"),
            Ok(LocalProviderKind::Ollama)
        ));
        assert!(parse_provider("anthropic").is_err());
        assert!(parse_provider("").is_err());
    }

    #[test]
    fn saved_settings_override_env_and_keep_the_env_tuning() {
        let env = LocalAiConfig {
            num_ctx: 4096,
            concurrency: 2,
            ..LocalAiConfig::default()
        };
        let saved =
            AiLocalSettings::validated("llamacpp", "http://127.0.0.1:8098/", "lfm3").unwrap();
        let merged = saved.over(&env).unwrap();
        assert_eq!(merged.provider, LocalProviderKind::LlamaCpp);
        assert_eq!(merged.url.as_deref(), Some("http://127.0.0.1:8098"));
        assert_eq!(merged.model, "lfm3");
        assert_eq!(merged.num_ctx, 4096);
        assert_eq!(merged.concurrency, 2);
    }

    #[test]
    fn listed_models_match_with_or_without_latest() {
        let models = vec!["lfm3".to_string(), "qwen3.5:9b:latest".to_string()];
        assert!(lists_model(&models, "lfm3"));
        assert!(lists_model(&models, "qwen3.5:9b"));
        assert!(!lists_model(&models, "qwen3.5"));
    }
}
