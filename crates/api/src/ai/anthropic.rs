//! Anthropic's Messages API as an opt-in AI provider (ADR-016).
//!
//! Only a user who chose Anthropic, confirmed the warning and saved a key gets
//! this provider (see `anthropic_settings`). It sits behind the same
//! `AiProvider` trait as the local providers and follows the same contract:
//! one slot, the same error classes, and tools are never offered. `Unavailable`
//! means "down, unreachable, timed out, overloaded or rate-limited" and the
//! work waits. `Failed` means the request or the key was refused. The caller
//! never falls back to a local model: that is decided one level up, and the
//! engine treats this provider's errors exactly like the local ones.
//!
//! The key is held in memory only. `Debug` redacts it, and no error message
//! built here contains it or the response body.

use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tokio::sync::Semaphore;

use super::{
    AiError, AiProvider, BoxFuture, ChatMessage, ChatRequest, ChatResponse, ProviderStatus,
};

pub const ANTHROPIC_BASE_URL: &str = "https://api.anthropic.com";
pub const ANTHROPIC_VERSION: &str = "2023-06-01";
/// The only model names the app will send. Fixed in code, not free text (ADR-016).
/// The default is not chosen here: the user picks one in Settings.
pub const ANTHROPIC_MODELS: [&str; 2] = ["claude-haiku-5-5", "claude-sonnet-5-5"];
pub const MAX_KEY_LEN: usize = 300;

pub fn is_allowed_model(model: &str) -> bool {
    ANTHROPIC_MODELS.contains(&model)
}

/// Checks a pasted key's shape. Keys are never logged, so this only catches
/// an empty, oversized or obviously wrong value.
pub fn check_key_shape(key: &str) -> Result<(), String> {
    if key.is_empty() {
        return Err("API key is empty.".into());
    }
    if key.len() > MAX_KEY_LEN {
        return Err("API key is too long.".into());
    }
    if !key.starts_with("sk-ant-") || key.chars().any(char::is_whitespace) {
        return Err("API key should start with sk-ant- and contain no spaces.".into());
    }
    Ok(())
}

#[derive(Clone)]
pub struct AnthropicProvider {
    client: reqwest::Client,
    base_url: String,
    api_key: Arc<str>,
    model: String,
    slots: Arc<Semaphore>,
}

impl std::fmt::Debug for AnthropicProvider {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AnthropicProvider")
            .field("base_url", &self.base_url)
            .field("model", &self.model)
            .field("api_key", &"<redacted>")
            .finish()
    }
}

impl AnthropicProvider {
    /// Refuses any model name that is not on the allow-list.
    pub fn new(
        base_url: String,
        api_key: String,
        model: String,
        concurrency: usize,
    ) -> Result<Self, String> {
        if !is_allowed_model(&model) {
            return Err(format!(
                "{model} is not an allowed Anthropic model. Choose one of: {}.",
                ANTHROPIC_MODELS.join(", ")
            ));
        }
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Ok(Self {
            client,
            base_url: base_url.trim_end_matches('/').to_string(),
            api_key: Arc::from(api_key),
            model,
            slots: Arc::new(Semaphore::new(concurrency.max(1))),
        })
    }
}

#[derive(Serialize)]
struct MessagesBody<'a> {
    model: &'a str,
    max_tokens: u32,
    temperature: f32,
    #[serde(skip_serializing_if = "String::is_empty")]
    system: String,
    messages: Vec<Turn<'a>>,
}

#[derive(Serialize)]
struct Turn<'a> {
    role: &'static str,
    content: &'a str,
}

#[derive(Deserialize)]
struct MessagesReply {
    #[serde(default)]
    model: String,
    #[serde(default)]
    content: Vec<Block>,
    #[serde(default)]
    stop_reason: Option<String>,
    #[serde(default)]
    usage: Option<Usage>,
}

#[derive(Deserialize)]
struct Block {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    text: Option<String>,
}

#[derive(Deserialize)]
struct Usage {
    #[serde(default)]
    input_tokens: Option<u32>,
    #[serde(default)]
    output_tokens: Option<u32>,
}

