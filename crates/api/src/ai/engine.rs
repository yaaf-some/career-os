//! One task call with its harness (EVO-10): prompt file -> forced schema ->
//! model call -> Rust validation, with one retry that feeds the error back and
//! one retry when the reply is cut off at the token limit. `AppState::ai_complete`
//! adds the per-user cache and the audit row.

use std::time::Duration;

use serde::{de::DeserializeOwned, Serialize};
use sha2::{Digest, Sha256};

use super::{
    estimate_tokens, prompts, strip_markdown_json_fence, AiError, AiProvider, AiTask, ChatMessage,
    ChatRequest, AI_DISABLED_MESSAGE,
};
use crate::{db::now_iso, error::AppError, state::AiUsageRecord, state::AppState};

/// Batch work queues when the model is down or busy. Interactive work gets a 503.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wait {
    Batch,
    Interactive,
}

/// How a call ended, as the audit row records it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Ok,
    /// Valid after the one retry with the validation error.
    RetryOk,
    /// Still invalid after the retry.
    Invalid,
    /// Cut off at the token limit, even after the bigger retry.
    Truncated,
    Error,
    CacheHit,
    /// Ollama down or unreachable; batch work waits for the next run.
    QueuedLocal,
    Busy,
}

impl Outcome {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::RetryOk => "retry_ok",
            Self::Invalid => "invalid",
            Self::Truncated => "truncated",
            Self::Error => "error",
            Self::CacheHit => "cache_hit",
            Self::QueuedLocal => "queued_local",
            Self::Busy => "busy",
        }
    }

    pub fn is_success(self) -> bool {
        matches!(self, Self::Ok | Self::RetryOk | Self::CacheHit)
    }
}

/// A task's output type. Its fields match `prompts/<task>/schema.json`.
pub trait TaskOutput: DeserializeOwned + Serialize + Send + Sync + 'static {
    const TASK: AiTask;

    /// Rules serde cannot express. A failure triggers the one retry.
    fn check(&self) -> Result<(), String> {
        Ok(())
    }
}

/// Parses and checks a reply.
pub fn parse_output<T: TaskOutput>(raw: &str) -> Result<T, String> {
    let value: T = serde_json::from_str(strip_markdown_json_fence(raw))
        .map_err(|e| format!("the JSON does not match the schema ({e})"))?;
    value.check()?;
    Ok(value)
}

#[derive(Debug, Clone, Copy)]
pub struct RunSettings {
    pub num_ctx: u32,
    pub timeout: Duration,
    pub slot_wait: Duration,
}

/// Everything one task call produced, for the audit row and the bench.
#[derive(Debug, Clone)]
pub struct TaskRun<T> {
    pub value: Option<T>,
    /// The valid reply text (what the cache stores).
    pub raw: Option<String>,
    pub outcome: Outcome,
    pub error: Option<String>,
    pub provider_error: Option<AiError>,
    /// Valid on the first reply, with no retry.
    pub first_try_valid: bool,
    pub provider: String,
    pub model: String,
    pub prompt_version: String,
    pub think: bool,
    pub latency_ms: u64,
    pub prompt_tokens: Option<u32>,
    pub completion_tokens: Option<u32>,
    /// Model calls made (1 to 3).
    pub calls: u32,
}

fn add(a: Option<u32>, b: Option<u32>) -> Option<u32> {
    match (a, b) {
        (None, None) => None,
        (a, b) => Some(a.unwrap_or(0) + b.unwrap_or(0)),
    }
}

