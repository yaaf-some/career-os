//! llama.cpp's `llama-server` over its OpenAI-compatible `/v1/chat/completions`
//! (`AI_LOCAL_PROVIDER=llamacpp`). The bench gets its own instance on its own
//! port; the Hindsight slot on :8098 is never reused here.
//!
//! Same contract as `OllamaProvider`: one shared slot (`LOCAL_LLM_CONCURRENCY`),
//! the schema sent as a `json_schema` response format with `reasoning` first,
//! tools never offered, and the same error classes. `Unavailable` is "down,
//! unreachable, timed out or 5xx" (batch work waits); `Failed` is anything the
//! request or the model caused. The context window is fixed when the server
//! starts (`-c`), so `num_ctx` is not sent. `AI_LOCAL_MODEL` is sent as `model`
//! and should match the server's `--alias`.

use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use tokio::sync::Semaphore;

use super::{
    AiError, AiProvider, BoxFuture, ChatMessage, ChatRequest, ChatResponse, ProviderStatus,
};

#[derive(Debug, Clone)]
pub struct LlamaCppProvider {
    client: reqwest::Client,
    base_url: String,
    model: String,
    slots: Arc<Semaphore>,
}

impl LlamaCppProvider {
    pub fn new(base_url: String, model: String, concurrency: usize) -> Self {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            client,
            base_url: base_url.trim_end_matches('/').to_string(),
            model,
            slots: Arc::new(Semaphore::new(concurrency.max(1))),
        }
    }
}

#[derive(Serialize)]
struct ChatBody<'a> {
    model: &'a str,
    messages: &'a [ChatMessage],
    stream: bool,
    temperature: f32,
    max_tokens: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    seed: Option<u32>,
    /// Passed through verbatim so the schema's property order is kept.
    #[serde(skip_serializing_if = "Option::is_none")]
    response_format: Option<ResponseFormat<'a>>,
    chat_template_kwargs: ChatTemplateKwargs,
}

#[derive(Serialize)]
struct ResponseFormat<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    json_schema: JsonSchema<'a>,
}

#[derive(Serialize)]
struct JsonSchema<'a> {
    name: &'static str,
    schema: &'a RawValue,
}

/// Templates that understand it switch thinking on or off; others ignore it.
#[derive(Serialize)]
struct ChatTemplateKwargs {
    enable_thinking: bool,
}

#[derive(Deserialize)]
struct ChatReply {
    #[serde(default)]
    model: String,
    #[serde(default)]
    choices: Vec<Choice>,
    #[serde(default)]
    usage: Option<Usage>,
}

#[derive(Deserialize)]
struct Choice {
    message: ReplyMessage,
    #[serde(default)]
    finish_reason: Option<String>,
}

#[derive(Deserialize)]
struct ReplyMessage {
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    tool_calls: Option<Vec<serde_json::Value>>,
}

#[derive(Deserialize)]
struct Usage {
    #[serde(default)]
    prompt_tokens: Option<u32>,
    #[serde(default)]
    completion_tokens: Option<u32>,
}

fn short(text: &str) -> String {
    text.chars().take(300).collect()
}

fn map_transport(base: &str, err: reqwest::Error) -> AiError {
    if err.is_timeout() {
        AiError::Unavailable(format!("llama.cpp at {base} did not answer in time"))
    } else if err.is_connect() {
        AiError::Unavailable(format!("cannot reach llama.cpp at {base}"))
    } else {
        AiError::Unavailable(format!("request to llama.cpp failed: {err}"))
    }
}

impl AiProvider for LlamaCppProvider {
    fn name(&self) -> &'static str {
        "llamacpp"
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
            let schema = req
                .schema
                .map(|s| RawValue::from_string(s.to_string()))
                .transpose()
                .map_err(|e| AiError::Failed(format!("invalid schema file: {e}")))?;

