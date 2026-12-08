use crate::state::UserState;

use axum::{extract::Path, Json};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::{
    ai::{
        job_eval_user, job_score_user, job_score_vars, prompts, AiTask, DeepEvalJobInput,
        DeepEvaluationResult, JobEvalOutput, JobScoreOutput, ProviderStatus, Routed,
        TriageJobInput, TriageScoreItem, Wait, AI_DISABLED_MESSAGE,
    },
    db::{new_id, now_iso},
    error::AppError,
    routes::jobs::{JobRecord, JOB_COLUMNS},
    state::AppState,
};

pub(crate) fn ai_disabled() -> AppError {
    AppError::ServiceUnavailableCode("LOCAL_AI_UNAVAILABLE", AI_DISABLED_MESSAGE.to_string())
}

/// A batch call that waits for the next run still answers the request.
pub(crate) fn interactive<T>(routed: Routed<T>) -> Result<crate::ai::Completed<T>, AppError> {
    match routed {
        Routed::Done(done) => Ok(done),
        Routed::QueuedLocal { reason } => Err(AppError::ServiceUnavailableCode(
            "LOCAL_AI_UNAVAILABLE",
            reason,
        )),
    }
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ScorePendingRequest {
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ScorePendingResponse {
    pub scored: usize,
    pub provider: String,
    pub model: String,
    pub items: Vec<TriageScoreItem>,
    /// The local model was busy or down: the rest wait for the next batch.
    pub queued: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RescoreRequest {
    #[serde(default)]
    pub include_skipped: bool,
    pub score_limit: Option<i64>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RescoreResponse {
    pub reset_count: u64,
    pub scored: usize,
    pub provider: Option<String>,
    pub model: Option<String>,
}

/// True for a job the AI moved to skipped, as opposed to one the user skipped.
/// A user skip leaves a `triage` event; when the latest one says skipped, the
/// verdict is theirs. User skips made before events existed are the ones whose
/// AI verdict did not say skipped.
pub(crate) const AI_SKIPPED_SQL: &str = r#"(
    jobs.triage_status = 'skipped'
    AND CASE WHEN json_valid(jobs.tier1_json)
        THEN COALESCE(json_extract(jobs.tier1_json, '$.recommended_status'), '') = 'skipped'
        ELSE 0 END
    AND (SELECT to_value FROM job_events
         WHERE job_events.job_id = jobs.id AND job_events.kind = 'triage'
         ORDER BY job_events.created_at DESC, job_events.rowid DESC
         LIMIT 1) IS NOT 'skipped'
)"#;

/// Jobs a rescore may touch: not in the pipeline and not archived.
const RESCORABLE_SQL: &str =
    "jobs.id NOT IN (SELECT job_id FROM applications) AND jobs.archived_at IS NULL";

#[derive(Debug, Serialize, FromRow, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RescoreImpact {
    /// Scored jobs waiting for your Save or Skip.
    pub awaiting_review: i64,
    /// Jobs the AI skipped. Rescored only when skipped jobs are included.
    pub ai_skipped: i64,
    /// Jobs you skipped. A rescore never brings these back.
    pub user_skipped: i64,
    /// Jobs already in the scoring queue.
    pub waiting: i64,
}

pub(crate) async fn rescore_impact(pool: &sqlx::SqlitePool) -> Result<RescoreImpact, sqlx::Error> {
    sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT \
           COUNT(*) FILTER (WHERE jobs.triage_status = 'pending_triage') AS awaiting_review, \
           COUNT(*) FILTER (WHERE {AI_SKIPPED_SQL}) AS ai_skipped, \
           COUNT(*) FILTER (WHERE jobs.triage_status = 'skipped' \
                            AND NOT {AI_SKIPPED_SQL}) AS user_skipped, \
           COUNT(*) FILTER (WHERE jobs.triage_status = 'pending_scoring') AS waiting \
         FROM jobs WHERE {RESCORABLE_SQL}"
    )))
    .fetch_one(pool)
    .await
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ScoreJobResponse {
    pub job_id: String,
    pub score: f64,
    /// The job's status after scoring.
    pub triage_status: String,
    pub provider: String,
    pub model: String,
}

/// Kept for older clients; any fields they send (like the removed `tier`) are ignored.
#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct EvaluateJobRequest {}

