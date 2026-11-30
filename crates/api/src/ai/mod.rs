//! Local-only AI (EVO-10, ADR-007).
//!
//! Every AI call goes to one local model behind Ollama's native API. The model
//! gets no tools. Around it sits a small harness:
//! - versioned prompt files (`prompts`) with a forced JSON schema each;
//! - Rust validation with one retry (`engine`);
//! - verbatim quotes for posting facts (`quotes`);
//! - a fact bank with stable ids that tailoring must cite (`facts`, `grounding`);
//! - small prompts (`posting`, FTS5 fact selection).

use std::{future::Future, pin::Pin, sync::Arc, time::Duration};

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::config::{AppConfig, ProviderKind};

mod attribution;
pub(crate) mod claims;
pub mod engine;
pub mod facts;
pub mod grounding;
pub mod local;
pub mod mock;
pub mod posting;
pub mod prompts;
pub mod quotes;
pub mod tasks;

pub use engine::{Completed, Outcome, Routed, TaskOutput, TaskRun, Wait};
pub use mock::MockAiProvider;
pub use tasks::*;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// What an AI call is for. Each task has its own prompt file and schema.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "kebab-case")]
pub enum AiTask {
    /// Posting facts with verbatim quotes (stored and scored by EVO-11).
    JdExtract,
    /// The triage score for one job.
    JobScore,
    /// The A–G evaluation.
    JobEval,
    /// A Project Card for one of the user's own project reports.
    DocDigest,
    /// Resume and cover letter from the user's facts.
    Tailor,
}

impl AiTask {
    pub const ALL: [AiTask; 5] = [
        AiTask::JdExtract,
        AiTask::JobScore,
        AiTask::JobEval,
        AiTask::DocDigest,
        AiTask::Tailor,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::JdExtract => "jd-extract",
            Self::JobScore => "job-score",
            Self::JobEval => "job-eval",
            Self::DocDigest => "doc-digest",
            Self::Tailor => "tailor",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|t| t.as_str() == raw.trim())
    }

    /// A deliberate re-tailor makes a new version (JOB-16), so it is never cached.
    pub fn cacheable(self) -> bool {
        !matches!(self, Self::Tailor)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChatMessage {
    pub role: &'static str,
    pub content: String,
}

impl ChatMessage {
    pub fn system(content: impl Into<String>) -> Self {
        Self {
            role: "system",
            content: content.into(),
        }
    }
    pub fn user(content: impl Into<String>) -> Self {
        Self {
            role: "user",
            content: content.into(),
        }
    }
    pub fn assistant(content: impl Into<String>) -> Self {
        Self {
            role: "assistant",
            content: content.into(),
        }
    }
}

/// One model call. `task` never reaches the model; the mock uses it.
#[derive(Debug, Clone)]
pub struct ChatRequest {
    pub task: AiTask,
    pub messages: Vec<ChatMessage>,
    /// JSON schema text sent as Ollama's `format`, passed through verbatim so
    /// its property order (`reasoning` first) is kept.
    pub schema: Option<&'static str>,
    pub think: bool,
    pub temperature: f32,
    pub num_predict: u32,
    pub num_ctx: u32,
    /// The model call itself.
    pub timeout: Duration,
    /// How long to wait for the shared slot before giving up.
    pub slot_wait: Duration,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ChatResponse {
    pub content: String,
    pub model: String,
    pub prompt_tokens: Option<u32>,
    pub completion_tokens: Option<u32>,
    pub latency_ms: u64,
    /// The reply stopped at the token limit (`done_reason: "length"`).
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum AiError {
    /// Ollama is down, unreachable, timed out or answered 5xx. Batch work waits.
    #[error("local AI unavailable: {0}")]
    Unavailable(String),
    /// The shared slot stayed taken for the whole wait.
    #[error("local AI busy: another request is using the model")]
    Busy,
    /// Anything else: bad request, missing model, a tool call.
    #[error("local AI call failed: {0}")]
    Failed(String),
}

/// What the provider can say about the local model right now.
#[derive(Debug, Clone, Default, PartialEq, Serialize, ToSchema)]
pub struct ProviderStatus {
    pub configured: bool,
    pub reachable: bool,
    /// `ollama`, `mock` or `disabled`.
    pub provider: String,
    pub model: String,
    /// The model tag is pulled.
    pub model_present: bool,
    /// The model is loaded in memory now.
    pub model_loaded: bool,
    /// Memory the loaded model uses, from Ollama's `/api/ps`.
    pub memory_bytes: Option<u64>,
    /// Every slot is taken.
    pub busy: bool,
}

/// What runs a model call. This is also where another provider would plug in:
/// as an `AiProvider` that sends each task where its route says, and answers
/// `provider_for` and `model_for` for it. Schema validation, quote checks and
/// the fact-ID grounding gate sit outside this trait, in the engine and the
/// tailor route, so they run on whatever any provider returns.
pub trait AiProvider: Send + Sync {
    fn name(&self) -> &'static str;
    fn model(&self) -> &str;
    /// The provider that serves `task`, as the audit row records it.
    fn provider_for(&self, _task: AiTask) -> &'static str {
        self.name()
    }
    /// The model that serves `task`. It decides the prompt, cache key and audit
    /// row as well as the call itself.
    fn model_for(&self, _task: AiTask) -> &str {
        self.model()
    }
    /// False for `DisabledAiProvider`: callers must not start AI work.
    fn is_enabled(&self) -> bool {
        true
    }
    fn complete<'a>(&'a self, req: ChatRequest) -> BoxFuture<'a, Result<ChatResponse, AiError>>;
    fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus>;
}

pub const AI_DISABLED_MESSAGE: &str =
    "Local AI is not configured (set AI_LOCAL_URL to the Ollama address, or AI_DEMO_MODE=true)";

/// Used when no local model is configured outside demo mode: no silent mock answers.
#[derive(Debug, Default, Clone)]
pub struct DisabledAiProvider;

impl AiProvider for DisabledAiProvider {
    fn name(&self) -> &'static str {
        "disabled"
    }

    fn model(&self) -> &str {
        ""
    }

    fn is_enabled(&self) -> bool {
        false
    }

    fn complete<'a>(&'a self, _req: ChatRequest) -> BoxFuture<'a, Result<ChatResponse, AiError>> {
        Box::pin(async { Err(AiError::Unavailable(AI_DISABLED_MESSAGE.to_string())) })
    }

    fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus> {
        Box::pin(async {
            ProviderStatus {
                provider: "disabled".into(),
                ..ProviderStatus::default()
            }
        })
    }
}