            let body = ChatBody {
                model: &self.model,
                messages: &req.messages,
                stream: false,
                temperature: req.temperature,
                max_tokens: req.num_predict,
                seed: req.seed,
                response_format: schema.as_deref().map(|schema| ResponseFormat {
                    kind: "json_schema",
                    json_schema: JsonSchema {
                        name: "reply",
                        schema,
                    },
                }),
                chat_template_kwargs: ChatTemplateKwargs {
                    enable_thinking: req.think,
                },
            };
            let resp = self
                .client
                .post(format!("{}/v1/chat/completions", self.base_url))
                .timeout(req.timeout)
                .json(&body)
                .send()
                .await
                .map_err(|e| map_transport(&self.base_url, e))?;
            let status = resp.status();
            if !status.is_success() {
                let text = resp.text().await.unwrap_or_default();
                return Err(if status.is_server_error() {
                    AiError::Unavailable(format!("llama.cpp {status}: {}", short(&text)))
                } else {
                    AiError::Failed(format!("llama.cpp {status}: {}", short(&text)))
                });
            }
            let reply: ChatReply = resp
                .json()
                .await
                .map_err(|e| AiError::Failed(format!("unreadable llama.cpp reply: {e}")))?;
            let choice = reply
                .choices
                .into_iter()
                .next()
                .ok_or_else(|| AiError::Failed("llama.cpp reply had no choices".into()))?;
            if choice
                .message
                .tool_calls
                .as_ref()
                .is_some_and(|calls| !calls.is_empty())
            {
                return Err(AiError::Failed(
                    "the model tried to call a tool; tools are never offered".into(),
                ));
            }
            let usage = reply.usage.unwrap_or(Usage {
                prompt_tokens: None,
                completion_tokens: None,
            });
            Ok(ChatResponse {
                content: choice.message.content.unwrap_or_default(),
                model: if reply.model.is_empty() {
                    self.model.clone()
                } else {
                    reply.model
                },
                prompt_tokens: usage.prompt_tokens,
                completion_tokens: usage.completion_tokens,
                latency_ms: started.elapsed().as_millis() as u64,
                truncated: choice.finish_reason.as_deref() == Some("length"),
            })
        })
    }

    fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus> {
        Box::pin(async move {
            let mut status = ProviderStatus {
                configured: true,
                provider: "llamacpp".into(),
                model: self.model.clone(),
                busy: self.slots.available_permits() == 0,
                ..ProviderStatus::default()
            };
            let get = |path: &str| {
                self.client
                    .get(format!("{}{path}", self.base_url))
                    .timeout(Duration::from_secs(3))
                    .send()
            };

            // llama-server answers /health with 503 while it is still loading.
            let Ok(health) = get("/health").await else {
                return status;
            };
            status.reachable = true;
            status.model_loaded = health.status().is_success();

            if let Ok(resp) = get("/v1/models").await {
                if let Ok(list) = resp.json::<serde_json::Value>().await {
                    status.model_present = list["data"].as_array().is_some_and(|models| {
                        models.iter().any(|m| m["id"].as_str() == Some(&self.model))
                    });
                }
            }
            status
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    };

    use axum::{
        extract::State,
        http::StatusCode,
        response::{IntoResponse, Response},
        routing::{get, post},
        Json, Router,
    };

    use super::*;
    use crate::ai::{
        engine::{run_task, Outcome, RunSettings},
        prompts, AiTask, JobScoreOutput,
    };

    /// One canned answer; the last one repeats.
    #[derive(Clone, Debug)]
    enum Reply {
        Content(String),
        Truncated(String),
        ToolCall,
        Status(u16, String),
        Slow(u64, String),
    }

    /// Mock llama-server: records every request body and answers from a script.
    #[derive(Clone)]
    struct Fake {
        replies: Arc<Mutex<Vec<Reply>>>,
        requests: Arc<Mutex<Vec<serde_json::Value>>>,
        in_flight: Arc<AtomicUsize>,
        max_in_flight: Arc<AtomicUsize>,
    }

    impl Fake {
        fn requests(&self) -> Vec<serde_json::Value> {
            self.requests.lock().unwrap().clone()
        }
    }

    async fn chat(State(f): State<Fake>, Json(body): Json<serde_json::Value>) -> Response {
        let now = f.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
        f.max_in_flight.fetch_max(now, Ordering::SeqCst);
        f.requests.lock().unwrap().push(body.clone());
        let reply = {
            let mut replies = f.replies.lock().unwrap();
            if replies.len() > 1 {
                replies.remove(0)
            } else {
                replies[0].clone()
            }
        };
        let ok = |content: String, finish: &str| {
            Json(serde_json::json!({
                "model": body["model"],
                "choices": [{
                    "index": 0,
                    "message": {"role": "assistant", "content": content},
                    "finish_reason": finish
                }],
                "usage": {"prompt_tokens": 100, "completion_tokens": 20}
            }))
            .into_response()
        };
        let out = match reply {
            Reply::Content(c) => ok(c, "stop"),
            Reply::Truncated(c) => ok(c, "length"),
            Reply::ToolCall => Json(serde_json::json!({
                "model": body["model"],
                "choices": [{
                    "index": 0,
                    "message": {"role": "assistant", "content": null,
                        "tool_calls": [{"id": "1", "type": "function",
                            "function": {"name": "x", "arguments": "{}"}}]},
                    "finish_reason": "tool_calls"
                }]
            }))
            .into_response(),
            Reply::Status(code, text) => (
                StatusCode::from_u16(code).unwrap(),
                Json(serde_json::json!({"error": {"message": text}})),
            )
                .into_response(),
            Reply::Slow(ms, c) => {
                tokio::time::sleep(Duration::from_millis(ms)).await;
                ok(c, "stop")
            }
        };
        f.in_flight.fetch_sub(1, Ordering::SeqCst);
        out
    }

    async fn health() -> StatusCode {
        StatusCode::OK
    }

    async fn models() -> Json<serde_json::Value> {
        Json(serde_json::json!({
            "object": "list",
            "data": [{"id": "qwen3.5:9b", "object": "model"}]
        }))
    }

    async fn start(replies: Vec<Reply>) -> (String, Fake) {
        let fake = Fake {
            replies: Arc::new(Mutex::new(replies)),
            requests: Arc::new(Mutex::new(Vec::new())),
            in_flight: Arc::new(AtomicUsize::new(0)),
            max_in_flight: Arc::new(AtomicUsize::new(0)),
        };
        let app = Router::new()
            .route("/v1/chat/completions", post(chat))
            .route("/health", get(health))
            .route("/v1/models", get(models))
            .with_state(fake.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}"), fake)
    }

    /// A URL where nothing listens.
    fn dead_url() -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        drop(listener);
        url
    }

    const SCORE: &str = r#"{"reasoning":"ok","role_stack":30,"level_reachability":20,"vibe_culture":15,"logistics_comp":10,"dealbreaker_triggered":false,"dealbreaker_reason":"","recommended_status":"pending_triage","rationale":"fits","archetype":"Platform"}"#;

    fn req(task: AiTask, slot_wait_ms: u64, timeout_ms: u64) -> ChatRequest {
        ChatRequest {
            task,
            messages: vec![ChatMessage::system("sys"), ChatMessage::user("hello")],
            schema: Some(prompts::schema(task)),
            think: false,
            temperature: 0.1,
            seed: Some(7),
            num_predict: 256,
            num_ctx: 8192,
            timeout: Duration::from_millis(timeout_ms),
            slot_wait: Duration::from_millis(slot_wait_ms),
        }
    }

    fn settings() -> RunSettings {
        RunSettings {
            num_ctx: 8192,
            timeout: Duration::from_secs(5),
            slot_wait: Duration::from_secs(1),
        }
    }

    #[tokio::test]
    async fn sends_openai_shape_with_schema_and_never_tools() {
        let (url, fake) = start(vec![Reply::Content(SCORE.into())]).await;
        let p = LlamaCppProvider::new(format!("{url}/"), "qwen3.5:9b".into(), 1);
        let resp = p.complete(req(AiTask::JobScore, 100, 5_000)).await.unwrap();
        assert_eq!(resp.content, SCORE);
        assert_eq!(resp.model, "qwen3.5:9b");
        assert_eq!(
            (resp.prompt_tokens, resp.completion_tokens),
            (Some(100), Some(20))
        );
        assert!(!resp.truncated);

        let body = &fake.requests()[0];
        assert_eq!(body["model"], "qwen3.5:9b");
        assert_eq!(body["stream"], false);
        assert_eq!(body["max_tokens"], 256);
        assert_eq!(body["seed"], 7);
        assert_eq!(body["chat_template_kwargs"]["enable_thinking"], false);
        assert!(body.get("num_ctx").is_none() && body.get("options").is_none());
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["response_format"]["type"], "json_schema");
        assert_eq!(body["response_format"]["json_schema"]["name"], "reply");
        assert_eq!(
            body["response_format"]["json_schema"]["schema"]["properties"]["reasoning"]["type"],
            "string"
        );
        assert!(body.get("tools").is_none() && body.get("tool_choice").is_none());
    }

    #[tokio::test]
    async fn schema_keeps_reasoning_first_on_the_wire() {
        // Read the raw text: a serde_json::Value would sort the keys.
        let schema = RawValue::from_string(prompts::schema(AiTask::JobScore).into()).unwrap();
        let body = serde_json::to_string(&ChatBody {
            model: "m",
            messages: &[ChatMessage::user("hi")],
            stream: false,
            temperature: 0.1,
            max_tokens: 256,
            seed: None,
            response_format: Some(ResponseFormat {
                kind: "json_schema",
                json_schema: JsonSchema {
                    name: "reply",
                    schema: &schema,
                },
            }),
            chat_template_kwargs: ChatTemplateKwargs {
                enable_thinking: false,
            },
        })
        .unwrap();
        let props = body.find("\"properties\"").unwrap();
        assert!(body[props..].starts_with("\"properties\": {\n    \"reasoning\""));
        assert!(!body.contains("\"seed\""));
    }

    #[tokio::test]
    async fn a_reply_reports_truncation_and_empty_model_falls_back() {
        let (url, _) = start(vec![Reply::Truncated("{\"reasoning\"".into())]).await;
        let p = LlamaCppProvider::new(url, "m".into(), 1);
        let resp = p.complete(req(AiTask::JobScore, 100, 5_000)).await.unwrap();
        assert!(resp.truncated);
        assert_eq!(resp.model, "m");
    }

    #[tokio::test]
    async fn errors_map_to_unavailable_failed_and_tool_refusal() {
        let p = LlamaCppProvider::new(dead_url(), "m".into(), 1);
        let err = p
            .complete(req(AiTask::JobScore, 100, 5_000))
            .await
            .unwrap_err();
        assert!(matches!(&err, AiError::Unavailable(m) if m.contains("cannot reach")));

        for (reply, check) in [
            (
                Reply::Status(503, "loading model".into()),
                (|e: &AiError| matches!(e, AiError::Unavailable(_))) as fn(&AiError) -> bool,
            ),
            (
                Reply::Status(400, "bad request".into()),
                |e| matches!(e, AiError::Failed(m) if m.contains("400")),
            ),
            (
                Reply::Status(404, "model not found".into()),
                |e| matches!(e, AiError::Failed(m) if m.contains("404")),
            ),
            (
                Reply::ToolCall,
                |e| matches!(e, AiError::Failed(m) if m.contains("tool")),
            ),
        ] {
            let (url, _) = start(vec![reply]).await;
            let p = LlamaCppProvider::new(url, "m".into(), 1);
            let err = p
                .complete(req(AiTask::JobScore, 100, 5_000))
                .await
                .unwrap_err();
            assert!(check(&err), "{err:?}");
        }
    }

    #[tokio::test]
    async fn a_slow_server_times_out_as_unavailable() {
        let (url, _) = start(vec![Reply::Slow(1_000, SCORE.into())]).await;
        let p = LlamaCppProvider::new(url, "m".into(), 1);
        let err = p
            .complete(req(AiTask::JobScore, 100, 100))
            .await
            .unwrap_err();
        assert!(
            matches!(&err, AiError::Unavailable(m) if m.contains("did not answer in time")),
            "{err:?}"
        );
    }

    #[tokio::test]
    async fn one_slot_serialises_calls_and_a_full_slot_is_busy() {
        let (url, fake) = start(vec![Reply::Slow(150, SCORE.into())]).await;
        let p = Arc::new(LlamaCppProvider::new(url, "m".into(), 1));
        let (a, b) = tokio::join!(
            p.complete(req(AiTask::JobScore, 2_000, 5_000)),
            p.complete(req(AiTask::JobScore, 2_000, 5_000))
        );
        assert!(a.is_ok() && b.is_ok());
        assert_eq!(fake.max_in_flight.load(Ordering::SeqCst), 1);

        let slow = p.clone();
        let running =
            tokio::spawn(async move { slow.complete(req(AiTask::JobScore, 2_000, 5_000)).await });
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(
            p.complete(req(AiTask::JobScore, 10, 5_000)).await,
            Err(AiError::Busy)
        );
        assert!(p.status().await.busy);
        running.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn status_reports_reachable_loaded_and_presence() {
        let (url, _) = start(vec![Reply::Content(SCORE.into())]).await;
        let s = LlamaCppProvider::new(url.clone(), "qwen3.5:9b".into(), 1)
            .status()
            .await;
        assert_eq!(s.provider, "llamacpp");
        assert!(s.configured && s.reachable && s.model_loaded && s.model_present);
        assert_eq!(s.memory_bytes, None);

        let other = LlamaCppProvider::new(url, "gemma4:e4b".into(), 1)
            .status()
            .await;
        assert!(other.reachable && other.model_loaded && !other.model_present);

        let down = LlamaCppProvider::new(dead_url(), "m".into(), 1)
            .status()
            .await;
        assert!(down.configured && !down.reachable && !down.model_loaded);
    }

    #[tokio::test]
    async fn the_shared_seam_runs_unchanged_on_llamacpp() {
        // A valid reply is accepted first time.
        let (url, _) = start(vec![Reply::Content(SCORE.into())]).await;
        let p = LlamaCppProvider::new(url, "m".into(), 1);
        let prompt = prompts::select(AiTask::JobScore, "m");
        let run = run_task::<JobScoreOutput>(&p, prompt, "sys", "user", &settings()).await;
        assert_eq!(run.outcome, Outcome::Ok);
        assert!(run.first_try_valid);

        // An invalid reply is retried once, with the error, as on Ollama.
        let (url, fake) = start(vec![
            Reply::Content("{\"reasoning\": \"oops\"}".into()),
            Reply::Content(SCORE.into()),
        ])
        .await;
        let p = LlamaCppProvider::new(url, "m".into(), 1);
        let run = run_task::<JobScoreOutput>(&p, prompt, "sys", "user", &settings()).await;
        assert_eq!(run.outcome, Outcome::RetryOk);
        assert_eq!(run.calls, 2);
        let retry = &fake.requests()[1]["messages"];
        assert_eq!(retry[2]["role"], "assistant");

        // An unreachable server is queued for batch work, not failed.
        let p = LlamaCppProvider::new(dead_url(), "m".into(), 1);
        let run = run_task::<JobScoreOutput>(&p, prompt, "sys", "user", &settings()).await;
        assert_eq!(run.outcome, Outcome::QueuedLocal);
        assert_eq!(run.calls, 1);
    }
}
