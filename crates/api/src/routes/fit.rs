//! The fit engine over HTTP (EVO-11). `GET /api/jobs/{id}/fit` reads one job's
//! current result, its facts with quotes, and its history. `POST
//! /api/fit/rescore` redoes stale results from stored facts, with no model.
//! `POST /api/fit/reextract` reads one posting again with the model and then
//! rescores it. `preview`, `picks` and `sources` only read.
//!
//! The rules live in `crate::fit`. Nothing here changes a triage status: the
//! engine has no code that applies a verdict to a status yet. `mode` in each
//! response says which `FIT_MODE` the server runs.

use std::collections::BTreeMap;

use axum::{
    extract::{Path, Query},
    Json,
};
use chrono::{Duration, NaiveDate, SecondsFormat, Utc};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use sqlx::{sqlite::SqliteRow, Row};
use utoipa::{IntoParams, ToSchema};

use crate::{
    ai::{
        jd_extract_input, prompts, verify_facts, AiTask, DeepEvalJobInput, ExtractedJobFacts,
        JdExtractOutput, QuoteReport, Wait,
    },
    config::FitMode,
    error::AppError,
    fit::{
        run::{self, CommitOutcome},
        schedule, shortlist,
        store::{self, FactsOutcome, NewFacts, StoredFacts},
        ENGINE_VERSION,
    },
    routes::ai::{ai_disabled, interactive},
    state::{AppState, UserState},
};

/// The verdict word the mode in a response names.
fn mode_name(mode: FitMode) -> String {
    match mode {
        FitMode::Shadow => "shadow",
        FitMode::On => "on",
    }
    .to_string()
}

fn internal(err: anyhow::Error) -> AppError {
    AppError::Internal(err)
}

fn parse_json<T: DeserializeOwned>(text: &str) -> Result<T, AppError> {
    serde_json::from_str(text).map_err(|e| AppError::Internal(e.into()))
}

/// Counts by rule name, sorted by rule.
#[derive(Debug, Clone, Serialize, ToSchema, PartialEq, Eq)]
pub struct RuleCount {
    pub rule: String,
    pub count: usize,
}

fn count_by_rule(counts: BTreeMap<String, usize>) -> Vec<RuleCount> {
    counts
        .into_iter()
        .map(|(rule, count)| RuleCount { rule, count })
        .collect()
}

// ---------------------------------------------------------------------------
// GET /api/jobs/{id}/fit
// ---------------------------------------------------------------------------

/// One stored result. `stale` means a rescore will replace it: it was made
/// under another settings hash or engine version.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FitResultView {
    pub id: String,
    pub created_at: String,
    pub verdict: String,
    pub primary_rule: Option<String>,
    /// Every rule that fired, as the engine wrote them.
    #[schema(value_type = Vec<Object>)]
    pub matched_rules: serde_json::Value,
    pub flags: Vec<String>,
    /// The four parts with their points and reasons. Absent for a drop or an unscored job.
    #[schema(value_type = Option<Vec<Object>>)]
    pub parts: Option<serde_json::Value>,
    pub score: Option<f64>,
    pub config_hash: String,
    pub engine_version: i64,
    pub facts_id: Option<String>,
    pub current: bool,
    pub stale: bool,
}

/// The facts a result used, with the quote check that kept them.
#[derive(Debug, Serialize, ToSchema)]
pub struct FactsView {
    pub id: String,
    pub schema_version: u32,
    pub prompt_version: String,
    pub model: String,
    pub seed: Option<u32>,
    pub truncated: bool,
    pub facts: ExtractedJobFacts,
    pub quotes: QuoteReport,
}

impl From<StoredFacts> for FactsView {
    fn from(found: StoredFacts) -> Self {
        Self {
            id: found.id,
            schema_version: found.schema_version,
            prompt_version: found.prompt_version,
            model: found.model,
            seed: found.seed,
            truncated: found.truncated,
            facts: found.facts,
            quotes: found.quotes,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct JobFitResponse {
    pub job_id: String,
    pub mode: String,
    pub engine_version: u32,
    /// The settings hash a rescore would write now.
    pub config_hash: String,
    /// The result the job holds now. `None` until the first shadow run.
    pub current: Option<FitResultView>,
    /// The facts the current facts-linked result used, if the job has current facts.
    pub facts: Option<FactsView>,
    /// Every result for this job, newest first.
    pub history: Vec<FitResultView>,
}

fn result_view(
    row: &SqliteRow,
    current_id: Option<&str>,
    config_hash_now: &str,
) -> Result<FitResultView, AppError> {
    let id: String = row.try_get("id")?;
    let config_hash: String = row.try_get("config_hash")?;
    let engine_version: i64 = row.try_get("engine_version")?;
    let matched: String = row.try_get("matched_rules_json")?;
    let flags: String = row.try_get("flags_json")?;
    let parts: Option<String> = row.try_get("parts_json")?;
    let stale = config_hash != config_hash_now || engine_version != i64::from(ENGINE_VERSION);
    Ok(FitResultView {
        current: current_id == Some(id.as_str()),
        id,
        created_at: row.try_get("created_at")?,
        verdict: row.try_get("verdict")?,
        primary_rule: row.try_get("primary_rule")?,
        matched_rules: parse_json(&matched)?,
        flags: parse_json(&flags)?,
        parts: parts.as_deref().map(parse_json).transpose()?,
        score: row.try_get("score")?,
        config_hash,
        engine_version,
        facts_id: row.try_get("facts_id")?,
        stale,
    })
}

#[utoipa::path(
    get,
    path = "/api/jobs/{id}/fit",
    params(("id" = String, Path, description = "Job UUID")),
    responses(
        (status = 200, description = "The job's current result, its facts and its history", body = JobFitResponse),
        (status = 404, description = "No such job", body = crate::error::ErrorResponse)
    ),
    tag = "fit"
)]
pub async fn get_job_fit(
    UserState(state): UserState,
    Path(id): Path<String>,
) -> Result<Json<JobFitResponse>, AppError> {
    let pool = &state.pool;
    let input_hash = store::job_input_hash(pool, &id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("job {id} not found")))?;
    let current_id: Option<String> = sqlx::query_scalar("SELECT fit_id FROM jobs WHERE id = ?1")
        .bind(&id)
        .fetch_one(pool)
        .await?;
    let config = schedule::engine_config(&state).await;
    let config_hash = config.config_hash();