/// The system prompt, then the schema the reply must match. Messages carry
/// only user and assistant turns, because Anthropic takes the system text
/// apart from the turns.
fn split_messages<'a>(
    messages: &'a [ChatMessage],
    schema: Option<&str>,
) -> (String, Vec<Turn<'a>>) {
    let mut system: Vec<&str> = Vec::new();
    let mut turns = Vec::new();
    for m in messages {
        match m.role {
            "system" => system.push(&m.content),
            role => turns.push(Turn {
                role: if role == "assistant" {
                    "assistant"
                } else {
                    "user"
                },
                content: &m.content,
            }),
        }
    }
    let mut text = system.join("\n\n");
    if let Some(schema) = schema {
        text.push_str(
            "\n\nReply with one JSON object only, matching this JSON Schema. No prose, no code fence:\n",
        );
        text.push_str(schema);
    }
    (text, turns)
}

fn map_transport(err: reqwest::Error) -> AiError {
    if err.is_timeout() {
        AiError::Unavailable("Anthropic did not answer in time".into())
    } else if err.is_connect() {
        AiError::Unavailable("cannot reach Anthropic".into())
    } else {
        AiError::Unavailable("request to Anthropic failed".into())
    }
}

/// Status codes that mean "try later" (overloaded, rate-limited, server fault).
/// Anything else the request or the key caused.
fn map_status(status: reqwest::StatusCode, error_type: Option<String>) -> AiError {
    let detail = error_type
        .map(|t| t.chars().take(60).collect::<String>())
        .unwrap_or_default();
    let text = format!("Anthropic answered {}{}", status.as_u16(), suffix(&detail));
    if status.is_server_error() || status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        AiError::Unavailable(text)
    } else {
        AiError::Failed(text)
    }
}

fn suffix(detail: &str) -> String {
    if detail.is_empty() {
        String::new()
    } else {
        format!(" ({detail})")
    }
}

#[derive(Deserialize)]
struct ErrorEnvelope {
    error: Option<ErrorBody>,
}

#[derive(Deserialize)]
struct ErrorBody {
    #[serde(rename = "type", default)]
    kind: Option<String>,
}