#[derive(Debug, Serialize, ToSchema)]
pub struct EvaluateJobResponse {
    pub evaluation_id: String,
    pub job_id: String,
    pub provider: String,
    pub model: String,
    pub prompt_version: String,
    pub result: DeepEvaluationResult,
}

/// This user's AI calls over the last 24 hours.
#[derive(Debug, Clone, Default, PartialEq, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AiActivity {
    /// Model calls (cache hits and queued calls are not calls).
    pub calls: i64,
    /// Calls that ended invalid, truncated or in an error.
    pub failures: i64,
    pub cache_hits: i64,
    /// Calls that waited because the model was down or busy.
    pub queued: i64,
    pub median_latency_ms: Option<i64>,
}

/// `GET /api/ai/status` (shape shared with `web/src/api/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AiStatusResponse {
    /// False when `AI_LOCAL_URL` is not set (and not in demo mode).
    pub configured: bool,
    pub reachable: bool,
    /// `ollama`, `llamacpp`, `mock` or `disabled`.
    pub provider: String,
    /// The address of the local server, as the owner saved it or `.env` set it.
    /// `null` when AI is off or the mock answers.
    pub server: Option<String>,
    pub model: String,
    pub model_present: bool,
    pub model_loaded: bool,
    pub memory_bytes: Option<u64>,
    pub busy: bool,
    pub num_ctx: u32,
    /// The prompt file each task uses with this model, e.g. `tailor/v1`.
    pub prompt_versions: Vec<String>,
    pub last24h: AiActivity,
}

pub fn build_status_response(
    status: ProviderStatus,
    num_ctx: u32,
    last24h: AiActivity,
) -> AiStatusResponse {
    let prompt_versions = if status.configured {
        AiTask::ALL
            .iter()
            .map(|t| prompts::select(*t, &status.model).id())
            .collect()
    } else {
        Vec::new()
    };
    AiStatusResponse {
        configured: status.configured,
        reachable: status.reachable,
        provider: status.provider,
        server: None,
        model: status.model,
        model_present: status.model_present,
        model_loaded: status.model_loaded,
        memory_bytes: status.memory_bytes,
        busy: status.busy,
        num_ctx,
        prompt_versions,
        last24h,
    }
}

async fn ai_activity(pool: &sqlx::SqlitePool) -> Result<AiActivity, AppError> {
    let since = (chrono::Utc::now() - chrono::Duration::hours(24))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let (calls, failures, cache_hits, queued): (i64, i64, i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*) FILTER (WHERE outcome IN ('ok', 'retry_ok', 'invalid', 'truncated', 'error')),
            COUNT(*) FILTER (WHERE outcome IN ('invalid', 'truncated', 'error')),
            COUNT(*) FILTER (WHERE outcome = 'cache_hit'),
            COUNT(*) FILTER (WHERE outcome IN ('queued_local', 'busy'))
        FROM ai_usage_events
        WHERE tier = 'local' AND created_at >= ?1
        "#,
    )
    .bind(&since)
    .fetch_one(pool)
    .await?;
    let latencies: Vec<i64> = sqlx::query_scalar(
        "SELECT latency_ms FROM ai_usage_events \
         WHERE tier = 'local' AND created_at >= ?1 AND outcome IN ('ok', 'retry_ok') \
         ORDER BY latency_ms",
    )
    .bind(&since)
    .fetch_all(pool)
    .await?;
    Ok(AiActivity {
        calls,
        failures,
        cache_hits,
        queued,
        median_latency_ms: (!latencies.is_empty()).then(|| latencies[latencies.len() / 2]),
    })
}

#[utoipa::path(
    post,
    path = "/api/ai/score-pending",
    request_body = ScorePendingRequest,
    responses(
        (status = 200, description = "Run batched fast tier-1 triage scoring", body = ScorePendingResponse)
    ),
    tag = "ai"
)]
pub async fn score_pending_jobs(
    UserState(state): UserState,
    Json(req): Json<ScorePendingRequest>,
) -> Result<Json<ScorePendingResponse>, AppError> {
    let outcome = state
        .score_pending_batch(req.limit.unwrap_or(10), Wait::Interactive)
        .await?;
    Ok(Json(ScorePendingResponse {
        scored: outcome.scored,
        provider: outcome.provider,
        model: outcome.model,
        items: outcome.items,
        queued: outcome.queued,
    }))
}