/// Which provider the API runs with.
pub fn select_ai_provider(config: &AppConfig) -> Arc<dyn AiProvider> {
    if config.ai_demo_mode {
        tracing::info!("AI_DEMO_MODE=true: using MockAiProvider");
        return Arc::new(MockAiProvider);
    }
    match config.ai_local.url.as_deref() {
        Some(url) => {
            // Startup validation has already refused a wrong AI_TASK_MODELS.
            let routes = config.ai_local.task_routes().unwrap_or_default();
            tracing::info!(model = %config.ai_local.model, routes = routes.len(), "local AI via Ollama");
            // Exhaustive, so a new kind of provider has to be handled here.
            let local_models = routes
                .into_iter()
                .map(|(task, route)| match route.provider {
                    ProviderKind::Local => (task, route.model),
                })
                .collect();
            Arc::new(
                local::OllamaProvider::new(
                    url.to_string(),
                    config.ai_local.model.clone(),
                    config.ai_local.concurrency,
                )
                .with_task_models(local_models),
            )
        }
        None => {
            tracing::info!("AI_LOCAL_URL not set: AI routes return 503");
            Arc::new(DisabledAiProvider)
        }
    }
}

/// `qwen3.5:9b` -> `qwen3.5`. Prompt overrides are chosen by family.
pub fn model_family(model: &str) -> &str {
    let name = model.rsplit('/').next().unwrap_or(model);
    name.split(':').next().unwrap_or(name).trim()
}

/// Rough token count (4 characters a token) for budget checks before a call.
pub fn estimate_tokens(text: &str) -> usize {
    text.chars().count().div_ceil(4)
}

pub fn strip_markdown_json_fence(raw: &str) -> &str {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("```json") {
        if let Some(inner) = rest.strip_suffix("```") {
            return inner.trim();
        }
    }
    if let Some(rest) = trimmed.strip_prefix("```") {
        if let Some(inner) = rest.strip_suffix("```") {
            return inner.trim();
        }
    }
    trimmed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::LocalAiConfig;

    #[test]
    fn task_names_round_trip_and_tailor_is_never_cached() {
        for task in AiTask::ALL {
            assert_eq!(AiTask::parse(task.as_str()), Some(task));
            assert_eq!(
                serde_json::to_value(task).unwrap(),
                serde_json::json!(task.as_str())
            );
        }
        assert!(!AiTask::Tailor.cacheable());
        assert!(AiTask::JobScore.cacheable());
    }

    #[test]
    fn families_and_fences() {
        assert_eq!(model_family("qwen3.5:9b"), "qwen3.5");
        assert_eq!(model_family("gemma4:e4b"), "gemma4");
        assert_eq!(model_family("library/qwen3.5:9b"), "qwen3.5");
        assert_eq!(model_family("mistral"), "mistral");
        assert_eq!(strip_markdown_json_fence("```json\n{}\n```"), "{}");
        assert_eq!(strip_markdown_json_fence(" {} "), "{}");
        assert_eq!(estimate_tokens("abcdefgh"), 2);
    }

    #[test]
    fn provider_selection() {
        let demo = AppConfig {
            ai_demo_mode: true,
            ..AppConfig::default()
        };
        assert_eq!(select_ai_provider(&demo).name(), "mock");
        let local = AppConfig {
            ai_local: LocalAiConfig {
                url: Some("http://127.0.0.1:11434".into()),
                ..LocalAiConfig::default()
            },
            ..AppConfig::default()
        };
        let p = select_ai_provider(&local);
        assert_eq!((p.name(), p.model()), ("ollama", "qwen3.5:9b"));
        let off = select_ai_provider(&AppConfig::default());
        assert_eq!(off.name(), "disabled");
        assert!(!off.is_enabled());
    }
}