    let rows = sqlx::query(
        "SELECT id, created_at, verdict, primary_rule, matched_rules_json, flags_json,
                parts_json, score, config_hash, engine_version, facts_id
         FROM job_fit WHERE job_id = ?1 ORDER BY created_at DESC, rowid DESC",
    )
    .bind(&id)
    .fetch_all(pool)
    .await?;
    let history = rows
        .iter()
        .map(|row| result_view(row, current_id.as_deref(), &config_hash))
        .collect::<Result<Vec<_>, _>>()?;
    let current = history.iter().find(|view| view.current).cloned();

    let facts = store::current_facts(pool, &id, &input_hash)
        .await
        .map_err(internal)?
        .map(FactsView::from);

    Ok(Json(JobFitResponse {
        job_id: id,
        mode: mode_name(state.config.fit.mode),
        engine_version: ENGINE_VERSION,
        config_hash,
        current,
        facts,
        history,
    }))
}

// ---------------------------------------------------------------------------
// POST /api/fit/rescore
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, ToSchema)]
pub struct RescoreResponse {
    pub mode: String,
    /// Results made under another settings hash or engine version.
    pub selected: usize,
    pub written: usize,
    /// Jobs edited or deleted during the pass. Their results were dropped.
    pub stale: usize,
}

#[utoipa::path(
    post,
    path = "/api/fit/rescore",
    responses((status = 200, description = "Stale results rescored from stored facts. No model call.", body = RescoreResponse)),
    tag = "fit"
)]
pub async fn rescore(UserState(state): UserState) -> Result<Json<RescoreResponse>, AppError> {
    let config = schedule::engine_config(&state).await;
    // One pass over every stale result. Each rescore reads the stored facts only.
    let report = schedule::rescore_stale(&state.pool, &config, u32::MAX, Utc::now())
        .await
        .map_err(internal)?;
    Ok(Json(RescoreResponse {
        mode: mode_name(state.config.fit.mode),
        selected: report.selected,
        written: report.written,
        stale: report.stale,
    }))
}