impl AiProvider for AnthropicProvider {
    fn name(&self) -> &'static str {
        "anthropic"
    }

    fn model(&self) -> &str {
        &self.model
    }

    fn complete<'a>(&'a self, req: ChatRequest) -> BoxFuture<'a, Result<ChatResponse, AiError>> {
        Box::pin(async move {
            let started = Instant::now();
            let _permit =
                match tokio::time::timeout(req.slot_wait, self.slots.clone().acquire_owned()).await
                {
                    Ok(Ok(permit)) => permit,
                    _ => return Err(AiError::Busy),
                };
            let (system, turns) = split_messages(&req.messages, req.schema);
            let body = MessagesBody {
                model: &self.model,
                max_tokens: req.num_predict,
                temperature: req.temperature,
                system,
                messages: turns,
            };
            let resp = self
                .client
                .post(format!("{}/v1/messages", self.base_url))
                .header("x-api-key", self.api_key.as_ref())
                .header("anthropic-version", ANTHROPIC_VERSION)
                .timeout(req.timeout)
                .json(&body)
                .send()
                .await
                .map_err(map_transport)?;
            let status = resp.status();
            if !status.is_success() {
                let error_type = resp
                    .json::<ErrorEnvelope>()
                    .await
                    .ok()
                    .and_then(|e| e.error)
                    .and_then(|e| e.kind);
                return Err(map_status(status, error_type));
            }
            let reply: MessagesReply = resp
                .json()
                .await
                .map_err(|_| AiError::Failed("unreadable Anthropic reply".into()))?;
            if reply.content.iter().any(|b| b.kind != "text") {
                return Err(AiError::Failed(
                    "Anthropic reply used a tool, which the app never offers".into(),
                ));
            }
            let content: String = reply
                .content
                .iter()
                .filter_map(|b| b.text.as_deref())
                .collect();
            if content.is_empty() {
                return Err(AiError::Failed("Anthropic reply had no text".into()));
            }
            let usage = reply.usage;
            Ok(ChatResponse {
                content,
                model: if reply.model.is_empty() {
                    self.model.clone()
                } else {
                    reply.model
                },
                prompt_tokens: usage.as_ref().and_then(|u| u.input_tokens),
                completion_tokens: usage.as_ref().and_then(|u| u.output_tokens),
                latency_ms: started.elapsed().as_millis() as u64,
                truncated: reply.stop_reason.as_deref() == Some("max_tokens"),
            })
        })
    }

    /// Nothing is probed: a status check must not spend tokens. `configured`
    /// is true and the model is on the allow-list. `reachable` is reported as
    /// true because the app has no cheap way to ask; a down API shows up as a
    /// waiting call on the next run, and the audit row records it.
    fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus> {
        Box::pin(async move {
            ProviderStatus {
                configured: true,
                reachable: true,
                provider: "anthropic".into(),
                model: self.model.clone(),
                model_present: true,
                model_loaded: false,
                memory_bytes: None,
                busy: self.slots.available_permits() == 0,
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    };

    use axum::{
        http::{HeaderMap, StatusCode},
        response::{IntoResponse, Response},
        routing::post,
        Json, Router,
    };

    use super::*;
    use crate::ai::{prompts, AiTask};

    const KEY: &str = "sk-ant-FAKE-TESTKEY-0000";
    const SCORE: &str = r#"{"reasoning":"ok","score":4}"#;

    #[derive(Clone)]
    enum Reply {
        Ok(String, &'static str),
        Tool,
        Status(u16, &'static str),
        Slow(u64),
    }

    #[derive(Clone)]
    struct Fake {
        reply: Reply,
        seen: Arc<Mutex<Vec<(HeaderMap, serde_json::Value)>>>,
        hits: Arc<AtomicUsize>,
    }

    async fn messages(
        axum::extract::State(f): axum::extract::State<Fake>,
        headers: HeaderMap,
        Json(body): Json<serde_json::Value>,
    ) -> Response {
        f.hits.fetch_add(1, Ordering::SeqCst);
        f.seen.lock().unwrap().push((headers, body.clone()));
        let model = body["model"].clone();
        match f.reply.clone() {
            Reply::Ok(text, stop) => Json(serde_json::json!({
                "model": model,
                "content": [{"type": "text", "text": text}],
                "stop_reason": stop,
                "usage": {"input_tokens": 100, "output_tokens": 20}
            }))
            .into_response(),
            Reply::Tool => Json(serde_json::json!({
                "model": model,
                "content": [{"type": "tool_use", "id": "t", "name": "x", "input": {}}],
                "stop_reason": "tool_use"
            }))
            .into_response(),
            Reply::Status(code, kind) => (
                StatusCode::from_u16(code).unwrap(),
                Json(serde_json::json!({
                    "type": "error",
                    "error": {"type": kind, "message": "echoed key would be bad"}
                })),
            )
                .into_response(),
            Reply::Slow(ms) => {
                tokio::time::sleep(Duration::from_millis(ms)).await;
                Json(serde_json::json!({
                    "model": model,
                    "content": [{"type": "text", "text": SCORE}],
                    "stop_reason": "end_turn"
                }))
                .into_response()
            }
        }
    }

    /// A fake Messages API on a random local port.
    async fn start(reply: Reply) -> (String, Fake) {
        let fake = Fake {
            reply,
            seen: Arc::new(Mutex::new(Vec::new())),
            hits: Arc::new(AtomicUsize::new(0)),
        };
        let app = Router::new()
            .route("/v1/messages", post(messages))
            .with_state(fake.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.ok();
        });
        (format!("http://{addr}"), fake)
    }

    fn dead_url() -> String {
        "http://127.0.0.1:1".into()
    }

    fn provider(base: String, model: &str) -> AnthropicProvider {
        AnthropicProvider::new(base, KEY.into(), model.into(), 1).unwrap()
    }

    fn req(timeout_ms: u64) -> ChatRequest {
        ChatRequest {
            task: AiTask::JobScore,
            messages: vec![
                ChatMessage::system("be brief"),
                ChatMessage::user("score this job"),
            ],
            schema: Some(prompts::schema(AiTask::JobScore)),
            think: false,
            temperature: 0.1,
            seed: Some(7),
            num_predict: 256,
            num_ctx: 8192,
            timeout: Duration::from_millis(timeout_ms),
            slot_wait: Duration::from_secs(2),
        }
    }

    #[test]
    fn only_allow_listed_models_are_built() {
        assert!(AnthropicProvider::new(dead_url(), KEY.into(), "qwen3:cloud".into(), 1).is_err());
        assert!(AnthropicProvider::new(dead_url(), KEY.into(), "claude-opus-9".into(), 1).is_err());
        assert!(
            AnthropicProvider::new(dead_url(), KEY.into(), "claude-haiku-5-5".into(), 1).is_ok()
        );
    }

    #[test]
    fn debug_and_key_shape_never_expose_the_key() {
        let p = provider(dead_url(), "claude-haiku-5-5");
        let shown = format!("{p:?}");
        assert!(!shown.contains("TESTKEY") && shown.contains("redacted"));
        assert!(check_key_shape("").is_err());
        assert!(check_key_shape("sk-ant-has space").is_err());
        assert!(check_key_shape("not-a-key").is_err());
        assert!(check_key_shape(KEY).is_ok());
    }

    #[tokio::test]
    async fn sends_the_key_header_model_and_schema_and_never_tools() {
        let (url, fake) = start(Reply::Ok(SCORE.into(), "end_turn")).await;
        let p = provider(url, "claude-haiku-5-5");
        let resp = p.complete(req(5_000)).await.unwrap();
        assert_eq!(resp.content, SCORE);
        assert_eq!(resp.model, "claude-haiku-5-5");
        assert_eq!(
            (resp.prompt_tokens, resp.completion_tokens),
            (Some(100), Some(20))
        );
        assert!(!resp.truncated);

        let seen = fake.seen.lock().unwrap();
        let (headers, body) = &seen[0];
        assert_eq!(headers["x-api-key"], KEY);
        assert_eq!(headers["anthropic-version"], ANTHROPIC_VERSION);
        assert_eq!(body["model"], "claude-haiku-5-5");
        assert_eq!(body["max_tokens"], 256);
        assert_eq!(body["messages"][0]["role"], "user");
        assert!(body["system"].as_str().unwrap().contains("be brief"));
        assert!(body["system"].as_str().unwrap().contains("JSON Schema"));
        assert!(body.get("tools").is_none() && body.get("tool_choice").is_none());
    }

    #[tokio::test]
    async fn max_tokens_is_truncation_and_tool_use_is_refused() {
        let (url, _) = start(Reply::Ok("{\"reasoning\"".into(), "max_tokens")).await;
        let resp = provider(url, "claude-haiku-5-5")
            .complete(req(5_000))
            .await
            .unwrap();
        assert!(resp.truncated);

        let (url, _) = start(Reply::Tool).await;
        let err = provider(url, "claude-haiku-5-5")
            .complete(req(5_000))
            .await
            .unwrap_err();
        assert!(
            matches!(&err, AiError::Failed(m) if m.contains("tool")),
            "{err:?}"
        );
    }

    #[tokio::test]
    async fn down_overloaded_and_rate_limited_are_unavailable_so_work_waits() {
        let err = provider(dead_url(), "claude-haiku-5-5")
            .complete(req(5_000))
            .await
            .unwrap_err();
        assert!(matches!(&err, AiError::Unavailable(m) if m.contains("cannot reach")));

        for code in [429u16, 500, 529] {
            let (url, _) = start(Reply::Status(code, "overloaded_error")).await;
            let err = provider(url, "claude-haiku-5-5")
                .complete(req(5_000))
                .await
                .unwrap_err();
            assert!(matches!(err, AiError::Unavailable(_)), "{code}: {err:?}");
        }

        let (url, _) = start(Reply::Slow(1_000)).await;
        let err = provider(url, "claude-haiku-5-5")
            .complete(req(100))
            .await
            .unwrap_err();
        assert!(
            matches!(&err, AiError::Unavailable(m) if m.contains("in time")),
            "{err:?}"
        );
    }

    #[tokio::test]
    async fn refused_key_or_request_is_failed_and_errors_never_echo_the_key() {
        for (code, kind) in [
            (401u16, "authentication_error"),
            (400, "invalid_request_error"),
        ] {
            let (url, _) = start(Reply::Status(code, kind)).await;
            let err = provider(url, "claude-haiku-5-5")
                .complete(req(5_000))
                .await
                .unwrap_err();
            assert!(
                matches!(&err, AiError::Failed(m) if m.contains(&code.to_string())),
                "{err:?}"
            );
            let text = format!("{err:?}");
            assert!(
                !text.contains("TESTKEY") && !text.contains("echoed key"),
                "{text}"
            );
        }
    }

    #[tokio::test]
    async fn status_is_configured_but_not_probed() {
        let st = provider(dead_url(), "claude-haiku-5-5").status().await;
        assert!(st.configured && st.reachable);
        assert_eq!(st.provider, "anthropic");
    }
}