/// Runs one task against a provider. No cache, no audit: see `ai_complete`.
pub async fn run_task<T: TaskOutput>(
    provider: &dyn AiProvider,
    prompt: &prompts::Prompt,
    system: &str,
    user: &str,
    settings: &RunSettings,
) -> TaskRun<T> {
    let mut run = TaskRun {
        value: None,
        raw: None,
        outcome: Outcome::Error,
        error: None,
        provider_error: None,
        first_try_valid: false,
        provider: provider.provider_for(T::TASK).to_string(),
        model: provider.model_for(T::TASK).to_string(),
        prompt_version: prompt.id(),
        think: prompt.think,
        latency_ms: 0,
        prompt_tokens: None,
        completion_tokens: None,
        calls: 0,
    };
    let budget = estimate_tokens(system) + estimate_tokens(user) + prompt.num_predict as usize;
    if budget > settings.num_ctx as usize {
        tracing::warn!(
            task = T::TASK.as_str(),
            estimated = budget,
            num_ctx = settings.num_ctx,
            "prompt plus reply may not fit the context window"
        );
    }

    let mut messages = vec![ChatMessage::system(system), ChatMessage::user(user)];
    let mut num_predict = prompt.num_predict;
    let mut retried_truncation = false;
    let mut retried_invalid = false;
    loop {
        run.calls += 1;
        let req = ChatRequest {
            task: T::TASK,
            messages: messages.clone(),
            schema: Some(prompts::schema(T::TASK)),
            think: prompt.think,
            temperature: prompt.temperature,
            num_predict,
            num_ctx: settings.num_ctx,
            timeout: settings.timeout,
            slot_wait: settings.slot_wait,
        };
        let resp = match provider.complete(req).await {
            Ok(r) => r,
            Err(err) => {
                run.outcome = match &err {
                    AiError::Unavailable(_) => Outcome::QueuedLocal,
                    AiError::Busy => Outcome::Busy,
                    AiError::Failed(_) => Outcome::Error,
                };
                run.error = Some(err.to_string());
                run.provider_error = Some(err);
                return run;
            }
        };
        run.latency_ms += resp.latency_ms;
        run.prompt_tokens = add(run.prompt_tokens, resp.prompt_tokens);
        run.completion_tokens = add(run.completion_tokens, resp.completion_tokens);
        if !resp.model.is_empty() {
            run.model = resp.model.clone();
        }

        if resp.truncated {
            let bigger = (num_predict * 2).min(settings.num_ctx / 2);
            if !retried_truncation && bigger > num_predict {
                retried_truncation = true;
                num_predict = bigger;
                continue;
            }
            run.outcome = Outcome::Truncated;
            run.error = Some(format!(
                "the reply was cut off at the token limit ({num_predict} tokens)"
            ));
            return run;
        }

        match parse_output::<T>(&resp.content) {
            Ok(value) => {
                run.outcome = if retried_invalid {
                    Outcome::RetryOk
                } else {
                    Outcome::Ok
                };
                run.first_try_valid = run.calls == 1;
                run.value = Some(value);
                run.raw = Some(resp.content);
                return run;
            }
            Err(msg) if !retried_invalid => {
                retried_invalid = true;
                messages.push(ChatMessage::assistant(resp.content));
                messages.push(ChatMessage::user(format!(
                    "Your reply was not valid: {msg}. Reply again with only JSON that matches the schema."
                )));
            }
            Err(msg) => {
                run.outcome = Outcome::Invalid;
                run.error = Some(msg);
                return run;
            }
        }
    }
}

/// A finished task.
#[derive(Debug, Clone)]
pub struct Completed<T> {
    pub value: T,
    pub provider: String,
    pub model: String,
    pub prompt_version: String,
    pub latency_ms: u64,
    pub from_cache: bool,
}

/// Batch work either finishes or waits for the next batch. Nothing falls back.
#[derive(Debug, Clone)]
pub enum Routed<T> {
    Done(Completed<T>),
    QueuedLocal { reason: String },
}