// ---------------------------------------------------------------------------
// POST /api/fit/reextract
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize, ToSchema)]
pub struct ReextractRequest {
    pub job_id: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ReextractResponse {
    pub job_id: String,
    pub mode: String,
    pub facts_id: String,
    pub model: String,
    pub prompt_version: String,
    pub truncated: bool,
    pub quotes_checked: usize,
    pub quotes_dropped: usize,
    pub verdict: String,
    pub score: Option<f64>,
    /// The new result replaced the old one. False if the job changed mid-call.
    pub rescored: bool,
}

#[utoipa::path(
    post,
    path = "/api/fit/reextract",
    request_body = ReextractRequest,
    responses(
        (status = 200, description = "The posting was read again with the model and the job rescored", body = ReextractResponse),
        (status = 400, description = "The job has no description to read", body = crate::error::ErrorResponse),
        (status = 404, description = "No such job", body = crate::error::ErrorResponse),
        (status = 503, description = "The local model is off or unavailable", body = crate::error::ErrorResponse)
    ),
    tag = "fit"
)]
pub async fn reextract(
    UserState(state): UserState,
    Json(body): Json<ReextractRequest>,
) -> Result<Json<ReextractResponse>, AppError> {
    let pool = &state.pool;
    let job_id = body.job_id;
    type JobRow = (String, String, Option<String>, String, Option<String>);
    let row: Option<JobRow> =
        sqlx::query_as("SELECT company, title, location, url, jd_text FROM jobs WHERE id = ?1")
            .bind(&job_id)
            .fetch_optional(pool)
            .await?;
    let (company, title, location, url, jd_text) =
        row.ok_or_else(|| AppError::NotFound(format!("job {job_id} not found")))?;
    let jd_text = jd_text.unwrap_or_default();
    if jd_text.trim().is_empty() {
        return Err(AppError::BadRequest(
            "the job has no description to read".into(),
        ));
    }
    if !state.ai.provider().is_enabled() {
        return Err(ai_disabled());
    }

    let input = jd_extract_input(&DeepEvalJobInput {
        id: job_id.clone(),
        company,
        title,
        location,
        url,
        jd_text,
    });
    // The response cache is off for jd-extract: a read again must reach the model.
    let done = interactive(
        state
            .ai_complete::<JdExtractOutput>(&[], &input.user, Some(&job_id), Wait::Interactive)
            .await?,
    )?;
    let (provider_model, prompt_version) = (done.model.clone(), done.prompt_version.clone());
    let (facts, quotes) = verify_facts(done.value, &input.posting);
    let input_hash = store::job_input_hash(pool, &job_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("job {job_id} not found")))?;
    let seed = prompts::select(AiTask::JdExtract, state.ai.provider().model()).seed;
    let facts_id = store::insert_facts(
        pool,
        &NewFacts {
            job_id: &job_id,
            input_hash: &input_hash,
            prompt_version: &prompt_version,
            model: &provider_model,
            seed,
            posting_text: &input.posting,
            truncated: input.truncated,
            outcome: FactsOutcome::Ok {
                facts: Box::new(facts),
                quotes: quotes.clone(),
            },
        },
    )
    .await
    .map_err(internal)?;

    let held: Option<String> = sqlx::query_scalar("SELECT fit_id FROM jobs WHERE id = ?1")
        .bind(&job_id)
        .fetch_optional(pool)
        .await?
        .flatten();
    let config = schedule::engine_config(&state).await;
    let rescored = match run::assess_job(pool, &config, &job_id, Utc::now())
        .await
        .map_err(internal)?
    {
        Some(prepared) => {
            run::commit_replacing(pool, &prepared, held.as_deref())
                .await
                .map_err(internal)?
                == CommitOutcome::Written
        }
        None => false,
    };
    let (verdict, score): (Option<String>, Option<f64>) =
        sqlx::query_as("SELECT fit_verdict, fit_score FROM jobs WHERE id = ?1")
            .bind(&job_id)
            .fetch_one(pool)
            .await?;

    Ok(Json(ReextractResponse {
        job_id,
        mode: mode_name(state.config.fit.mode),
        facts_id,
        model: provider_model,
        prompt_version,
        truncated: input.truncated,
        quotes_checked: quotes.checked,
        quotes_dropped: quotes.dropped.len(),
        verdict: verdict.unwrap_or_else(|| "unscored".into()),
        score,
        rescored,
    }))
}

// ---------------------------------------------------------------------------
// GET /api/fit/preview
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, ToSchema)]
pub struct PlaceCount {
    /// The posting's location text, as the job stores it.
    pub place: String,
    pub count: usize,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PreviewResponse {
    pub mode: String,
    /// Unarchived jobs with a current result.
    pub jobs: usize,
    pub dropped: usize,
    pub dropped_by_rule: Vec<RuleCount>,
    pub stretched: usize,
    pub passed: usize,
    pub unscored: usize,
    /// Dropped jobs whose location fired `location_outside_area`, by place.
    pub locations_outside_area: Vec<PlaceCount>,
}

/// The rules a stored `matched_rules_json` names, read without the engine's types.
fn fired_rules(matched_json: &str) -> Result<Vec<String>, AppError> {
    let hits: Vec<serde_json::Value> = parse_json(matched_json)?;
    Ok(hits
        .iter()
        .filter_map(|hit| hit.get("rule")?.as_str().map(str::to_string))
        .collect())
}

#[utoipa::path(
    get,
    path = "/api/fit/preview",
    responses((status = 200, description = "What the current results would drop, cap or pass, by rule and place", body = PreviewResponse)),
    tag = "fit"
)]
pub async fn preview(UserState(state): UserState) -> Result<Json<PreviewResponse>, AppError> {
    let rows = sqlx::query(
        "SELECT j.location, f.verdict, f.primary_rule, f.matched_rules_json
         FROM jobs j JOIN job_fit f ON f.id = j.fit_id
         WHERE j.archived_at IS NULL",
    )
    .fetch_all(&state.pool)
    .await?;

    let mut response = PreviewResponse {
        mode: mode_name(state.config.fit.mode),
        jobs: rows.len(),
        dropped: 0,
        dropped_by_rule: Vec::new(),
        stretched: 0,
        passed: 0,
        unscored: 0,
        locations_outside_area: Vec::new(),
    };
    let mut by_rule: BTreeMap<String, usize> = BTreeMap::new();
    let mut by_place: BTreeMap<String, usize> = BTreeMap::new();
    for row in &rows {
        let location: Option<String> = row.try_get("location")?;
        let verdict: String = row.try_get("verdict")?;
        let primary: Option<String> = row.try_get("primary_rule")?;
        let matched: String = row.try_get("matched_rules_json")?;
        match verdict.as_str() {
            "drop" => {
                response.dropped += 1;
                *by_rule
                    .entry(primary.unwrap_or_else(|| "unknown".into()))
                    .or_default() += 1;
                if fired_rules(&matched)?
                    .iter()
                    .any(|r| r == "location_outside_area")
                {
                    let place = location.unwrap_or_else(|| "(no location)".into());
                    *by_place.entry(place).or_default() += 1;
                }
            }
            "stretch" => response.stretched += 1,
            "pass" => response.passed += 1,
            _ => response.unscored += 1,
        }
    }
    response.dropped_by_rule = count_by_rule(by_rule);
    response.locations_outside_area = by_place
        .into_iter()
        .map(|(place, count)| PlaceCount { place, count })
        .collect();
    Ok(Json(response))
}

