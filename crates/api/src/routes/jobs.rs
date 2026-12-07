use crate::state::UserState;
use axum::{
    extract::{Path, Query},
    Json,
};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::{IntoParams, ToSchema};

use crate::{
    ai::TailorEvidenceBullet,
    config::FitMode,
    error::AppError,
    integrations::scanner::{canonicalize_url_key, sanitize_via_sidecar, ScannedJob},
    routes::job_edit::{optional_line, MAX_COMPANY_CHARS, MAX_LOCATION_CHARS, MAX_TITLE_CHARS},
    state::AppState,
};

pub mod bulk;
pub mod views;

/// Every `jobs` column a [`JobRecord`] needs. Use it instead of listing columns.
pub const JOB_COLUMNS: &str = "id, canonical_key, url, company, title, location, workplace_type, \
    yoe_min, yoe_max, yoe_label, salary_min, salary_max, salary_currency, posted_at, source_type, \
    source_id, jd_text, guard_flags_json, triage_status, tier1_score, tier1_json, created_at, \
    updated_at, archived_at";

/// The one score every job reader ranks and filters by. `FIT_MODE=on` reads the
/// fit engine's `fit_score`; shadow keeps the legacy `tier1_score`.
pub fn rank_column(mode: FitMode) -> &'static str {
    match mode {
        FitMode::On => "fit_score",
        FitMode::Shadow => "tier1_score",
    }
}