#[utoipa::path(
    post,
    path = "/api/ai/rescore",
    request_body = RescoreRequest,
    responses(
        (status = 200, description = "Put jobs waiting for review (and, optionally, jobs the AI skipped) back in the scoring queue, and optionally score a batch. Jobs the user skipped are never requeued.", body = RescoreResponse)
    ),
    tag = "ai"
)]
pub async fn rescore_jobs(
    UserState(state): UserState,
    Json(req): Json<RescoreRequest>,
) -> Result<Json<RescoreResponse>, AppError> {
    let score_limit = req.score_limit.unwrap_or(0);
    if score_limit > 0 && !state.ai.provider().is_enabled() {
        return Err(ai_disabled());
    }

    let res = sqlx::query(sqlx::AssertSqlSafe(format!(
        r#"
        UPDATE jobs
        SET triage_status = 'pending_scoring',
            tier1_score = NULL,
            tier1_json = NULL,
            updated_at = ?1
        WHERE (jobs.triage_status = 'pending_triage' OR (?2 AND {AI_SKIPPED_SQL}))
          AND {RESCORABLE_SQL}
        "#
    )))
    .bind(now_iso())
    .bind(req.include_skipped)
    .execute(&state.pool)
    .await?;
    let reset_count = res.rows_affected();

    if score_limit > 0 {
        let outcome = state
            .score_pending_batch(score_limit, Wait::Interactive)
            .await?;
        Ok(Json(RescoreResponse {
            reset_count,
            scored: outcome.scored,
            provider: Some(outcome.provider),
            model: Some(outcome.model),
        }))
    } else {
        Ok(Json(RescoreResponse {
            reset_count,
            scored: 0,
            provider: None,
            model: None,
        }))
    }
}

#[utoipa::path(
    post,
    path = "/api/ai/score/{job_id}",
    params(
        ("job_id" = String, Path, description = "Job UUID")
    ),
    responses(
        (status = 200, description = "Redo fast triage scoring for this one job. A job still waiting for review may move to skipped; a saved or skipped job keeps its status.", body = ScoreJobResponse),
        (status = 404, description = "Job not found", body = crate::error::ErrorResponse)
    ),
    tag = "ai"
)]
pub async fn score_job(
    UserState(state): UserState,
    Path(job_id): Path<String>,
) -> Result<Json<ScoreJobResponse>, AppError> {
    if !state.ai.provider().is_enabled() {
        return Err(ai_disabled());
    }
    let job = sqlx::query_as::<_, JobRecord>(sqlx::AssertSqlSafe(format!(
        r#"SELECT {JOB_COLUMNS} FROM jobs WHERE id = ?1"#
    )))
    .bind(&job_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("job {job_id} not found")))?;

    // What the model reads, to notice an edit made while it is thinking.
    let scored_text = job.jd_text.clone();
    let profile = crate::profile::load_effective_profile(&state.pool, &state.config.data_dir).await;
    let weights = profile.scoring_weights();
    let compiled_digest = profile.build_triage_digest(&[]);
    let profile_summary = compiled_digest
        .as_deref()
        .or(state.config.profile_summary.as_deref())
        .unwrap_or("Senior systems/backend engineer evaluating role fit.");
    let user = job_score_user(
        profile_summary,
        &TriageJobInput {
            id: job.id,
            company: job.company,
            title: job.title,
            location: job.location,
            workplace_type: job.workplace_type,
            jd_snippet: job.jd_text.unwrap_or_default(),
        },
    );
    let done = interactive(
        state
            .ai_complete::<JobScoreOutput>(
                &job_score_vars(&weights),
                &user,
                Some(&job_id),
                Wait::Interactive,
            )
            .await?,
    )?;
    let (provider, model) = (done.provider.clone(), done.model.clone());
    let item = done.value.into_item(&job_id, &weights);
    let next_status = if item.recommended_status == "skipped" {
        "skipped"
    } else {
        "pending_triage"
    };
    let tier1_json =
        serde_json::to_string(&item).map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;

    // A skip made before events existed only shows in the old AI verdict, which
    // is about to be replaced: write the event it never got.
    sqlx::query(sqlx::AssertSqlSafe(format!(
        r#"
        INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at)
        SELECT ?1, jobs.id, 'triage', NULL, 'skipped', jobs.updated_at
        FROM jobs
        WHERE jobs.id = ?2
          AND jobs.triage_status = 'skipped'
          AND NOT {AI_SKIPPED_SQL}
          AND (SELECT to_value FROM job_events
               WHERE job_events.job_id = jobs.id AND job_events.kind = 'triage'
               ORDER BY job_events.created_at DESC, job_events.rowid DESC
               LIMIT 1) IS NOT 'skipped'
        "#
    )))
    .bind(new_id())
    .bind(&job_id)
    .execute(&state.pool)
    .await?;

    // The status is decided in SQL so a verdict given while the model was
    // thinking is never overwritten.
    let updated: Option<String> = sqlx::query_scalar(
        r#"
        UPDATE jobs
        SET tier1_score = ?1,
            tier1_json = ?2,
            triage_status = CASE
                WHEN triage_status IN ('pending_scoring', 'pending_triage')
                     AND id NOT IN (SELECT job_id FROM applications)
                THEN ?3
                ELSE triage_status
            END,
            updated_at = ?4
        WHERE id = ?5 AND jd_text IS ?6
        RETURNING triage_status
        "#,
    )
    .bind(item.score)
    .bind(tier1_json)
    .bind(next_status)
    .bind(now_iso())
    .bind(&job_id)
    .bind(scored_text)
    .fetch_optional(&state.pool)
    .await?;
    let Some(triage_status) = updated else {
        return Err(AppError::Conflict(
            "the job was deleted or its description changed while it was being scored; \
             rescore it again"
                .to_string(),
        ));
    };

    Ok(Json(ScoreJobResponse {
        job_id,
        score: item.score,
        triage_status,
        provider,
        model,
    }))
}

