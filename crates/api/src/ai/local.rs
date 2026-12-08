//! Ollama's native chat API (local AI). It carries everything the harness needs:
//! `format` (a JSON schema), `think`, per-request `num_ctx` and `num_predict`,
//! and `done_reason`. No `tools` field is ever sent.
//!
//! One semaphore (`LOCAL_LLM_CONCURRENCY`, default 1) is shared by every
//! household user, because the provider is one `Arc` behind every user state.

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
pub struct OllamaProvider {
    client: reqwest::Client,
    base_url: String,
    model: String,
    slots: Arc<Semaphore>,
}

impl OllamaProvider {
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
    /// Passed through verbatim so the schema's property order is kept.
    #[serde(skip_serializing_if = "Option::is_none")]
    format: Option<&'a RawValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    think: Option<bool>,
    options: Options,
}

#[derive(Serialize)]
struct Options {
    temperature: f32,
    num_ctx: u32,
    num_predict: u32,
    /// Fixed for prompts that need repeatable replies (fit engine); never sent otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    seed: Option<u32>,
}

#[derive(Deserialize)]
struct ChatReply {
    #[serde(default)]
    model: String,
    message: ReplyMessage,
    #[serde(default)]
    done_reason: Option<String>,
    #[serde(default)]
    prompt_eval_count: Option<u32>,
    #[serde(default)]
    eval_count: Option<u32>,
}

#[derive(Deserialize)]
struct ReplyMessage {
    #[serde(default)]
    content: String,
    #[serde(default)]
    tool_calls: Option<Vec<serde_json::Value>>,
}

fn short(text: &str) -> String {
    text.chars().take(300).collect()
}

fn map_transport(base: &str, err: reqwest::Error) -> AiError {
    if err.is_timeout() {
        AiError::Unavailable(format!("Ollama at {base} did not answer in time"))
    } else if err.is_connect() {
        AiError::Unavailable(format!("cannot reach Ollama at {base}"))
    } else {
        AiError::Unavailable(format!("request to Ollama failed: {err}"))
    }
}

impl AiProvider for OllamaProvider {
    fn name(&self) -> &'static str {
        "ollama"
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