// ---------------------------------------------------------------------------
// GET /api/fit/picks
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize, IntoParams)]
pub struct PicksQuery {
    /// The shortlist day, `YYYY-MM-DD`.
    pub day: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PickView {
    pub rank: i64,
    pub job_id: String,
    pub company: String,
    pub title: String,
    pub location: Option<String>,
    pub url: String,
    pub score: f64,
    pub fit_id: Option<String>,
    pub picked_at: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PicksResponse {
    pub day: String,
    pub picks: Vec<PickView>,
}

#[utoipa::path(
    get,
    path = "/api/fit/picks",
    params(PicksQuery),
    responses(
        (status = 200, description = "The day's top picks, in rank order", body = PicksResponse),
        (status = 400, description = "`day` is missing or not YYYY-MM-DD", body = crate::error::ErrorResponse)
    ),
    tag = "fit"
)]
pub async fn picks(
    UserState(state): UserState,
    Query(query): Query<PicksQuery>,
) -> Result<Json<PicksResponse>, AppError> {
    let raw = query
        .day
        .ok_or_else(|| AppError::BadRequest("day is required, as YYYY-MM-DD".into()))?;
    let day = NaiveDate::parse_from_str(&raw, "%Y-%m-%d")
        .map_err(|_| AppError::BadRequest("day must be YYYY-MM-DD".into()))?;
    let key = shortlist::day_key(day);
    let rows = sqlx::query(
        "SELECT p.rank, p.job_id, j.company, j.title, j.location, j.url, p.score, p.fit_id,
                p.created_at AS picked_at
         FROM daily_picks p JOIN jobs j ON j.id = p.job_id
         WHERE p.day = ?1 ORDER BY p.rank",
    )
    .bind(&key)
    .fetch_all(&state.pool)
    .await?;
    let picks = rows
        .iter()
        .map(|row| -> Result<PickView, sqlx::Error> {
            Ok(PickView {
                rank: row.try_get("rank")?,
                job_id: row.try_get("job_id")?,
                company: row.try_get("company")?,
                title: row.try_get("title")?,
                location: row.try_get("location")?,
                url: row.try_get("url")?,
                score: row.try_get("score")?,
                fit_id: row.try_get("fit_id")?,
                picked_at: row.try_get("picked_at")?,
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(PicksResponse { day: key, picks }))
}

// ---------------------------------------------------------------------------
// GET /api/fit/sources
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize, IntoParams)]
pub struct SourcesQuery {
    /// Jobs ingested in the last N days. Default 30, from 1 to 365.
    pub days: Option<u32>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SourceView {
    /// `discovered_via`, else the source id, else the source type.
    pub source: String,
    pub source_type: String,
    pub source_id: Option<String>,
    pub ingested: usize,
    pub without_description: usize,
    /// Failed extractions over these jobs.
    pub extraction_failures: usize,
    /// Facts dropped by the quote check, in each job's latest good extraction.
    pub quote_drops: usize,
    pub passes: usize,
    pub stretches: usize,
    pub drops: usize,
    pub unscored: usize,
    pub drops_by_rule: Vec<RuleCount>,
    pub median_score: Option<f64>,
    pub picks: usize,
    pub saves: usize,
    pub skips: usize,
    pub applications: usize,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SourcesResponse {
    pub days: u32,
    pub sources: Vec<SourceView>,
}

#[derive(Default)]
struct SourceAcc {
    source_type: String,
    source_id: Option<String>,
    ingested: usize,
    without_description: usize,
    extraction_failures: usize,
    quote_drops: usize,
    passes: usize,
    stretches: usize,
    drops: usize,
    unscored: usize,
    drops_by_rule: BTreeMap<String, usize>,
    scores: Vec<f64>,
    picks: usize,
    saves: usize,
    skips: usize,
    applications: usize,
}

fn median(mut scores: Vec<f64>) -> Option<f64> {
    if scores.is_empty() {
        return None;
    }
    scores.sort_by(|a, b| a.total_cmp(b));
    let mid = scores.len() / 2;
    Some(if scores.len() % 2 == 1 {
        scores[mid]
    } else {
        (scores[mid - 1] + scores[mid]) / 2.0
    })
}

#[utoipa::path(
    get,
    path = "/api/fit/sources",
    params(SourcesQuery),
    responses(
        (status = 200, description = "Per-source quality counts, computed from the stored rows", body = SourcesResponse),
        (status = 400, description = "`days` is outside 1 to 365", body = crate::error::ErrorResponse)
    ),
    tag = "fit"
)]
pub async fn sources(
    UserState(state): UserState,
    Query(query): Query<SourcesQuery>,
) -> Result<Json<SourcesResponse>, AppError> {
    let days = query.days.unwrap_or(30);
    if !(1..=365).contains(&days) {
        return Err(AppError::BadRequest("days must be from 1 to 365".into()));
    }
    let cutoff =
        (Utc::now() - Duration::days(i64::from(days))).to_rfc3339_opts(SecondsFormat::Millis, true);
    let rows = sqlx::query(
        "SELECT j.source_type, j.source_id, j.discovered_via, j.jd_text,
                f.verdict, f.primary_rule, f.score,
                EXISTS (SELECT 1 FROM daily_picks p WHERE p.job_id = j.id) AS picked,
                EXISTS (SELECT 1 FROM job_events e WHERE e.job_id = j.id AND e.to_value = 'shortlisted') AS saved,
                EXISTS (SELECT 1 FROM job_events e WHERE e.job_id = j.id AND e.to_value = 'skipped') AS skipped,
                EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id) AS applied,
                (SELECT COUNT(*) FROM job_facts x WHERE x.job_id = j.id AND x.status = 'failed') AS failures,
                (SELECT x.quote_report_json FROM job_facts x
                  WHERE x.job_id = j.id AND x.status = 'ok'
                  ORDER BY x.created_at DESC, x.rowid DESC LIMIT 1) AS quotes
         FROM jobs j LEFT JOIN job_fit f ON f.id = j.fit_id
         WHERE j.created_at >= ?1",
    )
    .bind(&cutoff)
    .fetch_all(&state.pool)
    .await?;

    let mut accs: BTreeMap<String, SourceAcc> = BTreeMap::new();
    for row in &rows {
        let source_type: String = row.try_get("source_type")?;
        let source_id: Option<String> = row.try_get("source_id")?;
        let discovered: Option<String> = row.try_get("discovered_via")?;
        let key = discovered
            .or_else(|| source_id.clone())
            .unwrap_or_else(|| source_type.clone());
        let acc = accs.entry(key).or_default();
        if acc.ingested == 0 {
            acc.source_type = source_type;
            acc.source_id = source_id;
        }
        acc.ingested += 1;
        let jd_text: Option<String> = row.try_get("jd_text")?;
        if jd_text.is_none_or(|text| text.trim().is_empty()) {
            acc.without_description += 1;
        }
        let verdict: Option<String> = row.try_get("verdict")?;
        match verdict.as_deref() {
            Some("pass") => acc.passes += 1,
            Some("stretch") => acc.stretches += 1,
            Some("drop") => {
                acc.drops += 1;
                let rule: Option<String> = row.try_get("primary_rule")?;
                *acc.drops_by_rule
                    .entry(rule.unwrap_or_else(|| "unknown".into()))
                    .or_default() += 1;
            }
            _ => acc.unscored += 1,
        }
        if let Some(score) = row.try_get::<Option<f64>, _>("score")? {
            acc.scores.push(score);
        }
        acc.picks += usize::from(row.try_get::<i64, _>("picked")? != 0);
        acc.saves += usize::from(row.try_get::<i64, _>("saved")? != 0);
        acc.skips += usize::from(row.try_get::<i64, _>("skipped")? != 0);
        acc.applications += usize::from(row.try_get::<i64, _>("applied")? != 0);
        acc.extraction_failures += usize::try_from(row.try_get::<i64, _>("failures")?).unwrap_or(0);
        if let Some(report) = row.try_get::<Option<String>, _>("quotes")? {
            if let Ok(report) = serde_json::from_str::<QuoteReport>(&report) {
                acc.quote_drops += report.dropped.len();
            }
        }
    }

    let sources = accs
        .into_iter()
        .map(|(source, acc)| SourceView {
            source,
            source_type: acc.source_type,
            source_id: acc.source_id,
            ingested: acc.ingested,
            without_description: acc.without_description,
            extraction_failures: acc.extraction_failures,
            quote_drops: acc.quote_drops,
            passes: acc.passes,
            stretches: acc.stretches,
            drops: acc.drops,
            unscored: acc.unscored,
            drops_by_rule: count_by_rule(acc.drops_by_rule),
            median_score: median(acc.scores),
            picks: acc.picks,
            saves: acc.saves,
            skips: acc.skips,
            applications: acc.applications,
        })
        .collect();
    Ok(Json(SourcesResponse { days, sources }))
}