#[utoipa::path(
    post,
    path = "/api/ai/evaluate/{job_id}",
    params(
        ("job_id" = String, Path, description = "Job UUID")
    ),
    request_body = EvaluateJobRequest,
    responses(
        (status = 200, description = "Run deep job evaluation and persist report", body = EvaluateJobResponse),
        (status = 404, description = "Job not found", body = crate::error::ErrorResponse)
    ),
    tag = "ai"
)]
pub async fn evaluate_job(
    UserState(state): UserState,
    Path(job_id): Path<String>,
    _body: Option<Json<EvaluateJobRequest>>,
) -> Result<Json<EvaluateJobResponse>, AppError> {
    if !state.ai.provider().is_enabled() {
        return Err(ai_disabled());
    }
    let job = sqlx::query_as::<_, JobRecord>(sqlx::AssertSqlSafe(format!(
        r#"SELECT {JOB_COLUMNS} FROM jobs WHERE id = ?1"#
    )))
    .bind(&job_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("job {job_id} not found")))?;

    let profile = crate::profile::load_effective_profile(&state.pool, &state.config.data_dir).await;
    let compiled_dossier = profile.build_deep_eval_dossier(&[], crate::ai::EVAL_DOSSIER_CAP_CHARS);
    let profile_summary = compiled_dossier
        .as_deref()
        .or(state.config.profile_summary.as_deref())
        .unwrap_or("Senior systems/backend engineer evaluating role fit.");
    let user = job_eval_user(
        profile_summary,
        &DeepEvalJobInput {
            id: job.id.clone(),
            company: job.company.clone(),
            title: job.title.clone(),
            location: job.location.clone(),
            url: job.url.clone(),
            jd_text: job.jd_text.unwrap_or_default(),
        },
    );
    let done = interactive(
        state
            .ai_complete::<JobEvalOutput>(&[], &user, Some(&job_id), Wait::Interactive)
            .await?,
    )?;
    let result = done.value.into_result();
    let evaluation_id = new_id();
    let blocks_json = serde_json::to_string(&result.blocks)
        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;

    sqlx::query(
        r#"
        INSERT INTO evaluations (
            id, job_id, tier, model, provider, overall_score, archetype, blocks_json,
            report_md, created_at
        )
        VALUES (?1, ?2, 'local', ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        "#,
    )
    .bind(&evaluation_id)
    .bind(&job_id)
    .bind(&done.model)
    .bind(&done.provider)
    .bind(result.overall_score)
    .bind(&result.archetype)
    .bind(blocks_json)
    .bind(&result.report_md)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;

    Ok(Json(EvaluateJobResponse {
        evaluation_id,
        job_id,
        provider: done.provider,
        model: done.model,
        prompt_version: done.prompt_version,
        result,
    }))
}