            // Some models refuse the `think` field outright; ask once more without it.
            let mut think = Some(req.think);
            for _ in 0..2 {
                let body = ChatBody {
                    model: &self.model,
                    messages: &req.messages,
                    stream: false,
                    format: schema.as_deref(),
                    think,
                    options: Options {
                        temperature: req.temperature,
                        num_ctx: req.num_ctx,
                        num_predict: req.num_predict,
                        seed: req.seed,
                    },
                };
                let resp = self
                    .client
                    .post(format!("{}/api/chat", self.base_url))
                    .timeout(req.timeout)
                    .json(&body)
                    .send()
                    .await
                    .map_err(|e| map_transport(&self.base_url, e))?;
                let status = resp.status();
                if !status.is_success() {
                    let text = resp.text().await.unwrap_or_default();
                    if status.as_u16() == 400
                        && think.is_some()
                        && text.to_ascii_lowercase().contains("think")
                    {
                        think = None;
                        continue;
                    }
                    return Err(if status.is_server_error() {
                        AiError::Unavailable(format!("Ollama {status}: {}", short(&text)))
                    } else if status.as_u16() == 404 {
                        AiError::Failed(format!(
                            "model {} is not in Ollama; run `ollama pull {}`",
                            self.model, self.model
                        ))
                    } else {
                        AiError::Failed(format!("Ollama {status}: {}", short(&text)))
                    });
                }
                let reply: ChatReply = resp
                    .json()
                    .await
                    .map_err(|e| AiError::Failed(format!("unreadable Ollama reply: {e}")))?;
                if reply
                    .message
                    .tool_calls
                    .as_ref()
                    .is_some_and(|calls| !calls.is_empty())
                {
                    return Err(AiError::Failed(
                        "the model tried to call a tool; tools are never offered".into(),
                    ));
                }
                return Ok(ChatResponse {
                    content: reply.message.content,
                    model: if reply.model.is_empty() {
                        self.model.clone()
                    } else {
                        reply.model
                    },
                    prompt_tokens: reply.prompt_eval_count,
                    completion_tokens: reply.eval_count,
                    latency_ms: started.elapsed().as_millis() as u64,
                    truncated: reply.done_reason.as_deref() == Some("length"),
                });
            }
            Err(AiError::Failed(
                "Ollama refused the request with and without `think`".into(),
            ))
        })
    }

    fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus> {
        Box::pin(async move {
            let mut status = ProviderStatus {
                configured: true,
                provider: "ollama".into(),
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
            let names = |body: &serde_json::Value| -> Vec<(String, Option<u64>)> {
                body["models"]
                    .as_array()
                    .map(|models| {
                        models
                            .iter()
                            .flat_map(|m| {
                                let size = m["size"].as_u64();
                                ["name", "model"].into_iter().filter_map(move |k| {
                                    m[k].as_str().map(|n| (n.to_string(), size))
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default()
            };
            let wanted =
                |name: &str| name == self.model || name == format!("{}:latest", self.model);

            let Ok(resp) = get("/api/tags").await else {
                return status;
            };
            let Ok(tags) = resp.json::<serde_json::Value>().await else {
                return status;
            };
            status.reachable = true;
            status.model_present = names(&tags).iter().any(|(n, _)| wanted(n));
            if let Ok(resp) = get("/api/ps").await {
                if let Ok(ps) = resp.json::<serde_json::Value>().await {
                    if let Some((_, size)) = names(&ps).into_iter().find(|(n, _)| wanted(n)) {
                        status.model_loaded = true;
                        status.memory_bytes = size;
                    }
                }
            }
            status
        })
    }
}

/// In-process stand-in for Ollama (tests and the offline bench check).
#[cfg(test)]
pub(crate) mod fake_ollama {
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

    /// One canned answer; the last one repeats.
    #[derive(Clone, Debug)]
    pub enum Reply {
        /// 200 with this content.
        Content(String),
        /// 200, cut off at the token limit.
        Truncated(String),
        /// 200 with a tool call.
        ToolCall,
        /// An error status with a body.
        Status(u16, String),
        /// Wait this long before a 200 with the content.
        Slow(u64, String),
        /// 200 with the mock provider's answer for the task the schema names.
        Mock,
    }

    /// The task a request is for, read from its schema's properties.
    fn task_of(body: &serde_json::Value) -> crate::ai::AiTask {
        use crate::ai::AiTask;
        let props = &body["format"]["properties"];
        [
            ("role_stack", AiTask::JobScore),
            ("overall_score", AiTask::JobEval),
            ("verified_claims", AiTask::DocDigest),
            ("must_have_skills", AiTask::JdExtract),
            ("resume", AiTask::Tailor),
        ]
        .into_iter()
        .find(|(key, _)| props.get(key).is_some())
        .map(|(_, task)| task)
        .expect("a request with a known schema")
    }

    /// Every message's text, joined: what a test greps a prompt for.
    pub fn prompt_text(body: &serde_json::Value) -> String {
        body["messages"]
            .as_array()
            .map(|m| {
                m.iter()
                    .filter_map(|m| m["content"].as_str())
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default()
    }

    #[derive(Clone)]
    pub struct Fake {
        pub replies: Arc<Mutex<Vec<Reply>>>,
        pub requests: Arc<Mutex<Vec<serde_json::Value>>>,
        pub in_flight: Arc<AtomicUsize>,
        pub max_in_flight: Arc<AtomicUsize>,
    }

    impl Fake {
        pub fn requests(&self) -> Vec<serde_json::Value> {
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
        let ok = |content: String, done_reason: &str| {
            Json(serde_json::json!({
                "model": body["model"],
                "message": {"role": "assistant", "content": content},
                "done": true,
                "done_reason": done_reason,
                "prompt_eval_count": 100,
                "eval_count": 20
            }))
            .into_response()
        };
        let out = match reply {
            Reply::Content(c) => ok(c, "stop"),
            Reply::Truncated(c) => ok(c, "length"),
            Reply::ToolCall => Json(serde_json::json!({
                "model": body["model"],
                "message": {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": "x"}}]},
                "done": true,
                "done_reason": "stop"
            }))
            .into_response(),
            Reply::Status(code, text) => {
                (StatusCode::from_u16(code).unwrap(), Json(serde_json::json!({"error": text})))
                    .into_response()
            }
            Reply::Slow(ms, c) => {
                tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
                ok(c, "stop")
            }
            Reply::Mock => {
                let user = body["messages"]
                    .as_array()
                    .and_then(|m| m.iter().find(|m| m["role"] == "user"))
                    .and_then(|m| m["content"].as_str())
                    .unwrap_or_default();
                ok(crate::ai::mock::mock_reply(task_of(&body), user).to_string(), "stop")
            }
        };
        f.in_flight.fetch_sub(1, Ordering::SeqCst);
        out
    }

    async fn tags() -> Json<serde_json::Value> {
        Json(
            serde_json::json!({"models": [{"name": "qwen3.5:9b", "model": "qwen3.5:9b", "size": 6_000_000_000u64}]}),
        )
    }

    async fn ps() -> Json<serde_json::Value> {
        Json(
            serde_json::json!({"models": [{"name": "qwen3.5:9b", "model": "qwen3.5:9b", "size": 6_500_000_000u64, "size_vram": 6_500_000_000u64}]}),
        )
    }

    pub async fn start(replies: Vec<Reply>) -> (String, Fake) {
        let fake = Fake {
            replies: Arc::new(Mutex::new(replies)),
            requests: Arc::new(Mutex::new(Vec::new())),
            in_flight: Arc::new(AtomicUsize::new(0)),
            max_in_flight: Arc::new(AtomicUsize::new(0)),
        };
        let app = Router::new()
            .route("/api/chat", post(chat))
            .route("/api/tags", get(tags))
            .route("/api/ps", get(ps))
            .with_state(fake.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}"), fake)
    }

    /// A URL where nothing listens.
    pub fn dead_url() -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        drop(listener);
        url
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::Ordering;

    use super::fake_ollama::{dead_url, start, Reply};
    use super::*;
    use crate::ai::{
        engine::{run_task, Outcome, RunSettings},
        prompts, AiTask, JobScoreOutput,
    };

    fn req(task: AiTask, slot_wait_ms: u64) -> ChatRequest {
        ChatRequest {
            task,
            messages: vec![ChatMessage::system("sys"), ChatMessage::user("hello")],
            schema: Some(prompts::schema(task)),
            think: false,
            temperature: 0.1,
            seed: None,
            num_predict: 256,
            num_ctx: 8192,
            timeout: Duration::from_secs(5),
            slot_wait: Duration::from_millis(slot_wait_ms),
        }
    }

    const SCORE: &str = r#"{"reasoning":"ok","role_stack":30,"level_reachability":20,"vibe_culture":15,"logistics_comp":10,"dealbreaker_triggered":false,"dealbreaker_reason":"","recommended_status":"pending_triage","rationale":"fits","archetype":"Platform"}"#;

    #[tokio::test]
    async fn sends_schema_think_and_options_but_never_tools() {
        let (url, fake) = start(vec![Reply::Content(SCORE.into())]).await;
        let p = OllamaProvider::new(url, "qwen3.5:9b".into(), 1);
        let resp = p.complete(req(AiTask::JobScore, 100)).await.unwrap();
        assert_eq!(resp.content, SCORE);
        assert_eq!(
            (resp.prompt_tokens, resp.completion_tokens),
            (Some(100), Some(20))
        );
        assert!(!resp.truncated);

        let body = &fake.requests()[0];
        assert_eq!(body["model"], "qwen3.5:9b");
        assert_eq!(body["stream"], false);
        assert_eq!(body["think"], false);
        assert_eq!(body["options"]["num_ctx"], 8192);
        assert_eq!(body["options"]["num_predict"], 256);
        assert!(body["options"].get("seed").is_none());
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["format"]["properties"]["reasoning"]["type"], "string");
        assert!(body.get("tools").is_none() && body.get("tool_choice").is_none());
    }

    #[tokio::test]
    async fn schema_reaches_ollama_with_reasoning_first() {
        let (url, _fake) = start(vec![Reply::Content(SCORE.into())]).await;
        // Read the raw body text: a serde_json::Value would sort the keys.
        let p = OllamaProvider::new(url, "m".into(), 1);
        let schema = RawValue::from_string(prompts::schema(AiTask::JobScore).into()).unwrap();
        let req = req(AiTask::JobScore, 100);
        let body = serde_json::to_string(&ChatBody {
            model: "m",
            messages: &req.messages,
            stream: false,
            format: Some(&schema),
            think: Some(false),
            options: Options {
                temperature: 0.1,
                num_ctx: 8192,
                num_predict: 256,
                seed: Some(42),
            },
        })
        .unwrap();
        assert!(body.contains("\"seed\":42"));
        let props = body.find("\"properties\"").unwrap();
        assert!(body[props..].starts_with("\"properties\": {\n    \"reasoning\""));
        p.complete(req).await.unwrap();
    }

    #[tokio::test]
    async fn errors_map_to_unavailable_failed_and_tool_refusal() {
        let p = OllamaProvider::new(dead_url(), "m".into(), 1);
        assert!(matches!(
            p.complete(req(AiTask::JobScore, 100)).await,
            Err(AiError::Unavailable(_))
        ));

        for (reply, check) in [
            (
                Reply::Status(503, "loading".into()),
                (|e: &AiError| matches!(e, AiError::Unavailable(_))) as fn(&AiError) -> bool,
            ),
            (
                Reply::Status(404, "model not found".into()),
                |e| matches!(e, AiError::Failed(m) if m.contains("ollama pull")),
            ),
            (
                Reply::ToolCall,
                |e| matches!(e, AiError::Failed(m) if m.contains("tool")),
            ),
        ] {
            let (url, _) = start(vec![reply]).await;
            let p = OllamaProvider::new(url, "m".into(), 1);
            let err = p.complete(req(AiTask::JobScore, 100)).await.unwrap_err();
            assert!(check(&err), "{err:?}");
        }
    }

    #[tokio::test]
    async fn a_model_without_thinking_is_asked_again_without_the_field() {
        let (url, fake) = start(vec![
            Reply::Status(400, "\"m\" does not support thinking".into()),
            Reply::Content(SCORE.into()),
        ])
        .await;
        let p = OllamaProvider::new(url, "m".into(), 1);
        p.complete(req(AiTask::JobScore, 100)).await.unwrap();
        let reqs = fake.requests();
        assert_eq!(reqs[0]["think"], false);
        assert!(reqs[1].get("think").is_none());
    }

    #[tokio::test]
    async fn one_slot_serialises_calls_and_a_full_slot_is_busy() {
        let (url, fake) = start(vec![Reply::Slow(150, SCORE.into())]).await;
        let p = Arc::new(OllamaProvider::new(url, "m".into(), 1));
        let (a, b) = tokio::join!(
            p.complete(req(AiTask::JobScore, 2_000)),
            p.complete(req(AiTask::JobScore, 2_000))
        );
        assert!(a.is_ok() && b.is_ok());
        assert_eq!(fake.max_in_flight.load(Ordering::SeqCst), 1);

        // A short wait loses to a running call.
        let slow = p.clone();
        let running =
            tokio::spawn(async move { slow.complete(req(AiTask::JobScore, 2_000)).await });
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(
            p.complete(req(AiTask::JobScore, 10)).await,
            Err(AiError::Busy)
        );
        assert!(p.status().await.busy);
        running.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn status_reports_presence_and_memory() {
        let (url, _) = start(vec![Reply::Content(SCORE.into())]).await;
        let s = OllamaProvider::new(url, "qwen3.5:9b".into(), 1)
            .status()
            .await;
        assert!(s.configured && s.reachable && s.model_present && s.model_loaded);
        assert_eq!(s.memory_bytes, Some(6_500_000_000));

        let (url, _) = start(vec![Reply::Content(SCORE.into())]).await;
        let other = OllamaProvider::new(url, "gemma4:e4b".into(), 1)
            .status()
            .await;
        assert!(other.reachable && !other.model_present && !other.model_loaded);

        let down = OllamaProvider::new(dead_url(), "m".into(), 1)
            .status()
            .await;
        assert!(down.configured && !down.reachable);
    }

    fn settings() -> RunSettings {
        RunSettings {
            num_ctx: 8192,
            timeout: Duration::from_secs(5),
            slot_wait: Duration::from_secs(1),
        }
    }

    #[tokio::test]
    async fn an_invalid_reply_is_retried_once_with_the_error() {
        let (url, fake) = start(vec![
            Reply::Content("{\"reasoning\": \"oops\"}".into()),
            Reply::Content(SCORE.into()),
        ])
        .await;
        let p = OllamaProvider::new(url, "m".into(), 1);
        let prompt = prompts::select(AiTask::JobScore, "m");
        let run = run_task::<JobScoreOutput>(&p, prompt, "sys", "user", &settings()).await;
        assert_eq!(run.outcome, Outcome::RetryOk);
        assert!(!run.first_try_valid);
        assert_eq!(run.calls, 2);
        assert_eq!(run.prompt_tokens, Some(200));
        let retry = &fake.requests()[1]["messages"];
        assert_eq!(retry[2]["role"], "assistant");
        assert!(retry[3]["content"].as_str().unwrap().contains("not valid"));

        let (url, _) = start(vec![Reply::Content("not json".into())]).await;
        let p = OllamaProvider::new(url, "m".into(), 1);
        let run = run_task::<JobScoreOutput>(&p, prompt, "sys", "user", &settings()).await;
        assert_eq!(run.outcome, Outcome::Invalid);
        assert_eq!(run.calls, 2);
        assert!(run.value.is_none());
    }

    #[tokio::test]
    async fn a_cut_off_reply_gets_one_bigger_retry_then_is_truncated() {
        let (url, fake) = start(vec![
            Reply::Truncated("{\"reasoning\": \"a long".into()),
            Reply::Content(SCORE.into()),
        ])
        .await;
        let p = OllamaProvider::new(url, "m".into(), 1);
        let prompt = prompts::select(AiTask::JobScore, "m");
        let run = run_task::<JobScoreOutput>(&p, prompt, "sys", "user", &settings()).await;
        assert_eq!(run.outcome, Outcome::Ok);
        // A retry for a cut-off reply is still a retry.
        assert!(!run.first_try_valid);
        let reqs = fake.requests();
        assert_eq!(
            reqs[1]["options"]["num_predict"],
            u64::from(prompt.num_predict * 2)
        );

        let (url, _) = start(vec![Reply::Truncated("{\"reasoning\"".into())]).await;
        let p = OllamaProvider::new(url, "m".into(), 1);
        let run = run_task::<JobScoreOutput>(&p, prompt, "sys", "user", &settings()).await;
        assert_eq!(run.outcome, Outcome::Truncated);
        assert_eq!(run.calls, 2);
    }

    #[tokio::test]
    async fn an_unreachable_model_is_queued_not_failed() {
        let p = OllamaProvider::new(dead_url(), "m".into(), 1);
        let prompt = prompts::select(AiTask::JobScore, "m");
        let run = run_task::<JobScoreOutput>(&p, prompt, "sys", "user", &settings()).await;
        assert_eq!(run.outcome, Outcome::QueuedLocal);
        assert_eq!(run.calls, 1);
    }
}