// ---------------------------------------------------------------------------
// Routes and docs
// ---------------------------------------------------------------------------

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/api/jobs/{id}/fit", axum::routing::get(get_job_fit))
        .route("/api/fit/rescore", axum::routing::post(rescore))
        .route("/api/fit/reextract", axum::routing::post(reextract))
        .route("/api/fit/preview", axum::routing::get(preview))
        .route("/api/fit/picks", axum::routing::get(picks))
        .route("/api/fit/sources", axum::routing::get(sources))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(get_job_fit, rescore, reextract, preview, picks, sources))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn median_of_an_odd_and_an_even_count() {
        assert_eq!(median(vec![]), None);
        assert_eq!(median(vec![70.0, 10.0, 40.0]), Some(40.0));
        assert_eq!(median(vec![10.0, 20.0, 30.0, 40.0]), Some(25.0));
    }

    #[test]
    fn fired_rules_reads_the_rule_names_only() {
        let json = r#"[{"rule":"location_outside_area","effect":"drop"},{"rule":"level_title","effect":"stretch"}]"#;
        assert_eq!(
            fired_rules(json).unwrap(),
            ["location_outside_area", "level_title"]
        );
        assert!(fired_rules("[]").unwrap().is_empty());
    }
}

/// Over real HTTP, against an in-memory-free SQLite file in the scratch dir. All
/// postings and names are invented.
#[cfg(test)]
mod http_tests {
    use std::{net::SocketAddr, path::PathBuf, sync::Arc};