#[utoipa::path(
    get,
    path = "/api/ai/status",
    responses(
        (status = 200, description = "The local model's state and this user's AI calls over the last 24 hours", body = AiStatusResponse)
    ),
    tag = "ai"
)]
pub async fn get_ai_status(
    UserState(state): UserState,
) -> Result<Json<AiStatusResponse>, AppError> {
    let active = state.ai.current();
    let status = active.provider.status().await;
    let activity = ai_activity(&state.pool).await?;
    let mut body = build_status_response(status, state.config.ai_local.num_ctx, activity);
    body.server = active.server;
    Ok(Json(body))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route(
            "/api/ai/score-pending",
            axum::routing::post(score_pending_jobs),
        )
        .route("/api/ai/rescore", axum::routing::post(rescore_jobs))
        .route("/api/ai/score/{job_id}", axum::routing::post(score_job))
        .route(
            "/api/ai/evaluate/{job_id}",
            axum::routing::post(evaluate_job),
        )
        .route("/api/ai/status", axum::routing::get(get_ai_status))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    score_pending_jobs,
    rescore_jobs,
    score_job,
    evaluate_job,
    get_ai_status
))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn status_reports_the_model_and_the_last_day() {
        let state = state_with_jobs(&[("job-a", "pending_scoring")]).await;
        let _ = score_job(UserState(state.clone()), Path("job-a".into()))
            .await
            .unwrap();
        let res = get_ai_status(UserState(state.clone())).await.unwrap().0;
        assert!(res.configured && res.reachable && res.model_present);
        assert_eq!(res.provider, "mock");
        assert_eq!(res.num_ctx, state.config.ai_local.num_ctx);
        assert_eq!(res.last24h.calls, 1);
        assert_eq!(res.last24h.failures, 0);
        assert!(res.prompt_versions.iter().any(|v| v == "job-score/v2"));
        let json = serde_json::to_value(&res).unwrap();
        assert!(json.get("modelPresent").is_some() && json.get("last24h").is_some());
    }

    /// A holder around a test provider. The tests swap providers, so each is a fresh holder.
    fn live_of<P: crate::ai::AiProvider + 'static>(provider: P) -> crate::ai::live::LiveAi {
        crate::ai::live::LiveAi::of(std::sync::Arc::new(provider))
    }

    async fn state_with_jobs(jobs: &[(&str, &str)]) -> AppState {
        let state = AppState::for_test(
            crate::db::init_pool("sqlite::memory:").await.unwrap(),
            crate::config::AppConfig::default(),
            std::sync::Arc::new(crate::ai::MockAiProvider),
        );
        for (id, status) in jobs {
            sqlx::query(
                "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status) \
                 VALUES (?1, ?1, 'https://jobs.example.com/1', 'Example Co', 'Engineer', 'manual', ?2)",
            )
            .bind(id)
            .bind(status)
            .execute(&state.pool)
            .await
            .unwrap();
        }
        state
    }

    #[tokio::test]
    async fn rescoring_never_brings_back_a_job_the_user_skipped() {
        let state = state_with_jobs(&[
            ("ai-skip", "skipped"),
            ("ai-skip-restored-then-ai", "skipped"),
            ("user-skip-of-ai-skip", "skipped"),
            ("user-skip", "skipped"),
            ("old-user-skip", "skipped"),
            ("old-unscored-user-skip", "skipped"),
            ("waiting-review", "pending_triage"),
            ("queued", "pending_scoring"),
        ])
        .await;
        for (id, verdict) in [
            ("ai-skip", "skipped"),
            ("ai-skip-restored-then-ai", "skipped"),
            ("user-skip-of-ai-skip", "skipped"),
            ("user-skip", "pending_triage"),
            ("old-user-skip", "pending_triage"),
        ] {
            sqlx::query("UPDATE jobs SET tier1_json = ?1 WHERE id = ?2")
                .bind(format!(r#"{{"recommended_status":"{verdict}"}}"#))
                .bind(id)
                .execute(&state.pool)
                .await
                .unwrap();
        }
        for (id, to) in [
            ("ai-skip-restored-then-ai", "skipped"),
            ("ai-skip-restored-then-ai", "pending_triage"),
            ("user-skip-of-ai-skip", "pending_triage"),
            ("user-skip-of-ai-skip", "skipped"),
            ("user-skip", "skipped"),
        ] {
            state
                .record_job_event(id, "triage", None, to)
                .await
                .unwrap();
        }

        let impact = rescore_impact(&state.pool).await.unwrap();
        assert_eq!(
            (
                impact.awaiting_review,
                impact.ai_skipped,
                impact.user_skipped,
                impact.waiting
            ),
            (1, 2, 4, 1)
        );

        let rescore = |include_skipped| {
            rescore_jobs(
                UserState(state.clone()),
                Json(RescoreRequest {
                    include_skipped,
                    score_limit: None,
                }),
            )
        };
        assert_eq!(rescore(false).await.unwrap().0.reset_count, 1);
        assert_eq!(rescore(true).await.unwrap().0.reset_count, 2);
        let skipped: Vec<String> =
            sqlx::query_scalar("SELECT id FROM jobs WHERE triage_status = 'skipped' ORDER BY id")
                .fetch_all(&state.pool)
                .await
                .unwrap();
        assert_eq!(
            skipped,
            [
                "old-unscored-user-skip",
                "old-user-skip",
                "user-skip",
                "user-skip-of-ai-skip"
            ]
        );
    }

    #[tokio::test]
    async fn rescoring_one_old_user_skip_keeps_it_a_user_skip() {
        let state = state_with_jobs(&[("old-user-skip", "skipped")]).await;
        let _ = score_job(UserState(state.clone()), Path("old-user-skip".into()))
            .await
            .unwrap();
        // Whatever the new verdict says, the skip is still the user's.
        sqlx::query(r#"UPDATE jobs SET tier1_json = '{"recommended_status":"skipped"}'"#)
            .execute(&state.pool)
            .await
            .unwrap();
        let impact = rescore_impact(&state.pool).await.unwrap();
        assert_eq!((impact.ai_skipped, impact.user_skipped), (0, 1));
    }

    #[tokio::test]
    async fn scoring_one_job_leaves_the_others_alone() {
        let state = state_with_jobs(&[
            ("job-a", "pending_scoring"),
            ("job-b", "pending_scoring"),
            ("job-c", "skipped"),
        ])
        .await;
        let score = |id: &str| score_job(UserState(state.clone()), Path(id.to_string()));

        assert_eq!(
            score("job-a").await.unwrap().0.triage_status,
            "pending_triage"
        );
        // A verdict is the user's: only the score changes.
        assert_eq!(score("job-c").await.unwrap().0.triage_status, "skipped");

        let other: (String, Option<f64>) =
            sqlx::query_as("SELECT triage_status, tier1_score FROM jobs WHERE id = 'job-b'")
                .fetch_one(&state.pool)
                .await
                .unwrap();
        assert_eq!(other, ("pending_scoring".to_string(), None));
        assert!(matches!(score("missing").await, Err(AppError::NotFound(_))));
    }

    /// Replaces the description while "thinking", as a user or a scan might.
    struct EditsWhileThinking(sqlx::SqlitePool);

    impl crate::ai::AiProvider for EditsWhileThinking {
        fn name(&self) -> &'static str {
            "mock"
        }

        fn model(&self) -> &str {
            "mock"
        }

        fn complete<'a>(
            &'a self,
            req: crate::ai::ChatRequest,
        ) -> crate::ai::BoxFuture<'a, Result<crate::ai::ChatResponse, crate::ai::AiError>> {
            Box::pin(async move {
                sqlx::query("UPDATE jobs SET jd_text = 'New text'")
                    .execute(&self.0)
                    .await
                    .map_err(|e| crate::ai::AiError::Failed(e.to_string()))?;
                crate::ai::MockAiProvider.complete(req).await
            })
        }

        fn status<'a>(&'a self) -> crate::ai::BoxFuture<'a, ProviderStatus> {
            crate::ai::MockAiProvider.status()
        }
    }

    #[tokio::test]
    async fn a_score_for_an_outdated_description_is_dropped() {
        let mut state = state_with_jobs(&[("job-a", "pending_scoring")]).await;
        state.ai = live_of(EditsWhileThinking(state.pool.clone()));
        let res = score_job(UserState(state.clone()), Path("job-a".into())).await;
        assert!(matches!(res, Err(AppError::Conflict(_))));
        let job: (String, Option<f64>) =
            sqlx::query_as("SELECT triage_status, tier1_score FROM jobs WHERE id = 'job-a'")
                .fetch_one(&state.pool)
                .await
                .unwrap();
        assert_eq!(job, ("pending_scoring".to_string(), None));
    }

    #[tokio::test]
    async fn evaluation_is_stored_as_local() {
        let state = state_with_jobs(&[("job-a", "pending_triage")]).await;
        let res = evaluate_job(UserState(state.clone()), Path("job-a".into()), None)
            .await
            .unwrap()
            .0;
        assert_eq!(res.provider, "mock");
        assert_eq!(res.prompt_version, "job-eval/v1");
        let tier: String = sqlx::query_scalar("SELECT tier FROM evaluations WHERE id = ?1")
            .bind(&res.evaluation_id)
            .fetch_one(&state.pool)
            .await
            .unwrap();
        assert_eq!(tier, "local");
    }

    #[tokio::test]
    async fn interactive_calls_fail_fast_when_the_model_is_down() {
        let mut state = state_with_jobs(&[("job-a", "pending_scoring")]).await;
        state.ai = live_of(crate::ai::local::OllamaProvider::new(
            "http://127.0.0.1:9".into(),
            "qwen3.5:9b".into(),
            1,
        ));
        let res = score_job(UserState(state.clone()), Path("job-a".into())).await;
        assert!(
            matches!(
                res,
                Err(AppError::ServiceUnavailableCode("LOCAL_AI_UNAVAILABLE", _))
            ),
            "{res:?}"
        );
    }

    #[tokio::test]
    async fn hourly_scoring_waits_for_the_next_run_when_the_model_is_down() {
        let mut state =
            state_with_jobs(&[("job-a", "pending_scoring"), ("job-b", "pending_scoring")]).await;
        state.ai = live_of(crate::ai::local::OllamaProvider::new(
            crate::ai::local::fake_ollama::dead_url(),
            "qwen3.5:9b".into(),
            1,
        ));
        crate::scheduler::run_hourly_scoring(&state).await.unwrap();

        let waiting: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM jobs WHERE triage_status = 'pending_scoring' AND tier1_score IS NULL",
        )
        .fetch_one(&state.pool)
        .await
        .unwrap();
        assert_eq!(waiting, 2);
        // It stops at the first job instead of knocking once per job.
        let audit: Vec<String> = sqlx::query_scalar("SELECT outcome FROM ai_usage_events")
            .fetch_all(&state.pool)
            .await
            .unwrap();
        assert_eq!(audit, ["queued_local"]);
        let run: (String, Option<String>) =
            sqlx::query_as("SELECT status, error_message FROM sync_runs")
                .fetch_one(&state.pool)
                .await
                .unwrap();
        assert_eq!(run.0, "partial");
        assert!(run.1.unwrap().contains("local AI"));
    }

    #[tokio::test]
    async fn the_cache_stays_in_one_database_and_never_holds_tailoring() {
        use crate::ai::local::fake_ollama::{self, Reply};

        let (url, fake) = fake_ollama::start(vec![Reply::Mock]).await;
        let provider: std::sync::Arc<dyn crate::ai::AiProvider> = std::sync::Arc::new(
            crate::ai::local::OllamaProvider::new(url, "qwen3.5:9b".into(), 1),
        );
        // Two household users share the model but not the database.
        let mut first = state_with_jobs(&[("job-a", "pending_triage")]).await;
        let mut second = state_with_jobs(&[("job-a", "pending_triage")]).await;
        first.ai = crate::ai::live::LiveAi::of(provider.clone());
        second.ai = crate::ai::live::LiveAi::of(provider);
        for state in [&first, &first, &second] {
            let _ = evaluate_job(UserState(state.clone()), Path("job-a".into()), None)
                .await
                .unwrap();
        }
        assert_eq!(fake.requests().len(), 2);

        let user = "[F1] (Experience) Built platform systems.";
        for _ in 0..2 {
            let run = first
                .ai_complete::<crate::ai::TailorOutput>(&[], user, None, Wait::Interactive)
                .await
                .unwrap();
            assert!(matches!(run, Routed::Done(done) if !done.from_cache));
        }
        assert_eq!(fake.requests().len(), 4);
        let cached: Vec<String> = sqlx::query_scalar("SELECT task FROM ai_cache")
            .fetch_all(&first.pool)
            .await
            .unwrap();
        assert_eq!(cached, ["job-eval"]);
    }
}