/// What the job list knows about each job beyond its own row.
const JOB_LIST_EXTRAS: &str = "\
    (SELECT stage FROM applications WHERE job_id = jobs.id) AS application_stage, \
    (SELECT next_followup_at FROM applications WHERE job_id = jobs.id) AS next_followup_at, \
    (SELECT json_group_array(tag) FROM (SELECT tag FROM job_tags WHERE job_id = jobs.id ORDER BY tag)) AS tags_json";

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct JobRecord {
    pub id: String,
    pub canonical_key: String,
    pub url: String,
    pub company: String,
    pub title: String,
    pub location: Option<String>,
    pub workplace_type: Option<String>,
    pub yoe_min: Option<i64>,
    pub yoe_max: Option<i64>,
    pub yoe_label: Option<String>,
    pub salary_min: Option<i64>,
    pub salary_max: Option<i64>,
    pub salary_currency: Option<String>,
    pub posted_at: Option<String>,
    pub source_type: String,
    pub source_id: Option<String>,
    pub jd_text: Option<String>,
    pub guard_flags_json: Option<String>,
    pub triage_status: String,
    pub tier1_score: Option<f64>,
    pub tier1_json: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub archived_at: Option<String>,
    /// Application stage; only filled by the job list.
    #[sqlx(default)]
    pub application_stage: Option<String>,
    /// Only filled by the job list.
    #[sqlx(default)]
    pub next_followup_at: Option<String>,
    /// JSON array of tags; only filled by the job list.
    #[sqlx(default)]
    pub tags_json: Option<String>,
    /// The score the reader ranked by (`rank_column`). Only the job list and the
    /// Today top matches send it; other rows leave it out.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[sqlx(default)]
    pub rank_score: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct EvaluationRecord {
    pub id: String,
    pub job_id: String,
    pub tier: String,
    pub model: String,
    /// CLI that produced it (`claude` | `agy`); null for rows before migration 0003.
    pub provider: Option<String>,
    pub overall_score: Option<f64>,
    pub archetype: Option<String>,
    pub blocks_json: Option<String>,
    pub report_md: Option<String>,
    pub rubric_score: Option<f64>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct ApplicationRecord {
    pub id: String,
    pub job_id: String,
    pub stage: String,
    pub applied_at: Option<String>,
    pub next_followup_at: Option<String>,
    pub followup_count: i64,
    pub notes: Option<String>,
    pub gmail_thread_id: Option<String>,
    pub linear_issue_id: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListJobsQuery {
    pub triage_status: Option<String>,
    pub source_type: Option<String>,
    pub min_score: Option<f64>,
    pub search: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
    /// Archived jobs are left out unless this is true.
    pub include_archived: Option<bool>,
    /// Only archived jobs (the archived view).
    pub archived_only: Option<bool>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ListJobsResponse {
    pub jobs: Vec<JobRecord>,
    pub total: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct TailorRunSummary {
    pub id: String,
    pub tier: String,
    pub provider: String,
    pub model: String,
    pub label: Option<String>,
    pub resume_title: String,
    pub cover_letter_title: String,
    pub has_resume_edits: bool,
    pub has_cover_letter_edits: bool,
    pub has_grounding_flags: bool,
    pub grounded_bullets: Vec<TailorEvidenceBullet>,
    pub created_at: String,
    pub updated_at: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct JobDetailResponse {
    pub job: JobRecord,
    pub evaluations: Vec<EvaluationRecord>,
    pub application: Option<ApplicationRecord>,
    /// Latest tailor run metadata + grounded bullets (EVO-25), if tailored.
    pub latest_tailor: Option<TailorRunSummary>,
    /// Mail threads linked to the application (newest first).
    pub mail_threads: Vec<MailThreadRecord>,
    /// Calendar events linked to the application (soonest first).
    pub calendar_events: Vec<CalendarEventRecord>,
    pub mail_draft: Option<EmailDraftRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct MailThreadRecord {
    pub id: String,
    pub thread_id: String,
    pub subject: Option<String>,
    pub from_email: Option<String>,
    pub snippet: Option<String>,
    pub needs_reply: bool,
    pub last_message_at: Option<String>,
    pub link_source: String,
    pub provider: String,
    pub imap_uid: Option<i64>,
    pub message_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct CalendarEventRecord {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub starts_at: String,
    pub ends_at: String,
    pub html_link: Option<String>,
    pub notes: Option<String>,
    pub location: Option<String>,
    pub source: String,
    pub sync_state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema)]
pub struct EmailDraftRecord {
    pub id: String,
    pub to_email: String,
    pub subject: String,
    pub body: String,
    pub confirmed: bool,
    pub imap_uid: Option<i64>,
    pub imap_message_id: Option<String>,
    pub in_reply_to: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct QuickAddJobRequest {
    pub url: String,
    pub title: Option<String>,
    pub company: Option<String>,
    pub location: Option<String>,
    /// Pasted posting text, at most 20,000 characters.
    pub description: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct QuickAddJobResponse {
    #[serde(flatten)]
    pub job: JobRecord,
    /// The URL already belonged to this job, which was left as it was apart
    /// from filling a missing description.
    pub duplicate: bool,
    /// What happened to a pasted description: `saved`, or `kept_existing` when
    /// the job already had one. Absent when nothing was pasted.
    pub description_result: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct IngestJobInput {
    pub url: String,
    pub company: String,
    pub title: String,
    pub location: Option<String>,
    pub workplace_type: Option<String>,
    pub posted_at: Option<String>,
    pub source_type: Option<String>,
    pub jd_text: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct IngestJobsRequest {
    pub jobs: Vec<IngestJobInput>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct IngestJobsResponse {
    pub ingested: i64,
    pub duplicates: i64,
}

#[utoipa::path(
    get,
    path = "/api/jobs",
    params(ListJobsQuery),
    responses(
        (status = 200, description = "List jobs with optional filters", body = ListJobsResponse)
    ),
    tag = "jobs"
)]
pub async fn list_jobs(
    UserState(state): UserState,
    Query(query): Query<ListJobsQuery>,
) -> Result<Json<ListJobsResponse>, AppError> {
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let offset = query.offset.unwrap_or(0).max(0);
    let archived_only = query.archived_only.unwrap_or(false);
    let include_archived = archived_only || query.include_archived.unwrap_or(false);
    let search_pattern = query
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_ascii_lowercase()));

    let rank = rank_column(state.config.fit.mode);
    let filter = format!(
        "(?1 IS NULL OR triage_status = ?1) \
        AND (?2 IS NULL OR source_type = ?2) \
        AND (?3 IS NULL OR {rank} >= ?3) \
        AND (?4 IS NULL OR lower(title) LIKE ?4 OR lower(company) LIKE ?4 \
             OR lower(COALESCE(location, '')) LIKE ?4) \
        AND (?5 OR archived_at IS NULL) \
        AND (NOT ?6 OR archived_at IS NOT NULL)"
    );

    let total = sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(format!(
        "SELECT COUNT(*) FROM jobs WHERE {filter}"
    )))
    .bind(&query.triage_status)
    .bind(&query.source_type)
    .bind(query.min_score)
    .bind(&search_pattern)
    .bind(include_archived)
    .bind(archived_only)
    .fetch_one(&state.pool)
    .await?;

    // `id` makes the order total, so pages never overlap or skip tied rows.
    let jobs = sqlx::query_as::<_, JobRecord>(sqlx::AssertSqlSafe(format!(
        "SELECT {JOB_COLUMNS}, {JOB_LIST_EXTRAS}, {rank} AS rank_score FROM jobs WHERE {filter} \
         ORDER BY COALESCE({rank}, -1.0) DESC, created_at DESC, id \
         LIMIT ?7 OFFSET ?8"
    )))
    .bind(&query.triage_status)
    .bind(&query.source_type)
    .bind(query.min_score)
    .bind(&search_pattern)
    .bind(include_archived)
    .bind(archived_only)
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(ListJobsResponse { jobs, total }))
}

#[utoipa::path(
    get,
    path = "/api/jobs/{id}",
    params(
        ("id" = String, Path, description = "Job UUID")
    ),
    responses(
        (status = 200, description = "Job detail with evaluations and application", body = JobDetailResponse),
        (status = 404, description = "Job not found", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn get_job(
    UserState(state): UserState,
    Path(id): Path<String>,
) -> Result<Json<JobDetailResponse>, AppError> {
    let job = sqlx::query_as::<_, JobRecord>(sqlx::AssertSqlSafe(format!(
        r#"SELECT {JOB_COLUMNS} FROM jobs
        WHERE id = ?1"#
    )))
    .bind(&id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("job {id} not found")))?;

    let evaluations = sqlx::query_as::<_, EvaluationRecord>(
        r#"
        SELECT id, job_id, tier, model, provider, overall_score, archetype, blocks_json,
               report_md, rubric_score, created_at
        FROM evaluations
        WHERE job_id = ?1
        ORDER BY created_at DESC
        "#,
    )
    .bind(&id)
    .fetch_all(&state.pool)
    .await?;

    let application = sqlx::query_as::<_, ApplicationRecord>(
        r#"
        SELECT id, job_id, stage, applied_at, next_followup_at, followup_count,
               notes, gmail_thread_id, linear_issue_id, updated_at
        FROM applications
        WHERE job_id = ?1
        "#,
    )
    .bind(&id)
    .fetch_optional(&state.pool)
    .await?;

    #[derive(FromRow)]
    struct TailorRunRow {
        id: String,
        tier: String,
        provider: String,
        model: String,
        label: Option<String>,
        resume_title: String,
        cover_letter_title: String,
        has_resume_edits: bool,
        has_cover_letter_edits: bool,
        has_grounding_flags: bool,
        grounded_bullets_json: String,
        created_at: String,
        updated_at: Option<String>,
    }

    let latest_tailor = sqlx::query_as::<_, TailorRunRow>(
        r#"
        SELECT r.id, r.tier, r.provider, r.model, r.label,
               COALESCE(r.resume_title, ra.title, 'Resume') AS resume_title,
               COALESCE(r.cover_letter_title, ca.title, 'Cover Letter') AS cover_letter_title,
               (r.edited_resume_md IS NOT NULL) AS has_resume_edits,
               (r.edited_cover_letter_md IS NOT NULL) AS has_cover_letter_edits,
               (r.grounding_flags_json IS NOT NULL AND r.grounding_flags_json != '[]') AS has_grounding_flags,
               r.grounded_bullets_json, r.created_at, r.updated_at
        FROM tailor_runs r
        LEFT JOIN drive_artifacts ra ON ra.id = r.resume_artifact_id
        LEFT JOIN drive_artifacts ca ON ca.id = r.cover_artifact_id
        WHERE r.job_id = ?1
        ORDER BY r.created_at DESC, r.rowid DESC
        LIMIT 1
        "#,
    )
    .bind(&id)
    .fetch_optional(&state.pool)
    .await?
    .map(|row| TailorRunSummary {
        id: row.id,
        tier: row.tier,
        provider: row.provider,
        model: row.model,
        label: row.label,
        resume_title: row.resume_title,
        cover_letter_title: row.cover_letter_title,
        has_resume_edits: row.has_resume_edits,
        has_cover_letter_edits: row.has_cover_letter_edits,
        has_grounding_flags: row.has_grounding_flags,
        grounded_bullets: serde_json::from_str(&row.grounded_bullets_json).unwrap_or_default(),
        created_at: row.created_at,
        updated_at: row.updated_at,
    });

    let (mail_threads, calendar_events, mail_draft) = match &application {
        Some(app) => (
            sqlx::query_as::<_, MailThreadRecord>(
                r#"
                SELECT id, thread_id, subject, from_email, snippet, needs_reply,
                       last_message_at, link_source, provider, imap_uid, message_id
                FROM mail_threads
                WHERE application_id = ?1
                ORDER BY last_message_at DESC
                "#,
            )
            .bind(&app.id)
            .fetch_all(&state.pool)
            .await?,
            sqlx::query_as::<_, CalendarEventRecord>(
                r#"
                SELECT id, kind, title, starts_at, ends_at, html_link, notes, location, source, sync_state
                FROM calendar_events
                WHERE application_id = ?1 AND sync_state <> 'pending_delete'
                ORDER BY starts_at ASC
                "#,
            )
            .bind(&app.id)
            .fetch_all(&state.pool)
            .await?,
            sqlx::query_as::<_, EmailDraftRecord>(
                r#"
                SELECT id, to_email, subject, body, confirmed,
                       imap_uid, imap_message_id, in_reply_to, updated_at
                FROM email_drafts
                WHERE application_id = ?1
                "#,
            )
            .bind(&app.id)
            .fetch_optional(&state.pool)
            .await?,
        ),
        None => (Vec::new(), Vec::new(), None),
    };

    Ok(Json(JobDetailResponse {
        job,
        evaluations,
        application,
        latest_tailor,
        mail_threads,
        calendar_events,
        mail_draft,
    }))
}

/// Title-cased first label of the URL host (`jobs.example-co.com` → `Example Co`).
fn company_from_url(url: &str) -> String {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let host = rest.split(['/', '?', '#', ':']).next().unwrap_or("");
    let labels: Vec<&str> = host
        .split('.')
        .filter(|l| !matches!(*l, "www" | "jobs" | "careers" | "boards" | "apply"))
        .collect();
    let name = if labels.len() >= 2 {
        labels[labels.len() - 2]
    } else {
        labels.first().copied().unwrap_or("")
    };
    let words: Vec<String> = name
        .split(['-', '_'])
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut c = w.chars();
            c.next()
                .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                .unwrap_or_default()
        })
        .collect();
    if words.is_empty() {
        "Unknown company".into()
    } else {
        words.join(" ")
    }
}

/// Last meaningful path segment as a title (`/jobs/staff-platform-engineer` → `Staff Platform Engineer`).
fn title_from_url(url: &str) -> String {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let path = rest.split(['?', '#']).next().unwrap_or("");
    let segment = path
        .split('/')
        .skip(1)
        .filter(|s| !s.is_empty() && !s.chars().all(|c| c.is_ascii_digit()))
        .last()
        .unwrap_or("");
    let words: Vec<String> = segment
        .split(['-', '_', '+'])
        .filter(|w| !w.is_empty() && !w.chars().all(|c| c.is_ascii_digit()))
        .map(|w| {
            let mut c = w.chars();
            c.next()
                .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                .unwrap_or_default()
        })
        .collect();
    if words.is_empty() {
        "Untitled role".into()
    } else {
        words.join(" ")
    }
}

/// The pasted description limit; the scanner's posting guard cuts at the same length.
const MAX_DESCRIPTION_CHARS: usize = 20_000;

/// Runs pasted text through the posting guard before anything is stored.
async fn clean_description(
    state: &AppState,
    raw: Option<&str>,
) -> Result<Option<String>, AppError> {
    let Some(raw) = raw.map(str::trim).filter(|t| !t.is_empty()) else {
        return Ok(None);
    };
    let length = raw.chars().count();
    if length > MAX_DESCRIPTION_CHARS {
        return Err(AppError::BadRequest(format!(
            "the description is {length} characters; the limit is {MAX_DESCRIPTION_CHARS}"
        )));
    }
    let Some(scanner) = state.config.scanner_url.as_deref() else {
        return Err(AppError::ServiceUnavailable(
            "SCANNER_URL is not set; descriptions need the scanner sidecar".into(),
        ));
    };
    sanitize_via_sidecar(state.scanner.http(), scanner, raw)
        .await?
        .map(Some)
        .ok_or_else(|| AppError::BadRequest("description has no readable text".into()))
}

/// The job that already has this posting: by scan identity, else by URL (an
/// edited job keeps the identity of its first URL).
async fn job_id_for_key(state: &AppState, key: &str) -> Result<Option<String>, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM jobs WHERE canonical_key = ?1 OR rtrim(lower(url), '/') = ?1 \
         ORDER BY canonical_key = ?1 DESC LIMIT 1",
    )
    .bind(key)
    .fetch_optional(&state.pool)
    .await?)
}

#[utoipa::path(
    post,
    path = "/api/jobs",
    request_body = QuickAddJobRequest,
    responses(
        (status = 200, description = "Add one job by URL (manual, pending scoring); returns the existing job, marked `duplicate`, for a known URL", body = QuickAddJobResponse),
        (status = 400, description = "Missing or invalid URL, or an invalid field", body = crate::error::ErrorResponse),
        (status = 503, description = "A description was pasted but the scanner is not configured", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn quick_add_job(
    UserState(state): UserState,
    Json(req): Json<QuickAddJobRequest>,
) -> Result<Json<QuickAddJobResponse>, AppError> {
    let url = req.url.trim().to_string();
    if !(url.starts_with("https://") || url.starts_with("http://")) || url.len() > 2048 {
        return Err(AppError::BadRequest(
            "url must be an http(s) URL".to_string(),
        ));
    }
    let title = optional_line("title", req.title.as_deref(), MAX_TITLE_CHARS)?;
    let company = optional_line("company", req.company.as_deref(), MAX_COMPANY_CHARS)?;
    let location = optional_line("location", req.location.as_deref(), MAX_LOCATION_CHARS)?;
    let description = clean_description(&state, req.description.as_deref()).await?;
    let canonical_key = canonicalize_url_key(&url);

    let mut existing = job_id_for_key(&state, &canonical_key).await?;
    let mut created = false;
    if existing.is_none() {
        let scanned = ScannedJob {
            canonical_key: canonical_key.clone(),
            company: company.unwrap_or_else(|| company_from_url(&url)),
            title: title.unwrap_or_else(|| title_from_url(&url)),
            url,
            location,
            workplace_type: None,
            posted_at: None,
            source_type: "manual".to_string(),
            jd_text: None,
            guard_flags_json: None,
        };
        created = state.ingest_scanned_jobs(&[scanned], None).await?.ingested > 0;
        existing = job_id_for_key(&state, &canonical_key).await?;
    }
    let id = existing.ok_or_else(|| AppError::Conflict("the job could not be added".into()))?;

    let mut description_result = None;
    if let Some(text) = &description {
        let missing: bool =
            sqlx::query_scalar("SELECT COALESCE(TRIM(jd_text), '') = '' FROM jobs WHERE id = ?1")
                .bind(&id)
                .fetch_one(&state.pool)
                .await?;
        if missing {
            state.save_description(&id, text).await?;
        }
        description_result = Some(if missing { "saved" } else { "kept_existing" }.to_string());
    } else if created && state.config.scanner_url.is_some() {
        // Best effort: the job is saved either way, and can be retried later.
        if let Err(err) = crate::routes::descriptions::fetch_description_for(&state, &id).await {
            tracing::warn!(error = %err, "could not fetch description for new job");
        }
    }

    let job = sqlx::query_as::<_, JobRecord>(sqlx::AssertSqlSafe(format!(
        r#"SELECT {JOB_COLUMNS}, {JOB_LIST_EXTRAS} FROM jobs
        WHERE id = ?1"#
    )))
    .bind(&id)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(QuickAddJobResponse {
        job,
        duplicate: !created,
        description_result,
    }))
}

#[utoipa::path(
    post,
    path = "/api/jobs/ingest",
    request_body = IngestJobsRequest,
    responses(
        (status = 200, description = "Ingest jobs with canonical URL deduplication", body = IngestJobsResponse),
        (status = 400, description = "Invalid batch", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn ingest_jobs(
    UserState(state): UserState,
    Json(req): Json<IngestJobsRequest>,
) -> Result<Json<IngestJobsResponse>, AppError> {
    if req.jobs.len() > 50 {
        return Err(AppError::BadRequest(
            "maximum ingest batch size is 50 jobs".to_string(),
        ));
    }

    let scanned: Vec<ScannedJob> = req
        .jobs
        .into_iter()
        .map(|j| ScannedJob {
            canonical_key: canonicalize_url_key(&j.url),
            url: j.url,
            company: j.company,
            title: j.title,
            location: j.location,
            workplace_type: j.workplace_type,
            posted_at: j.posted_at,
            source_type: j.source_type.unwrap_or_else(|| "manual".to_string()),
            jd_text: j.jd_text,
            guard_flags_json: None,
        })
        .collect();

    let outcome = state.ingest_scanned_jobs(&scanned, None).await?;
    Ok(Json(IngestJobsResponse {
        ingested: outcome.ingested,
        duplicates: outcome.duplicates,
    }))
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route(
            "/api/jobs",
            axum::routing::get(list_jobs).post(quick_add_job),
        )
        .route("/api/jobs/ingest", axum::routing::post(ingest_jobs))
        .route("/api/jobs/bulk", axum::routing::post(bulk::bulk_jobs))
        .route("/api/jobs/{id}", axum::routing::get(get_job))
        .route(
            "/api/saved-views",
            axum::routing::get(views::list_saved_views).post(views::create_saved_view),
        )
        .route(
            "/api/saved-views/{id}",
            axum::routing::patch(views::update_saved_view).delete(views::delete_saved_view),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    list_jobs,
    quick_add_job,
    ingest_jobs,
    get_job,
    bulk::bulk_jobs,
    views::list_saved_views,
    views::create_saved_view,
    views::update_saved_view,
    views::delete_saved_view
))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_readers_rank_by_fit_score_only_when_fit_mode_is_on() {
        assert_eq!(rank_column(FitMode::Shadow), "tier1_score");
        assert_eq!(rank_column(FitMode::On), "fit_score");
    }

    fn sample_job() -> JobRecord {
        JobRecord {
            id: "job-1".into(),
            canonical_key: "example-co|staff-platform-engineer".into(),
            url: "https://jobs.example.com/staff-platform-engineer".into(),
            company: "Example Co".into(),
            title: "Staff Platform Engineer".into(),
            location: Some("Remote (US)".into()),
            workplace_type: Some("remote".into()),
            yoe_min: Some(8),
            yoe_max: None,
            yoe_label: Some("8+ years".into()),
            salary_min: Some(210_000),
            salary_max: Some(260_000),
            salary_currency: Some("USD".into()),
            posted_at: Some("2026-11-20T00:00:00Z".into()),
            source_type: "ats_board".into(),
            source_id: Some("greenhouse-example".into()),
            jd_text: Some("Build the platform.\nOwn reliability.".into()),
            guard_flags_json: None,
            triage_status: "pending_triage".into(),
            tier1_score: Some(87.5),
            tier1_json: Some(
                r#"{"job_id":"job-1","score":87.5,"recommended_status":"pending_triage","rationale":"Strong platform match.","archetype":"Platform"}"#
                    .into(),
            ),
            created_at: "2026-11-21T09:00:00Z".into(),
            updated_at: "2026-11-21T09:05:00Z".into(),
            archived_at: None,
            application_stage: None,
            next_followup_at: None,
            tags_json: None,
            rank_score: None,
        }
    }

    fn unscored_job() -> JobRecord {
        JobRecord {
            id: "job-2".into(),
            canonical_key: "other-co|backend-engineer".into(),
            url: "https://jobs.example.com/backend-engineer".into(),
            company: "Other Co".into(),
            title: "Backend Engineer".into(),
            location: None,
            workplace_type: None,
            salary_min: None,
            salary_max: None,
            salary_currency: None,
            jd_text: None,
            triage_status: "pending_scoring".into(),
            tier1_score: None,
            tier1_json: None,
            ..sample_job()
        }
    }

    fn evaluation(id: &str, created_at: &str, blocks: &str) -> EvaluationRecord {
        EvaluationRecord {
            id: id.into(),
            job_id: "job-1".into(),
            tier: "balanced".into(),
            model: "sonnet".into(),
            provider: Some("claude".into()),
            overall_score: Some(4.1),
            archetype: Some("Staff Platform Engineer".into()),
            blocks_json: Some(blocks.into()),
            report_md: Some("## Summary\n\nGood fit.".into()),
            rubric_score: None,
            created_at: created_at.into(),
        }
    }

    fn sample_detail() -> JobDetailResponse {
        JobDetailResponse {
            job: sample_job(),
            evaluations: vec![
                evaluation(
                    "eval-old",
                    "2026-11-21T10:00:00Z",
                    r#"{"A":"Older evaluation."}"#,
                ),
                evaluation(
                    "eval-new",
                    "2026-11-22T10:00:00Z",
                    r#"{"A":"Strong fit on platform work.","B":{"summary":"No Kubernetes operator experience.","rating":"minor","highlights":["Learnable in weeks"]},"G":{"verdict":"Posting looks genuine."}}"#,
                ),
            ],
            application: Some(ApplicationRecord {
                id: "app-1".into(),
                job_id: "job-1".into(),
                stage: "interviewing".into(),
                applied_at: Some("2026-11-23T00:00:00Z".into()),
                next_followup_at: Some("2026-11-30T00:00:00Z".into()),
                followup_count: 1,
                notes: None,
                gmail_thread_id: None,
                linear_issue_id: None,
                updated_at: "2026-11-23T00:00:00Z".into(),
            }),
            latest_tailor: Some(TailorRunSummary {
                id: "tailor-1".into(),
                tier: "deep".into(),
                provider: "claude".into(),
                model: "opus".into(),
                label: None,
                resume_title: "Resume — Example Co".into(),
                cover_letter_title: "Cover Letter — Example Co".into(),
                has_resume_edits: false,
                has_cover_letter_edits: false,
                has_grounding_flags: false,
                grounded_bullets: vec![TailorEvidenceBullet {
                    id: "b1".into(),
                    source_file: "profile/experience.md".into(),
                    section: "Platform".into(),
                    text: "Owned multi-cluster Kubernetes reliability and CI/CD pipelines.".into(),
                    relevance_note: "Matches platform reliability requirements.".into(),
                }],
                created_at: "2026-11-22T12:00:00Z".into(),
                updated_at: Some("2026-11-22T12:00:00Z".into()),
            }),
            mail_threads: vec![MailThreadRecord {
                id: "thr-1".into(),
                thread_id: "mail-thread-1".into(),
                subject: Some("Example Co: next steps".into()),
                from_email: Some("Recruiter <recruiting@example.com>".into()),
                snippet: Some("Thanks for applying to Example Co. Are you free Tuesday?".into()),
                needs_reply: true,
                last_message_at: Some("2026-11-24T15:00:00Z".into()),
                link_source: "auto".into(),
                provider: "imap".into(),
                imap_uid: Some(42),
                message_id: Some("<msg-1@example.com>".into()),
            }],
            calendar_events: vec![CalendarEventRecord {
                id: "evt-1".into(),
                kind: "interview".into(),
                title: "Example Co interview".into(),
                starts_at: "2026-11-26T17:00:00Z".into(),
                ends_at: "2026-11-26T18:00:00Z".into(),
                html_link: Some("https://calendar.example.com/event/1".into()),
                notes: None,
                location: None,
                source: "gcal".into(),
                sync_state: "synced".into(),
            }],
            mail_draft: Some(EmailDraftRecord {
                id: "draft-1".into(),
                to_email: "recruiting@example.com".into(),
                subject: "Re: Example Co: next steps".into(),
                body: "Tuesday works for me.".into(),
                confirmed: false,
                imap_uid: None,
                imap_message_id: None,
                in_reply_to: None,
                updated_at: "2026-11-24T16:00:00Z".into(),
            }),
        }
    }

    async fn test_state(scanner_url: Option<String>) -> AppState {
        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        let config = crate::config::AppConfig {
            scanner_url,
            ..Default::default()
        };
        AppState::for_test(pool, config, std::sync::Arc::new(crate::ai::MockAiProvider))
    }

    /// Stands in for the sidecar's posting guard: returns the text minus `<b>`.
    async fn fake_scanner() -> String {
        let app = axum::Router::new().route(
            "/sanitize",
            axum::routing::post(|Json(body): Json<serde_json::Value>| async move {
                let text = body["text"].as_str().unwrap_or("").replace("<b>", "");
                Json(serde_json::json!({ "jdText": text }))
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    async fn add(
        state: &AppState,
        url: &str,
        description: Option<&str>,
    ) -> Result<QuickAddJobResponse, AppError> {
        let req = QuickAddJobRequest {
            url: url.into(),
            title: Some("Platform Engineer".into()),
            company: Some("Example Co".into()),
            location: Some(" Remote - US ".into()),
            description: description.map(str::to_string),
        };
        quick_add_job(UserState(state.clone()), Json(req))
            .await
            .map(|j| j.0)
    }

    #[tokio::test]
    async fn quick_add_cleans_the_description_and_reports_duplicates() {
        let state = test_state(Some(fake_scanner().await)).await;
        let url = "https://jobs.example.com/roles/1";
        let first = add(&state, url, Some("<b>Run the platform."))
            .await
            .unwrap();
        assert!(!first.duplicate);
        assert_eq!(first.description_result.as_deref(), Some("saved"));
        assert_eq!(first.job.jd_text.as_deref(), Some("Run the platform."));
        assert_eq!(first.job.location.as_deref(), Some("Remote - US"));
        assert_eq!(first.job.triage_status, "pending_scoring");

        let again = add(
            &state,
            "https://jobs.example.com/roles/1/",
            Some("Other text"),
        )
        .await
        .unwrap();
        assert!(again.duplicate);
        assert_eq!(again.job.id, first.job.id);
        assert_eq!(again.description_result.as_deref(), Some("kept_existing"));
        assert_eq!(again.job.jd_text.as_deref(), Some("Run the platform."));
    }

    #[tokio::test]
    async fn quick_add_fills_a_missing_description_on_a_job_known_by_url() {
        let state = test_state(Some(fake_scanner().await)).await;
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES \
             ('scanned','board|1','https://jobs.example.com/roles/2/','Example Co','SRE','ats_board')",
        )
        .execute(&state.pool)
        .await
        .unwrap();
        let out = add(
            &state,
            "https://jobs.example.com/roles/2",
            Some("Keep it up."),
        )
        .await
        .unwrap();
        assert!(out.duplicate);
        assert_eq!(out.job.id, "scanned");
        assert_eq!(out.job.title, "SRE");
        assert_eq!(out.description_result.as_deref(), Some("saved"));
    }

    #[tokio::test]
    async fn quick_add_adds_nothing_when_the_description_cannot_be_stored() {
        let with_scanner = test_state(Some(fake_scanner().await)).await;
        let long = "x".repeat(MAX_DESCRIPTION_CHARS + 1);
        let url = "https://jobs.example.com/roles/3";
        assert!(matches!(
            add(&with_scanner, url, Some(&long)).await,
            Err(AppError::BadRequest(_))
        ));
        let without = test_state(None).await;
        assert!(matches!(
            add(&without, url, Some("Text")).await,
            Err(AppError::ServiceUnavailable(_))
        ));
        for state in [with_scanner, without] {
            let jobs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM jobs")
                .fetch_one(&state.pool)
                .await
                .unwrap();
            assert_eq!(jobs, 0);
        }
    }

    #[tokio::test]
    async fn list_pages_do_not_overlap_and_archived_has_its_own_view() {
        let state = test_state(None).await;
        for n in 0..5 {
            sqlx::query(
                "INSERT INTO jobs (id, canonical_key, url, company, title, location, source_type, created_at) \
                 VALUES (?1, ?1, 'https://jobs.example.com/x', 'Example Co', 'Engineer', 'Lisbon', 'manual', \
                 '2026-11-01T00:00:00Z')",
            )
            .bind(format!("job-{n}"))
            .execute(&state.pool)
            .await
            .unwrap();
        }
        sqlx::query("UPDATE jobs SET archived_at = '2026-11-02T00:00:00Z' WHERE id = 'job-4'")
            .execute(&state.pool)
            .await
            .unwrap();
        let list = |offset, archived_only, search: Option<&str>| {
            let query = ListJobsQuery {
                triage_status: None,
                source_type: None,
                min_score: None,
                search: search.map(str::to_string),
                limit: Some(2),
                offset: Some(offset),
                include_archived: None,
                archived_only: Some(archived_only),
            };
            list_jobs(UserState(state.clone()), Query(query))
        };
        let mut ids = Vec::new();
        for offset in [0, 2] {
            let page = list(offset, false, None).await.unwrap().0;
            assert_eq!(page.total, 4);
            ids.extend(page.jobs.into_iter().map(|j| j.id));
        }
        assert_eq!(ids, ["job-0", "job-1", "job-2", "job-3"]);
        let archived = list(0, true, None).await.unwrap().0;
        assert_eq!((archived.total, archived.jobs[0].id.as_str()), (1, "job-4"));
        assert_eq!(list(0, false, Some("lisb")).await.unwrap().0.total, 4);
    }

    /// The web maps these shapes (`web/src/api/jobs.ts`). Regenerate with
    /// `UPDATE_FIXTURES=1 cargo test -p career-os-api jobs_fixture`.
    #[test]
    fn jobs_fixture_matches_web() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../web/src/__tests__/fixtures/jobs.json");
        let value = serde_json::json!({
            "list": ListJobsResponse { jobs: vec![sample_job(), unscored_job()], total: 2 },
            "detail": sample_detail(),
        });
        let actual = serde_json::to_string_pretty(&value).unwrap() + "\n";
        if std::env::var("UPDATE_FIXTURES").as_deref() == Ok("1") {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, &actual).unwrap();
        }
        let expected = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("missing {}: {e}", path.display()));
        assert_eq!(
            actual, expected,
            "fixture out of date; see test doc comment"
        );
    }
}