    use chrono::{TimeZone, Utc};
    use reqwest::StatusCode;
    use serde_json::{json, Value};
    use tokio::net::TcpListener;

    use crate::{
        ai::{DisabledAiProvider, MockAiProvider},
        build_router,
        config::{AppConfig, FitMode, FitRunConfig},
        db::{init_pool, new_id},
        fit::{run::run_shadow_batch, shortlist, store::build_day_picks},
        state::AppState,
    };

    const DEALBREAKER: &str = "fit:\n  dealbreakers:\n    - id: field\n      label: Field work\n      title_any: [field technician]\n";

    struct App {
        base: String,
        state: AppState,
        dir: PathBuf,
    }

    impl Drop for App {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    async fn start(mode: FitMode, model_off: bool) -> App {
        let dir = std::env::temp_dir().join(format!("career-os-fit-routes-{}", new_id()));
        std::fs::create_dir_all(dir.join("profile")).unwrap();
        std::fs::write(dir.join("profile").join("targeting.yml"), DEALBREAKER).unwrap();
        let config = AppConfig {
            database_url: format!("sqlite://{}/fit.db?mode=rwc", dir.display()),
            data_dir: dir.clone(),
            auth_open: true,
            scheduler_enabled: false,
            fit: FitRunConfig {
                mode,
                ..FitRunConfig::default()
            },
            ..AppConfig::default()
        };
        let pool = init_pool(&config.database_url).await.unwrap();
        let ai: Arc<dyn crate::ai::AiProvider> = if model_off {
            Arc::new(DisabledAiProvider)
        } else {
            Arc::new(MockAiProvider)
        };
        let state = AppState::for_test(pool, config, ai);
        let app = build_router(state.clone());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap();
        });
        App {
            base: format!("http://{addr}"),
            state,
            dir,
        }
    }

    async fn add_job(app: &App, id: &str, title: &str, jd: Option<&str>, source_type: &str) {
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, location,
                               workplace_type, jd_text)
             VALUES (?1, ?2, ?3, 'Acme', ?4, ?5, 'Remote (US)', 'remote', ?6)",
        )
        .bind(id)
        .bind(format!("key-{id}"))
        .bind(format!("https://jobs.example/{id}"))
        .bind(title)
        .bind(source_type)
        .bind(jd)
        .execute(&app.state.pool)
        .await
        .unwrap();
    }

    async fn send(
        app: &App,
        method: reqwest::Method,
        path: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let mut request = crate::test_client().request(method, format!("{}{path}", app.base));
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        let text = response.text().await.unwrap();
        (status, serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    async fn get(app: &App, path: &str) -> (StatusCode, Value) {
        send(app, reqwest::Method::GET, path, None).await
    }

    async fn post(app: &App, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        send(app, reqwest::Method::POST, path, body).await
    }

    async fn count(app: &App, sql: &'static str) -> i64 {
        sqlx::query_scalar(sql)
            .fetch_one(&app.state.pool)
            .await
            .unwrap()
    }

    async fn triage_status(app: &App, id: &str) -> String {
        sqlx::query_scalar("SELECT triage_status FROM jobs WHERE id = ?1")
            .bind(id)
            .fetch_one(&app.state.pool)
            .await
            .unwrap()
    }

    fn platform_jd() -> &'static str {
        "Platform Engineer\nRun Kubernetes clusters for the team."
    }

    #[tokio::test]
    async fn the_job_fit_endpoint_returns_the_current_result_and_its_history() {
        let app = start(FitMode::Shadow, false).await;
        add_job(
            &app,
            "job-1",
            "Platform Engineer",
            Some(platform_jd()),
            "manual",
        )
        .await;
        let engine = crate::fit::schedule::engine_config(&app.state).await;
        run_shadow_batch(&app.state.pool, &engine, 25, Utc::now())
            .await
            .unwrap();

        let (status, body) = get(&app, "/api/jobs/job-1/fit").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["mode"], "shadow");
        assert_eq!(body["engine_version"], crate::fit::ENGINE_VERSION);
        assert_eq!(body["current"]["verdict"], "pass");
        assert_eq!(body["current"]["current"].as_bool(), Some(true));
        assert_eq!(body["current"]["stale"].as_bool(), Some(false));
        assert_eq!(body["history"].as_array().unwrap().len(), 1);
        assert!(body["facts"].is_null(), "no model read yet");

        let (missing, _) = get(&app, "/api/jobs/no-such-job/fit").await;
        assert_eq!(missing, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn reextract_stores_facts_rescores_the_job_and_keeps_its_status_in_both_modes() {
        for mode in [FitMode::Shadow, FitMode::On] {
            let app = start(mode, false).await;
            add_job(
                &app,
                "job-1",
                "Platform Engineer",
                Some(platform_jd()),
                "manual",
            )
            .await;
            let engine = crate::fit::schedule::engine_config(&app.state).await;
            run_shadow_batch(&app.state.pool, &engine, 25, Utc::now())
                .await
                .unwrap();
            let before = triage_status(&app, "job-1").await;

            let (status, body) = post(
                &app,
                "/api/fit/reextract",
                Some(json!({ "job_id": "job-1" })),
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert_eq!(
                body["mode"],
                if mode == FitMode::On { "on" } else { "shadow" }
            );
            assert_eq!(body["rescored"].as_bool(), Some(true));
            assert_eq!(body["verdict"], "pass");
            assert!(body["quotes_checked"].as_u64().unwrap() > 0);
            assert!(!body["facts_id"].as_str().unwrap().is_empty());

            assert_eq!(
                count(&app, "SELECT COUNT(*) FROM job_facts WHERE status = 'ok'").await,
                1
            );
            assert_eq!(count(&app, "SELECT COUNT(*) FROM job_fit").await, 2);
            assert_eq!(triage_status(&app, "job-1").await, before, "mode {mode:?}");

            let (_, fit) = get(&app, "/api/jobs/job-1/fit").await;
            assert_eq!(fit["facts"]["id"], body["facts_id"]);
            assert_eq!(fit["history"].as_array().unwrap().len(), 2);
            assert_eq!(fit["current"]["facts_id"], body["facts_id"]);
        }
    }

    #[tokio::test]
    async fn reextract_refuses_a_job_with_no_posting_and_a_missing_job_writes_nothing() {
        let app = start(FitMode::Shadow, false).await;
        add_job(&app, "job-1", "DevOps Engineer", None, "manual").await;

        let (status, body) = post(
            &app,
            "/api/fit/reextract",
            Some(json!({ "job_id": "job-1" })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        let (missing, _) = post(
            &app,
            "/api/fit/reextract",
            Some(json!({ "job_id": "nope" })),
        )
        .await;
        assert_eq!(missing, StatusCode::NOT_FOUND);
        assert_eq!(count(&app, "SELECT COUNT(*) FROM job_facts").await, 0);
    }

    #[tokio::test]
    async fn reextract_with_the_model_off_is_unavailable_and_writes_nothing() {
        let app = start(FitMode::Shadow, true).await;
        add_job(
            &app,
            "job-1",
            "Platform Engineer",
            Some(platform_jd()),
            "manual",
        )
        .await;

        let (status, body) = post(
            &app,
            "/api/fit/reextract",
            Some(json!({ "job_id": "job-1" })),
        )
        .await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
        assert_eq!(count(&app, "SELECT COUNT(*) FROM job_facts").await, 0);
    }

    #[tokio::test]
    async fn rescore_replaces_a_result_made_under_another_config_without_extracting() {
        let app = start(FitMode::Shadow, false).await;
        add_job(
            &app,
            "job-1",
            "Platform Engineer",
            Some(platform_jd()),
            "manual",
        )
        .await;
        let engine = crate::fit::schedule::engine_config(&app.state).await;
        run_shadow_batch(&app.state.pool, &engine, 25, Utc::now())
            .await
            .unwrap();

        // Pretend the result was made under an older settings hash.
        sqlx::query(
            "INSERT INTO fit_configs (config_hash, canonical_json) VALUES ('old-config', '{}')",
        )
        .execute(&app.state.pool)
        .await
        .unwrap();
        sqlx::query("UPDATE job_fit SET config_hash = 'old-config'")
            .execute(&app.state.pool)
            .await
            .unwrap();

        let (status, body) = post(&app, "/api/fit/rescore", None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            (body["selected"].as_u64(), body["written"].as_u64()),
            (Some(1), Some(1))
        );
        assert_eq!(
            count(&app, "SELECT COUNT(*) FROM job_facts").await,
            0,
            "no model read"
        );
        assert_eq!(count(&app, "SELECT COUNT(*) FROM job_fit").await, 2);

        let (_, fit) = get(&app, "/api/jobs/job-1/fit").await;
        assert_eq!(fit["current"]["stale"].as_bool(), Some(false));
        assert_eq!(
            fit["history"][1]["stale"], true,
            "the replaced result is kept"
        );
        assert_eq!(fit["history"][1]["current"], false);

        // Nothing is stale now, so a second pass selects nothing.
        let (_, again) = post(&app, "/api/fit/rescore", None).await;
        assert_eq!(again["selected"], 0);
    }

    #[tokio::test]
    async fn preview_counts_drops_stretches_and_passes_from_the_current_results() {
        let app = start(FitMode::Shadow, false).await;
        add_job(
            &app,
            "job-1",
            "Platform Engineer",
            Some(platform_jd()),
            "manual",
        )
        .await;
        add_job(
            &app,
            "job-2",
            "Senior DevOps Engineer",
            Some("Run clusters."),
            "manual",
        )
        .await;
        add_job(
            &app,
            "job-3",
            "Senior Field Technician",
            Some("Lift racks."),
            "manual",
        )
        .await;
        let engine = crate::fit::schedule::engine_config(&app.state).await;
        run_shadow_batch(&app.state.pool, &engine, 25, Utc::now())
            .await
            .unwrap();

        let (status, body) = get(&app, "/api/fit/preview").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["mode"], "shadow");
        assert_eq!(body["jobs"], 3);
        assert_eq!(body["passed"], 1);
        assert_eq!(body["stretched"], 1);
        assert_eq!(body["dropped"], 1);
        assert_eq!(
            body["dropped_by_rule"],
            json!([{ "rule": "dealbreaker:field", "count": 1 }])
        );
    }

    #[tokio::test]
    async fn picks_return_the_days_picks_in_rank_order_and_refuse_a_bad_day() {
        let app = start(FitMode::Shadow, false).await;
        for (id, title) in [
            ("job-1", "Platform Engineer"),
            ("job-2", "Platform Engineer"),
            ("job-3", "Platform Engineer"),
        ] {
            add_job(&app, id, title, Some(platform_jd()), "manual").await;
        }
        let engine = crate::fit::schedule::engine_config(&app.state).await;
        run_shadow_batch(&app.state.pool, &engine, 25, Utc::now())
            .await
            .unwrap();
        let today = Utc::now().date_naive();
        let window = (
            Utc.with_ymd_and_hms(2000, 1, 1, 0, 0, 0).single().unwrap(),
            Utc.with_ymd_and_hms(2100, 1, 1, 0, 0, 0).single().unwrap(),
        );
        let picked = build_day_picks(&app.state.pool, today, window, 2, 0)
            .await
            .unwrap();
        assert_eq!(picked.len(), 2);

        let day = shortlist::day_key(today);
        let (status, body) = get(&app, &format!("/api/fit/picks?day={day}")).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let picks = body["picks"].as_array().unwrap();
        assert_eq!(picks.len(), 2);
        assert_eq!(picks[0]["rank"], 1);
        assert_eq!(picks[1]["rank"], 2);
        assert_eq!(picks[0]["job_id"], picked[0].job_id);

        let (none, empty) = get(&app, "/api/fit/picks?day=2026-01-01").await;
        assert_eq!(none, StatusCode::OK);
        assert!(empty["picks"].as_array().unwrap().is_empty());
        let (missing, _) = get(&app, "/api/fit/picks").await;
        assert_eq!(missing, StatusCode::BAD_REQUEST);
        let (bad, _) = get(&app, "/api/fit/picks?day=2026-13-01").await;
        assert_eq!(bad, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn sources_group_jobs_by_where_they_came_from_and_count_their_outcomes() {
        let app = start(FitMode::Shadow, false).await;
        add_job(
            &app,
            "job-1",
            "Platform Engineer",
            Some(platform_jd()),
            "ats_board",
        )
        .await;
        add_job(
            &app,
            "job-2",
            "Platform Engineer",
            Some(platform_jd()),
            "ats_board",
        )
        .await;
        add_job(&app, "job-3", "Platform Engineer", None, "manual").await;
        sqlx::query("UPDATE jobs SET discovered_via = 'acme-board' WHERE id IN ('job-1', 'job-2')")
            .execute(&app.state.pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO job_events (id, job_id, kind, to_value) VALUES ('e1', 'job-1', 'triage', 'shortlisted')")
            .execute(&app.state.pool)
            .await
            .unwrap();
        let engine = crate::fit::schedule::engine_config(&app.state).await;
        run_shadow_batch(&app.state.pool, &engine, 25, Utc::now())
            .await
            .unwrap();

        let (status, body) = get(&app, "/api/fit/sources?days=30").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["days"], 30);
        let sources = body["sources"].as_array().unwrap();
        let board = sources
            .iter()
            .find(|s| s["source"] == "acme-board")
            .expect("the board");
        assert_eq!(board["ingested"], 2);
        assert_eq!(board["passes"], 2);
        assert_eq!(board["saves"], 1);
        assert!(!board["median_score"].is_null());
        let manual = sources
            .iter()
            .find(|s| s["source"] == "manual")
            .expect("manual");
        assert_eq!(manual["without_description"], 1);
        assert_eq!(manual["unscored"], 1);

        let (bad, _) = get(&app, "/api/fit/sources?days=0").await;
        assert_eq!(bad, StatusCode::BAD_REQUEST);
    }

    #[test]
    fn the_fit_paths_are_in_the_openapi_spec() {
        let json = serde_json::to_string(&crate::openapi::spec()).unwrap();
        for path in [
            "/api/jobs/{id}/fit",
            "/api/fit/rescore",
            "/api/fit/reextract",
            "/api/fit/preview",
            "/api/fit/picks",
            "/api/fit/sources",
        ] {
            assert!(json.contains(path), "{path} missing from the spec");
        }
    }
}