/// Same task, prompt, model, system and user text: same answer.
pub fn cache_key(
    task: AiTask,
    prompt_version: &str,
    model: &str,
    system: &str,
    user: &str,
) -> String {
    let mut h = Sha256::new();
    for part in [task.as_str(), prompt_version, model, system, user] {
        h.update(part.as_bytes());
        h.update([0]);
    }
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

impl AppState {
    /// Runs one task for this user: cache -> slot -> call -> validate/retry ->
    /// audit. The cache and the audit row live in this user's own database.
    pub async fn ai_complete<T: TaskOutput>(
        &self,
        vars: &[(&str, String)],
        user: &str,
        job_id: Option<&str>,
        wait: Wait,
    ) -> Result<Routed<T>, AppError> {
        if !self.ai.is_enabled() {
            return Err(AppError::ServiceUnavailableCode(
                "LOCAL_AI_UNAVAILABLE",
                AI_DISABLED_MESSAGE.to_string(),
            ));
        }
        let cfg = &self.config.ai_local;
        let model = self.ai.model_for(T::TASK);
        let prompt = prompts::select(T::TASK, model);
        let system = prompt.render(vars);
        let version = prompt.id();
        let use_cache = T::TASK.cacheable() && cfg.cache_ttl_hours > 0;
        let key = cache_key(T::TASK, &version, model, &system, user);

        if use_cache {
            if let Some(raw) = self.cache_get(&key, cfg.cache_ttl_hours).await {
                if let Ok(value) = parse_output::<T>(&raw) {
                    self.audit(&AiUsageRecord {
                        task: T::TASK,
                        provider: self.ai.provider_for(T::TASK),
                        model,
                        prompt_version: &version,
                        think: prompt.think,
                        prompt_tokens: None,
                        completion_tokens: None,
                        latency_ms: 0,
                        outcome: Outcome::CacheHit,
                        error_message: None,
                        job_id,
                    })
                    .await;
                    return Ok(Routed::Done(Completed {
                        value,
                        provider: self.ai.provider_for(T::TASK).to_string(),
                        model: model.to_string(),
                        prompt_version: version,
                        latency_ms: 0,
                        from_cache: true,
                    }));
                }
            }
        }

        let timeout = Duration::from_secs(cfg.timeout_secs);
        let settings = RunSettings {
            num_ctx: cfg.num_ctx,
            timeout,
            slot_wait: match wait {
                Wait::Batch => timeout,
                Wait::Interactive => Duration::from_secs(cfg.slot_wait_secs),
            },
        };
        let run = run_task::<T>(&*self.ai, prompt, &system, user, &settings).await;

        // An interactive call that cannot reach Ollama is an error, not a queue entry.
        let audited = match (run.outcome, wait) {
            (Outcome::QueuedLocal, Wait::Interactive) => Outcome::Error,
            (o, _) => o,
        };
        self.audit(&AiUsageRecord {
            task: T::TASK,
            provider: &run.provider,
            model: &run.model,
            prompt_version: &run.prompt_version,
            think: run.think,
            prompt_tokens: run.prompt_tokens.map(i64::from),
            completion_tokens: run.completion_tokens.map(i64::from),
            latency_ms: run.latency_ms as i64,
            outcome: audited,
            error_message: run.error.as_deref(),
            job_id,
        })
        .await;

        let reason = run.error.clone().unwrap_or_default();
        match run.outcome {
            Outcome::Ok | Outcome::RetryOk | Outcome::CacheHit => {
                if use_cache {
                    if let Some(raw) = &run.raw {
                        self.cache_put(&key, T::TASK, raw).await;
                    }
                }
                let value = run.value.ok_or_else(|| {
                    AppError::Internal(anyhow::anyhow!("a valid run carried no value"))
                })?;
                Ok(Routed::Done(Completed {
                    value,
                    provider: run.provider,
                    model: run.model,
                    prompt_version: run.prompt_version,
                    latency_ms: run.latency_ms,
                    from_cache: false,
                }))
            }
            Outcome::QueuedLocal | Outcome::Busy if wait == Wait::Batch => {
                Ok(Routed::QueuedLocal { reason })
            }
            Outcome::QueuedLocal => Err(AppError::ServiceUnavailableCode(
                "LOCAL_AI_UNAVAILABLE",
                format!("The local model is offline. Start Ollama and try again. ({reason})"),
            )),
            Outcome::Busy => Err(AppError::ServiceUnavailableCode(
                "LOCAL_AI_BUSY",
                "The local model is busy with another request. Try again in a minute.".into(),
            )),
            Outcome::Invalid => Err(AppError::Upstream(format!(
                "LOCAL_AI_INVALID: the local model's reply did not match the expected format after one retry: {reason}"
            ))),
            Outcome::Truncated => Err(AppError::Upstream(format!(
                "LOCAL_AI_TRUNCATED: {reason}. Raise AI_LOCAL_NUM_CTX or shorten the input."
            ))),
            Outcome::Error => Err(AppError::Upstream(reason)),
        }
    }

    async fn audit(&self, rec: &AiUsageRecord<'_>) {
        if let Err(err) = self.record_ai_usage(rec).await {
            tracing::warn!(error = %err, "could not write the AI audit row");
        }
    }

    async fn cache_get(&self, key: &str, ttl_hours: u64) -> Option<String> {
        let since = (chrono::Utc::now() - chrono::Duration::hours(ttl_hours as i64))
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        sqlx::query_scalar("SELECT response_json FROM ai_cache WHERE key = ?1 AND created_at >= ?2")
            .bind(key)
            .bind(since)
            .fetch_optional(&self.pool)
            .await
            .unwrap_or_else(|err| {
                tracing::warn!(error = %err, "AI cache read failed");
                None
            })
    }

    async fn cache_put(&self, key: &str, task: AiTask, raw: &str) {
        let res = sqlx::query(
            "INSERT INTO ai_cache (key, task, response_json, created_at) VALUES (?1, ?2, ?3, ?4) \
             ON CONFLICT (key) DO UPDATE SET response_json = excluded.response_json, created_at = excluded.created_at",
        )
        .bind(key)
        .bind(task.as_str())
        .bind(raw)
        .bind(now_iso())
        .execute(&self.pool)
        .await;
        if let Err(err) = res {
            tracing::warn!(error = %err, "AI cache write failed");
        }
    }

    /// Drops cache rows older than the TTL (all rows when the cache is off).
    pub async fn purge_ai_cache(&self) -> Result<u64, AppError> {
        let ttl = self.config.ai_local.cache_ttl_hours as i64;
        let before = (chrono::Utc::now() - chrono::Duration::hours(ttl))
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        Ok(sqlx::query("DELETE FROM ai_cache WHERE created_at < ?1")
            .bind(before)
            .execute(&self.pool)
            .await?
            .rows_affected())
    }
}
