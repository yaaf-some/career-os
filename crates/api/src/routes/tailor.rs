//! Resume and cover letter studio (live docs editor): tailored runs, manual versions,
//! live Markdown editing (`edited_*` columns preserving immutable AI drafts),
//! and per-document revert to AI draft.

use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex, MutexGuard},
};

use axum::{extract::Path, Json};
use serde::{Deserialize, Deserializer, Serialize};
use sqlx::{FromRow, SqlitePool};
use utoipa::ToSchema;

use crate::{
    ai::{
        facts::{self, Fact},
        grounding::{check_tailor, GroundingFlag},
        posting, tailor_user, TailorEvidenceBullet, TailorInstructions, TailorJobInput,
        TailorOutput, Wait,
    },
    db::{new_id, now_iso},
    error::AppError,
    profile::{load_effective_profile, store as profile_store, strip_tbd_sections},
    routes::{
        ai::{ai_disabled, interactive},
        jobs::{JobRecord, JOB_COLUMNS},
    },
    state::{AppState, UserState},
};

const FACT_SOURCE_CAP_CHARS: usize = 60_000;
const FACT_SEARCH_TERMS: usize = 24;

pub const MAX_INSTRUCTION_CHARS: usize = 2_000;
const MAX_LABEL_CHARS: usize = 80;
const MAX_TITLE_CHARS: usize = 200;
const MAX_DOC_CHARS: usize = 200_000;

#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct TailorJobRequest {
    /// Style requests for this version only: tone, emphasis, length, ordering.
    pub instructions: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TailorJobResponse {
    pub job_id: String,
    pub tailor_run_id: String,
    pub provider: String,
    pub model: String,
    /// The prompt file used, e.g. `tailor/v1`.
    pub prompt_version: String,
    pub resume_title: String,
    pub cover_letter_title: String,
    pub resume_markdown: String,
    pub cover_letter_markdown: String,
    pub generated_at: String,
    /// The facts the run cited.
    pub grounded_bullets: Vec<TailorEvidenceBullet>,
    /// Claims the check could not trace to the cited facts.
    pub grounding_flags: Vec<GroundingFlag>,
}

/// One saved tailored or manual version.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TailorVersion {
    pub id: String,
    /// 1 for the oldest run of this job.
    pub number: i64,
    /// `local`; older versions keep their tier (`fast`, `balanced`, `deep`).
    pub tier: String,
    /// AI provider name or `'manual'`.
    pub provider: String,
    /// Model name or `'manual'`.
    pub model: String,
    /// Null on manual versions and versions made before local AI.
    pub prompt_version: Option<String>,
    pub created_at: String,
    pub updated_at: Option<String>,
    pub label: Option<String>,
    /// One-off instructions used for this run.
    pub instructions: Option<String>,
    /// Standing instructions as they were when this run was made.
    pub standing_instructions: Option<String>,
    pub resume_title: String,
    pub cover_letter_title: String,
    /// True when the user edited the resume relative to the original draft.
    pub has_resume_edits: bool,
    /// True when the user edited the cover letter relative to the original draft.
    pub has_cover_letter_edits: bool,
    pub grounding_flags: Vec<GroundingFlag>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TailorVersionsResponse {
    /// Newest first.
    pub versions: Vec<TailorVersion>,
    /// A run for this job is still working, even if its request was dropped.
    pub generating: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TailorVersionDetail {
    #[serde(flatten)]
    pub version: TailorVersion,
    /// Effective resume Markdown (`edited_resume_md ?? resume_md`).
    pub resume_markdown: String,
    /// Effective cover letter Markdown (`edited_cover_letter_md ?? cover_letter_md`).
    pub cover_letter_markdown: String,
    /// Immutable original AI/initial resume draft for revert & diff.
    pub ai_resume_markdown: String,
    /// Immutable original AI/initial cover letter draft for revert & diff.
    pub ai_cover_letter_markdown: String,
    pub grounded_bullets: Vec<TailorEvidenceBullet>,
}

#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct CreateManualVersionRequest {
    pub label: Option<String>,
    pub resume_title: Option<String>,
    pub cover_letter_title: Option<String>,
    pub resume_md: Option<String>,
    pub cover_letter_md: Option<String>,
    /// Optional existing version ID for this job to duplicate.
    pub source_run_id: Option<String>,
    /// When true and `source_run_id` is omitted, seed starter text from local profile docs.
    pub seed_from_profile: Option<bool>,
}

fn deserialize_double_option<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Some(Option::<String>::deserialize(deserializer)?))
}

#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct UpdateTailorVersionRequest {
    /// Omit to keep existing label; pass `null` or `""` to clear.
    #[serde(default, deserialize_with = "deserialize_double_option")]
    #[schema(value_type = Option<String>)]
    pub label: Option<Option<String>>,
    pub resume_title: Option<String>,
    pub cover_letter_title: Option<String>,
    pub edited_resume_md: Option<String>,
    pub edited_cover_letter_md: Option<String>,
    pub revert_resume: Option<bool>,
    pub revert_cover_letter: Option<bool>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DeleteTailorVersionResponse {
    pub deleted: bool,
    pub id: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TailorPreferences {
    pub standing_instructions: String,
    pub updated_at: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateTailorPreferencesRequest {
    pub standing_instructions: String,
}

static IN_FLIGHT: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Default::default);

fn in_flight() -> MutexGuard<'static, HashMap<String, String>> {
    IN_FLIGHT.lock().unwrap_or_else(|e| e.into_inner())
}

/// Registers an active tailor run until dropped so a dropped request still reports `generating`.
struct RunGuard(String);

impl RunGuard {
    fn start(job_id: &str) -> Self {
        let key = new_id();
        in_flight().insert(key.clone(), job_id.to_string());
        Self(key)
    }
}

impl Drop for RunGuard {
    fn drop(&mut self) {
        in_flight().remove(&self.0);
    }
}

fn is_generating(job_id: &str) -> bool {
    in_flight().values().any(|job| job == job_id)
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct RunInstructions {
    #[serde(default)]
    one_off: String,
    #[serde(default)]
    standing: String,
}

fn non_empty(text: String) -> Option<String> {
    (!text.is_empty()).then_some(text)
}

fn clean_instructions(raw: &str) -> Result<String, AppError> {
    let clean: String = raw
        .replace("\r\n", "\n")
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .collect();
    let clean = clean.trim().to_string();
    if clean.chars().count() > MAX_INSTRUCTION_CHARS {
        return Err(AppError::BadRequest(format!(
            "instructions must be {MAX_INSTRUCTION_CHARS} characters or fewer"
        )));
    }
    Ok(clean)
}

fn clean_label(raw: &str) -> Result<Option<String>, AppError> {
    let label = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if label.chars().count() > MAX_LABEL_CHARS {
        return Err(AppError::BadRequest(format!(
            "label must be {MAX_LABEL_CHARS} characters or fewer"
        )));
    }
    Ok(non_empty(label))
}

fn clean_title(raw: &str, field: &str) -> Result<String, AppError> {
    let title = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() {
        return Err(AppError::BadRequest(format!("{field} cannot be empty")));
    }
    if title.chars().count() > MAX_TITLE_CHARS {
        return Err(AppError::BadRequest(format!(
            "{field} must be {MAX_TITLE_CHARS} characters or fewer"
        )));
    }
    Ok(title)
}

fn normalize_markdown(raw: &str, field: &str) -> Result<String, AppError> {
    let clean = raw.replace("\r\n", "\n");
    if clean.chars().count() > MAX_DOC_CHARS {
        return Err(AppError::BadRequest(format!(
            "{field} must be {MAX_DOC_CHARS} characters or fewer"
        )));
    }
    Ok(clean)
}

async fn standing_preferences(pool: &SqlitePool) -> Result<TailorPreferences, AppError> {
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT standing_instructions, updated_at FROM tailor_preferences WHERE id = 1",
    )
    .fetch_optional(pool)
    .await?;
    Ok(match row {
        Some((standing_instructions, updated_at)) => TailorPreferences {
            standing_instructions,
            updated_at: Some(updated_at),
        },
        None => TailorPreferences {
            standing_instructions: String::new(),
            updated_at: None,
        },
    })
}

#[utoipa::path(
    post,
    path = "/api/jobs/{id}/tailor",
    params(("id" = String, Path, description = "Job UUID")),
    request_body(content = Option<TailorJobRequest>, description = "Optional style instructions for this version"),
    responses(
        (status = 200, description = "Generated and saved a new tailored version locally", body = TailorJobResponse),
        (status = 400, description = "Instructions too long", body = crate::error::ErrorResponse),
        (status = 404, description = "Job not found", body = crate::error::ErrorResponse),
        (status = 409, description = "PROFILE_NOT_LOADED", body = crate::error::ErrorResponse),
        (status = 502, description = "LOCAL_AI_INVALID or LOCAL_AI_TRUNCATED", body = crate::error::ErrorResponse),
        (status = 503, description = "LOCAL_AI_UNAVAILABLE or LOCAL_AI_BUSY", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn tailor_job(
    UserState(state): UserState,
    Path(job_id): Path<String>,
    body: Option<Json<TailorJobRequest>>,
) -> Result<Json<TailorJobResponse>, AppError> {
    if !state.ai.provider().is_enabled() {
        return Err(ai_disabled());
    }

    let req = body.map(|Json(r)| r).unwrap_or_default();
    let one_off = clean_instructions(req.instructions.as_deref().unwrap_or_default())?;

    let job = load_job(&state.pool, &job_id).await?;

    let profile = load_effective_profile(&state.pool, &state.config.data_dir).await;
    let dossier = match profile.build_tailoring_dossier(&[], FACT_SOURCE_CAP_CHARS) {
        Some(d) => d,
        None if state.config.ai_demo_mode => "## Experience (source_file: profile/experience.md)\n\
             - Built and operated reliable platform systems (demo mode)."
            .to_string(),
        None => return Err(profile_not_loaded()),
    };
    let bank = facts::facts_from_dossier(&dossier);
    if bank.is_empty() {
        return Err(profile_not_loaded());
    }
    facts::refresh(&state.pool, &bank).await?;
    let posting_text = job.jd_text.clone().unwrap_or_default();
    let terms = facts::search_terms(
        &job.title,
        &posting::prepare(&posting_text, posting::POSTING_CAP_CHARS),
        FACT_SEARCH_TERMS,
    );
    let offered = facts::select(&state.pool, &terms, state.config.ai_local.facts_top_k).await?;

    let eval_summary: Option<String> = sqlx::query_scalar(
        "SELECT report_md FROM evaluations WHERE job_id = ?1 AND report_md IS NOT NULL ORDER BY created_at DESC LIMIT 1",
    )
    .bind(&job_id)
    .fetch_optional(&state.pool)
    .await?;

    let instructions = RunInstructions {
        one_off,
        standing: standing_preferences(&state.pool)
            .await?
            .standing_instructions,
    };

    let guard = RunGuard::start(&job_id);
    let run = tokio::spawn(async move {
        let _guard = guard;
        generate_version(GenerateInput {
            state,
            job,
            offered,
            eval_summary,
            instructions,
        })
        .await
    });
    run.await
        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?
        .map(Json)
}

async fn load_job(pool: &SqlitePool, job_id: &str) -> Result<JobRecord, AppError> {
    sqlx::query_as::<_, JobRecord>(sqlx::AssertSqlSafe(format!(
        r#"SELECT {JOB_COLUMNS} FROM jobs WHERE id = ?1"#
    )))
    .bind(job_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("job {job_id} not found")))
}

fn profile_not_loaded() -> AppError {
    AppError::ConflictCode(
        "PROFILE_NOT_LOADED",
        "Candidate profile is not loaded; add markdown files under DATA_DIR/profile before tailoring"
            .to_string(),
    )
}

struct GenerateInput {
    state: AppState,
    job: JobRecord,
    offered: Vec<Fact>,
    eval_summary: Option<String>,
    instructions: RunInstructions,
}

fn doc_title(model_title: &str, default: String) -> String {
    let title = model_title
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_start_matches(['#', '>', '-', '*'])
        .trim()
        .replace(['<', '>'], "");
    if title.is_empty() {
        default
    } else {
        title.chars().take(MAX_TITLE_CHARS).collect()
    }
}

async fn next_version_suffix(pool: &SqlitePool, job_id: &str) -> Result<i64, AppError> {
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tailor_runs WHERE job_id = ?1")
        .bind(job_id)
        .fetch_one(pool)
        .await?;
    Ok(count)
}

fn with_version_suffix(base: String, prior_count: i64) -> String {
    match prior_count {
        0 => base,
        n => format!("{base} (v{})", n + 1),
    }
}

async fn generate_version(input: GenerateInput) -> Result<TailorJobResponse, AppError> {
    let GenerateInput {
        state,
        job,
        offered,
        eval_summary,
        instructions,
    } = input;
    let job_id = job.id.clone();

    let user = tailor_user(
        &offered,
        &TailorJobInput {
            id: job.id.clone(),
            company: job.company.clone(),
            title: job.title.clone(),
            location: job.location.clone(),
            jd_text: job.jd_text.clone().unwrap_or_default(),
            eval_summary,
        },
        &TailorInstructions {
            standing: &instructions.standing,
            one_off: &instructions.one_off,
        },
    );
    let done = interactive(
        state
            .ai_complete::<TailorOutput>(&[], &user, Some(&job_id), Wait::Interactive)
            .await?,
    )?;
    let mut out = done.value;
    out.resolve_fact_ids(&offered);
    let flags = check_tailor(&out, &offered, &job.company, &job.title);
    if !flags.is_empty() {
        tracing::info!(job_id = %job_id, flags = flags.len(), "tailor run flagged by grounding check");
    }

    let cited = out.cited_ids();
    let grounded_bullets: Vec<TailorEvidenceBullet> = cited
        .iter()
        .filter_map(|id| offered.iter().find(|f| &f.id == id))
        .map(TailorEvidenceBullet::from)
        .collect();
    let resume_md = out.resume_markdown();
    let cover_md = out.cover_markdown();

    let prior = next_version_suffix(&state.pool, &job_id).await?;
    let resume_title = with_version_suffix(
        doc_title(
            &out.resume.title,
            format!("Resume \u{2014} {} \u{2014} {}", job.company, job.title),
        ),
        prior,
    );
    let cover_title = with_version_suffix(
        doc_title(
            &out.cover_letter.title,
            format!(
                "Cover Letter \u{2014} {} \u{2014} {}",
                job.company, job.title
            ),
        ),
        prior,
    );

    let generated_at = now_iso();
    let tailor_run_id = new_id();
    let instructions_json = if instructions.one_off.is_empty() && instructions.standing.is_empty() {
        None
    } else {
        Some(to_json(&instructions)?)
    };
    let flags_json = (!flags.is_empty()).then(|| to_json(&flags)).transpose()?;

    sqlx::query(
        r#"
        INSERT INTO tailor_runs (
            id, job_id, tier, provider, model, resume_artifact_id, cover_artifact_id,
            resume_md, cover_letter_md, edited_resume_md, edited_cover_letter_md,
            grounded_bullets_json, instructions, created_at, updated_at,
            resume_title, cover_letter_title, grounding_flags_json, prompt_version
        )
        VALUES (?1, ?2, 'local', ?3, ?4, NULL, NULL, ?5, ?6, NULL, NULL, ?7, ?8, ?9, ?9, ?10, ?11, ?12, ?13)
        "#,
    )
    .bind(&tailor_run_id)
    .bind(&job_id)
    .bind(&done.provider)
    .bind(&done.model)
    .bind(&resume_md)
    .bind(&cover_md)
    .bind(to_json(&grounded_bullets)?)
    .bind(&instructions_json)
    .bind(&generated_at)
    .bind(&resume_title)
    .bind(&cover_title)
    .bind(&flags_json)
    .bind(&done.prompt_version)
    .execute(&state.pool)
    .await?;

    Ok(TailorJobResponse {
        job_id,
        tailor_run_id,
        provider: done.provider,
        model: done.model,
        prompt_version: done.prompt_version,
        resume_title,
        cover_letter_title: cover_title,
        resume_markdown: resume_md,
        cover_letter_markdown: cover_md,
        generated_at,
        grounded_bullets,
        grounding_flags: flags,
    })
}

fn to_json<T: Serialize>(value: &T) -> Result<String, AppError> {
    serde_json::to_string(value).map_err(|e| AppError::Internal(anyhow::anyhow!(e)))
}

fn seed_markdown_from_profile(data_dir: &std::path::Path, job: &JobRecord) -> (String, String) {
    let mut resume_sections = vec![format!("# Resume \u{2014} {}", job.company)];
    for key in [profile_store::IDENTITY_KEY, profile_store::EXPERIENCE_KEY] {
        if let Ok(doc) = profile_store::read_doc(data_dir, key) {
            if doc.exists_on_disk && doc.frontmatter.status.as_deref() != Some("tbd") {
                let clean = strip_tbd_sections(&doc.body_markdown);
                if !clean.is_empty() {
                    resume_sections.push(clean);
                }
            }
        }
    }
    if resume_sections.len() == 1 {
        resume_sections.push("## Experience\n\n- ".to_string());
    }
    let cover = format!(
        "# Cover Letter \u{2014} {} \u{2014} {}\n\nDear Hiring Team,\n\n",
        job.company, job.title
    );
    (resume_sections.join("\n\n"), cover)
}

#[utoipa::path(
    post,
    path = "/api/jobs/{id}/versions",
    params(("id" = String, Path, description = "Job UUID")),
    request_body(content = Option<CreateManualVersionRequest>, description = "Blank, duplicated, or profile-seeded version"),
    responses(
        (status = 200, description = "Created a manual editable version", body = TailorVersionDetail),
        (status = 400, description = "Invalid label, title, or markdown size", body = crate::error::ErrorResponse),
        (status = 404, description = "Job or source version not found", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn create_manual_version(
    UserState(state): UserState,
    Path(job_id): Path<String>,
    body: Option<Json<CreateManualVersionRequest>>,
) -> Result<Json<TailorVersionDetail>, AppError> {
    let req = body.map(|Json(r)| r).unwrap_or_default();
    let job = load_job(&state.pool, &job_id).await?;

    let label = match req.label.as_deref() {
        Some(raw) => clean_label(raw)?,
        None => None,
    };

    let (source_resume, source_cover, source_bullets) =
        if let Some(source_id) = req.source_run_id.as_deref() {
            let detail = load_version_detail(&state.pool, &job_id, source_id).await?;
            (
                detail.resume_markdown,
                detail.cover_letter_markdown,
                to_json(&detail.grounded_bullets)?,
            )
        } else if req.seed_from_profile.unwrap_or(false) {
            let (r, c) = seed_markdown_from_profile(&state.config.data_dir, &job);
            (r, c, "[]".to_string())
        } else {
            (
                format!(
                    "# Resume \u{2014} {} \u{2014} {}\n\n",
                    job.company, job.title
                ),
                format!(
                    "# Cover Letter \u{2014} {} \u{2014} {}\n\nDear Hiring Team,\n\n",
                    job.company, job.title
                ),
                "[]".to_string(),
            )
        };

    let resume_md = match req.resume_md.as_deref() {
        Some(raw) => normalize_markdown(raw, "resume_md")?,
        None => source_resume,
    };
    let cover_md = match req.cover_letter_md.as_deref() {
        Some(raw) => normalize_markdown(raw, "cover_letter_md")?,
        None => source_cover,
    };

    let prior = next_version_suffix(&state.pool, &job_id).await?;
    let resume_title = match req.resume_title.as_deref() {
        Some(t) => clean_title(t, "resume_title")?,
        None => with_version_suffix(
            format!("Resume \u{2014} {} \u{2014} {}", job.company, job.title),
            prior,
        ),
    };
    let cover_title = match req.cover_letter_title.as_deref() {
        Some(t) => clean_title(t, "cover_letter_title")?,
        None => with_version_suffix(
            format!(
                "Cover Letter \u{2014} {} \u{2014} {}",
                job.company, job.title
            ),
            prior,
        ),
    };

    let run_id = new_id();
    let created_at = now_iso();

    sqlx::query(
        r#"
        INSERT INTO tailor_runs (
            id, job_id, tier, provider, model, resume_artifact_id, cover_artifact_id,
            resume_md, cover_letter_md, edited_resume_md, edited_cover_letter_md,
            grounded_bullets_json, instructions, created_at, updated_at, label,
            resume_title, cover_letter_title, grounding_flags_json, prompt_version
        )
        VALUES (?1, ?2, 'local', 'manual', 'manual', NULL, NULL, ?3, ?4, NULL, NULL, ?5, NULL, ?6, ?6, ?7, ?8, ?9, NULL, NULL)
        "#,
    )
    .bind(&run_id)
    .bind(&job_id)
    .bind(&resume_md)
    .bind(&cover_md)
    .bind(&source_bullets)
    .bind(&created_at)
    .bind(&label)
    .bind(&resume_title)
    .bind(&cover_title)
    .execute(&state.pool)
    .await?;

    Ok(Json(
        load_version_detail(&state.pool, &job_id, &run_id).await?,
    ))
}

#[derive(FromRow)]
struct VersionRow {
    id: String,
    tier: String,
    provider: String,
    model: String,
    created_at: String,
    updated_at: Option<String>,
    label: Option<String>,
    instructions: Option<String>,
    prompt_version: Option<String>,
    grounding_flags_json: Option<String>,
    resume_title: String,
    cover_letter_title: String,
    has_resume_edits: bool,
    has_cover_letter_edits: bool,
}

async fn load_versions(pool: &SqlitePool, job_id: &str) -> Result<Vec<TailorVersion>, AppError> {
    let rows = sqlx::query_as::<_, VersionRow>(
        r#"
        SELECT r.id, r.tier, r.provider, r.model, r.created_at, r.updated_at,
               r.label, r.instructions, r.prompt_version, r.grounding_flags_json,
               COALESCE(r.resume_title, ra.title, 'Resume') AS resume_title,
               COALESCE(r.cover_letter_title, ca.title, 'Cover Letter') AS cover_letter_title,
               (r.edited_resume_md IS NOT NULL) AS has_resume_edits,
               (r.edited_cover_letter_md IS NOT NULL) AS has_cover_letter_edits
        FROM tailor_runs r
        LEFT JOIN drive_artifacts ra ON ra.id = r.resume_artifact_id
        LEFT JOIN drive_artifacts ca ON ca.id = r.cover_artifact_id
        WHERE r.job_id = ?1
        ORDER BY r.created_at ASC, r.rowid ASC
        "#,
    )
    .bind(job_id)
    .fetch_all(pool)
    .await?;

    let mut versions: Vec<TailorVersion> = rows
        .into_iter()
        .zip(1..)
        .map(|(row, number)| {
            let asked: RunInstructions = row
                .instructions
                .as_deref()
                .and_then(|raw| serde_json::from_str(raw).ok())
                .unwrap_or_default();
            TailorVersion {
                id: row.id,
                number,
                tier: row.tier,
                provider: row.provider,
                model: row.model,
                prompt_version: row.prompt_version,
                created_at: row.created_at,
                updated_at: row.updated_at,
                label: row.label,
                instructions: non_empty(asked.one_off),
                standing_instructions: non_empty(asked.standing),
                resume_title: row.resume_title,
                cover_letter_title: row.cover_letter_title,
                has_resume_edits: row.has_resume_edits,
                has_cover_letter_edits: row.has_cover_letter_edits,
                grounding_flags: row
                    .grounding_flags_json
                    .as_deref()
                    .and_then(|raw| serde_json::from_str(raw).ok())
                    .unwrap_or_default(),
            }
        })
        .collect();
    versions.reverse();
    Ok(versions)
}

async fn find_version(
    pool: &SqlitePool,
    job_id: &str,
    run_id: &str,
) -> Result<TailorVersion, AppError> {
    load_versions(pool, job_id)
        .await?
        .into_iter()
        .find(|v| v.id == run_id)
        .ok_or_else(|| AppError::NotFound(format!("tailor version {run_id} not found")))
}

async fn load_version_detail(
    pool: &SqlitePool,
    job_id: &str,
    run_id: &str,
) -> Result<TailorVersionDetail, AppError> {
    let version = find_version(pool, job_id, run_id).await?;
    let (
        ai_resume_markdown,
        ai_cover_letter_markdown,
        edited_resume_md,
        edited_cover_letter_md,
        bullets_json,
    ): (String, String, Option<String>, Option<String>, String) = sqlx::query_as(
        r#"
        SELECT resume_md, cover_letter_md, edited_resume_md, edited_cover_letter_md, grounded_bullets_json
        FROM tailor_runs
        WHERE id = ?1 AND job_id = ?2
        "#,
    )
    .bind(run_id)
    .bind(job_id)
    .fetch_one(pool)
    .await?;

    let resume_markdown = edited_resume_md.unwrap_or_else(|| ai_resume_markdown.clone());
    let cover_letter_markdown =
        edited_cover_letter_md.unwrap_or_else(|| ai_cover_letter_markdown.clone());

    Ok(TailorVersionDetail {
        version,
        resume_markdown,
        cover_letter_markdown,
        ai_resume_markdown,
        ai_cover_letter_markdown,
        grounded_bullets: serde_json::from_str(&bullets_json).unwrap_or_default(),
    })
}

#[utoipa::path(
    get,
    path = "/api/jobs/{id}/tailor/runs",
    params(("id" = String, Path, description = "Job UUID")),
    responses(
        (status = 200, description = "Saved versions, newest first", body = TailorVersionsResponse),
        (status = 404, description = "Job not found", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn list_tailor_versions(
    UserState(state): UserState,
    Path(job_id): Path<String>,
) -> Result<Json<TailorVersionsResponse>, AppError> {
    let exists: Option<i64> = sqlx::query_scalar("SELECT 1 FROM jobs WHERE id = ?1")
        .bind(&job_id)
        .fetch_optional(&state.pool)
        .await?;
    if exists.is_none() {
        return Err(AppError::NotFound(format!("job {job_id} not found")));
    }
    let generating = is_generating(&job_id);
    Ok(Json(TailorVersionsResponse {
        versions: load_versions(&state.pool, &job_id).await?,
        generating,
    }))
}

#[utoipa::path(
    get,
    path = "/api/jobs/{id}/tailor/{run_id}",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("run_id" = String, Path, description = "Tailor run UUID")
    ),
    responses(
        (status = 200, description = "Version detail with effective and original AI Markdown", body = TailorVersionDetail),
        (status = 404, description = "Version not found", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn get_tailor_version(
    UserState(state): UserState,
    Path((job_id, run_id)): Path<(String, String)>,
) -> Result<Json<TailorVersionDetail>, AppError> {
    Ok(Json(
        load_version_detail(&state.pool, &job_id, &run_id).await?,
    ))
}

#[derive(FromRow)]
struct EditableRow {
    label: Option<String>,
    resume_title: Option<String>,
    cover_letter_title: Option<String>,
    resume_md: String,
    cover_letter_md: String,
    edited_resume_md: Option<String>,
    edited_cover_letter_md: Option<String>,
}

#[utoipa::path(
    patch,
    path = "/api/jobs/{id}/tailor/{run_id}",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("run_id" = String, Path, description = "Tailor run UUID")
    ),
    request_body = UpdateTailorVersionRequest,
    responses(
        (status = 200, description = "Updated label, titles, edited Markdown, or reverted to AI draft", body = TailorVersionDetail),
        (status = 400, description = "Invalid label, title, or markdown size", body = crate::error::ErrorResponse),
        (status = 404, description = "Version not found", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn update_tailor_version(
    UserState(state): UserState,
    Path((job_id, run_id)): Path<(String, String)>,
    Json(req): Json<UpdateTailorVersionRequest>,
) -> Result<Json<TailorVersionDetail>, AppError> {
    let existing = sqlx::query_as::<_, EditableRow>(
        r#"
        SELECT label, resume_title, cover_letter_title, resume_md, cover_letter_md,
               edited_resume_md, edited_cover_letter_md
        FROM tailor_runs
        WHERE id = ?1 AND job_id = ?2
        "#,
    )
    .bind(&run_id)
    .bind(&job_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("tailor version {run_id} not found")))?;

    let next_label = match req.label {
        None => existing.label,
        Some(None) => None,
        Some(Some(raw)) => clean_label(&raw)?,
    };
    let next_resume_title = match req.resume_title.as_deref() {
        Some(raw) => Some(clean_title(raw, "resume_title")?),
        None => existing.resume_title,
    };
    let next_cover_title = match req.cover_letter_title.as_deref() {
        Some(raw) => Some(clean_title(raw, "cover_letter_title")?),
        None => existing.cover_letter_title,
    };

    let next_edited_resume = if req.revert_resume.unwrap_or(false) {
        None
    } else if let Some(raw) = req.edited_resume_md.as_deref() {
        let normalized = normalize_markdown(raw, "edited_resume_md")?;
        (normalized != existing.resume_md).then_some(normalized)
    } else {
        existing.edited_resume_md
    };

    let next_edited_cover = if req.revert_cover_letter.unwrap_or(false) {
        None
    } else if let Some(raw) = req.edited_cover_letter_md.as_deref() {
        let normalized = normalize_markdown(raw, "edited_cover_letter_md")?;
        (normalized != existing.cover_letter_md).then_some(normalized)
    } else {
        existing.edited_cover_letter_md
    };

    let updated_at = now_iso();
    sqlx::query(
        r#"
        UPDATE tailor_runs
        SET label = ?1,
            resume_title = ?2,
            cover_letter_title = ?3,
            edited_resume_md = ?4,
            edited_cover_letter_md = ?5,
            updated_at = ?6
        WHERE id = ?7 AND job_id = ?8
        "#,
    )
    .bind(&next_label)
    .bind(&next_resume_title)
    .bind(&next_cover_title)
    .bind(&next_edited_resume)
    .bind(&next_edited_cover)
    .bind(&updated_at)
    .bind(&run_id)
    .bind(&job_id)
    .execute(&state.pool)
    .await?;

    Ok(Json(
        load_version_detail(&state.pool, &job_id, &run_id).await?,
    ))
}

#[utoipa::path(
    delete,
    path = "/api/jobs/{id}/tailor/{run_id}",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("run_id" = String, Path, description = "Tailor run UUID")
    ),
    responses(
        (status = 200, description = "Deleted tailored or manual version", body = DeleteTailorVersionResponse),
        (status = 404, description = "Version not found", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn delete_tailor_version(
    UserState(state): UserState,
    Path((job_id, run_id)): Path<(String, String)>,
) -> Result<Json<DeleteTailorVersionResponse>, AppError> {
    let rows = sqlx::query("DELETE FROM tailor_runs WHERE id = ?1 AND job_id = ?2")
        .bind(&run_id)
        .bind(&job_id)
        .execute(&state.pool)
        .await?
        .rows_affected();
    if rows == 0 {
        return Err(AppError::NotFound(format!(
            "tailor version {run_id} not found"
        )));
    }
    Ok(Json(DeleteTailorVersionResponse {
        deleted: true,
        id: run_id,
    }))
}

#[utoipa::path(
    get,
    path = "/api/tailor/preferences",
    responses((status = 200, description = "Standing instructions applied to every run", body = TailorPreferences)),
    tag = "jobs"
)]
pub async fn get_tailor_preferences(
    UserState(state): UserState,
) -> Result<Json<TailorPreferences>, AppError> {
    Ok(Json(standing_preferences(&state.pool).await?))
}

#[utoipa::path(
    put,
    path = "/api/tailor/preferences",
    request_body = UpdateTailorPreferencesRequest,
    responses(
        (status = 200, description = "Saved standing instructions", body = TailorPreferences),
        (status = 400, description = "Instructions too long", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn put_tailor_preferences(
    UserState(state): UserState,
    Json(req): Json<UpdateTailorPreferencesRequest>,
) -> Result<Json<TailorPreferences>, AppError> {
    let standing = clean_instructions(&req.standing_instructions)?;
    sqlx::query(
        r#"
        INSERT INTO tailor_preferences (id, standing_instructions, updated_at)
        VALUES (1, ?1, ?2)
        ON CONFLICT (id) DO UPDATE SET
            standing_instructions = excluded.standing_instructions,
            updated_at = excluded.updated_at
        "#,
    )
    .bind(&standing)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;
    Ok(Json(standing_preferences(&state.pool).await?))
}

pub fn router() -> axum::Router<AppState> {
    use axum::routing::{get, post};
    axum::Router::new()
        .route("/api/jobs/{id}/tailor", post(tailor_job))
        .route("/api/jobs/{id}/versions", post(create_manual_version))
        .route("/api/jobs/{id}/tailor/runs", get(list_tailor_versions))
        .route(
            "/api/jobs/{id}/tailor/{run_id}",
            get(get_tailor_version)
                .patch(update_tailor_version)
                .delete(delete_tailor_version),
        )
        .route(
            "/api/jobs/{id}/tailor/runs/{run_id}",
            get(get_tailor_version)
                .patch(update_tailor_version)
                .delete(delete_tailor_version),
        )
        .route(
            "/api/tailor/preferences",
            get(get_tailor_preferences).put(put_tailor_preferences),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    tailor_job,
    create_manual_version,
    list_tailor_versions,
    get_tailor_version,
    update_tailor_version,
    delete_tailor_version,
    get_tailor_preferences,
    put_tailor_preferences
))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::{
        collections::HashSet,
        fs,
        path::PathBuf,
        sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        },
    };

    use super::*;
    use crate::{
        ai::{
            AiError, AiProvider, BoxFuture, ChatRequest, ChatResponse, DisabledAiProvider,
            MockAiProvider, ProviderStatus,
        },
        config::AppConfig,
        db::init_pool,
        routes::jobs::get_job,
    };

    struct CountingMockAi {
        calls: Arc<AtomicUsize>,
    }

    impl AiProvider for CountingMockAi {
        fn name(&self) -> &'static str {
            "counting-mock"
        }

        fn model(&self) -> &str {
            "mock"
        }

        fn complete<'a>(
            &'a self,
            req: ChatRequest,
        ) -> BoxFuture<'a, Result<ChatResponse, AiError>> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            MockAiProvider.complete(req)
        }

        fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus> {
            MockAiProvider.status()
        }
    }

    struct InventingAi;

    impl AiProvider for InventingAi {
        fn name(&self) -> &'static str {
            "inventing-mock"
        }

        fn model(&self) -> &str {
            "mock"
        }

        fn complete<'a>(
            &'a self,
            req: ChatRequest,
        ) -> BoxFuture<'a, Result<ChatResponse, AiError>> {
            Box::pin(async move {
                let mut resp = MockAiProvider.complete(req).await?;
                let mut out: serde_json::Value = serde_json::from_str(&resp.content).unwrap();
                let item = &mut out["resume"]["sections"][0]["items"][0]["text"];
                *item = format!("{} At Globex since 2019.", item.as_str().unwrap()).into();
                resp.content = out.to_string();
                Ok(resp)
            })
        }

        fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus> {
            MockAiProvider.status()
        }
    }

    fn synthetic_profile_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("career-os-tailor-test-{}", new_id()));
        let profile = dir.join("profile");
        fs::create_dir_all(&profile).unwrap();
        fs::write(
            profile.join("identity.md"),
            "---\nstatus: verified\n---\n# Candidate Name\nStaff Engineer\n",
        )
        .unwrap();
        fs::write(
            profile.join("experience.md"),
            "---\nstatus: verified\n---\n\n### Acme\n- Operated Kubernetes clusters.\n",
        )
        .unwrap();
        dir
    }

    async fn build_state(ai: Arc<dyn AiProvider>, data_dir: PathBuf) -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, jd_text, source_type) VALUES
             ('job-1', 'k1', 'https://jobs.example.com/1', 'Example Co', 'Platform Engineer', 'Kubernetes and Rust.', 'manual')",
        )
        .execute(&pool)
        .await
        .unwrap();

        let config = AppConfig {
            data_dir,
            scheduler_enabled: false,
            ..AppConfig::default()
        };
        AppState::for_test(pool, config, ai)
    }

    fn request(instructions: &str) -> Option<Json<TailorJobRequest>> {
        Some(Json(TailorJobRequest {
            instructions: Some(instructions.into()),
        }))
    }

    #[tokio::test]
    async fn tailor_fails_fast_before_calling_ai() {
        let profile_dir = synthetic_profile_dir();

        // 1. AI disabled -> 503
        let st_disabled = build_state(Arc::new(DisabledAiProvider), profile_dir.clone()).await;
        let err = tailor_job(UserState(st_disabled), Path("job-1".into()), None)
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 503);

        // 2. Missing job -> 404 (0 AI calls)
        let calls = Arc::new(AtomicUsize::new(0));
        let ai = Arc::new(CountingMockAi {
            calls: calls.clone(),
        });
        let st_ok = build_state(ai.clone(), profile_dir.clone()).await;
        let err = tailor_job(UserState(st_ok), Path("missing".into()), None)
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 404);
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        // 3. Profile not loaded -> 409 PROFILE_NOT_LOADED (0 AI calls)
        let missing_profile = std::env::temp_dir().join(format!("missing-profile-{}", new_id()));
        let st_no_profile = build_state(ai.clone(), missing_profile).await;
        let err = tailor_job(UserState(st_no_profile), Path("job-1".into()), None)
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().1, "PROFILE_NOT_LOADED");
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        // 4. Overlong instructions -> 400 (0 AI calls)
        let st = build_state(ai, profile_dir.clone()).await;
        let too_long = "x".repeat(MAX_INSTRUCTION_CHARS + 1);
        let err = tailor_job(UserState(st), Path("job-1".into()), request(&too_long))
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 400);
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        let _ = fs::remove_dir_all(profile_dir);
    }

    #[tokio::test]
    async fn tailor_generates_persists_run_and_hydrates_job_detail() {
        let profile_dir = synthetic_profile_dir();
        let st = build_state(Arc::new(MockAiProvider), profile_dir.clone()).await;

        let res = tailor_job(UserState(st.clone()), Path("job-1".into()), None)
            .await
            .unwrap()
            .0;

        assert_eq!(res.job_id, "job-1");
        assert!(!res.tailor_run_id.is_empty());
        assert!(!res.grounded_bullets.is_empty());
        assert!(!res.resume_markdown.is_empty());

        let detail = get_job(UserState(st.clone()), Path("job-1".into()))
            .await
            .unwrap()
            .0;
        let latest = detail.latest_tailor.expect("latest_tailor present");
        assert_eq!(latest.id, res.tailor_run_id);
        assert!(!latest.has_resume_edits);
        assert!(!latest.has_cover_letter_edits);
        assert!(!latest.grounded_bullets.is_empty());

        let _ = fs::remove_dir_all(profile_dir);
    }

    #[tokio::test]
    async fn edit_revert_manual_duplicate_and_delete_versions() {
        let profile_dir = synthetic_profile_dir();
        let st = build_state(Arc::new(MockAiProvider), profile_dir.clone()).await;

        let _ = put_tailor_preferences(
            UserState(st.clone()),
            Json(UpdateTailorPreferencesRequest {
                standing_instructions: "  Lead with distributed systems  ".into(),
            }),
        )
        .await
        .unwrap();

        let ai_res = tailor_job(
            UserState(st.clone()),
            Path("job-1".into()),
            request("Shorten bullets"),
        )
        .await
        .unwrap()
        .0;

        // Live edit resume only; label stays null and cover letter stays untouched.
        let edited = update_tailor_version(
            UserState(st.clone()),
            Path(("job-1".into(), ai_res.tailor_run_id.clone())),
            Json(UpdateTailorVersionRequest {
                edited_resume_md: Some("# Custom Edited Resume\n\n- Sharp bullet.".into()),
                ..Default::default()
            }),
        )
        .await
        .unwrap()
        .0;
        assert!(edited.version.has_resume_edits);
        assert!(!edited.version.has_cover_letter_edits);
        assert_eq!(
            edited.resume_markdown,
            "# Custom Edited Resume\n\n- Sharp bullet."
        );
        assert_eq!(edited.ai_resume_markdown, ai_res.resume_markdown);
        assert_eq!(
            edited.version.instructions.as_deref(),
            Some("Shorten bullets")
        );
        assert_eq!(
            edited.version.standing_instructions.as_deref(),
            Some("Lead with distributed systems")
        );

        // Label update via JSON omitting edited_resume_md keeps existing edits.
        let rename_payload: UpdateTailorVersionRequest =
            serde_json::from_value(serde_json::json!({ "label": "  Submitted  " })).unwrap();
        let renamed = update_tailor_version(
            UserState(st.clone()),
            Path(("job-1".into(), ai_res.tailor_run_id.clone())),
            Json(rename_payload),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(renamed.version.label.as_deref(), Some("Submitted"));
        assert!(renamed.version.has_resume_edits);

        // Revert resume to AI draft while preserving label & cover letter.
        let reverted = update_tailor_version(
            UserState(st.clone()),
            Path(("job-1".into(), ai_res.tailor_run_id.clone())),
            Json(UpdateTailorVersionRequest {
                revert_resume: Some(true),
                ..Default::default()
            }),
        )
        .await
        .unwrap()
        .0;
        assert!(!reverted.version.has_resume_edits);
        assert_eq!(reverted.resume_markdown, ai_res.resume_markdown);
        assert_eq!(reverted.version.label.as_deref(), Some("Submitted"));

        // Create manual version seeded from profile.
        let seeded = create_manual_version(
            UserState(st.clone()),
            Path("job-1".into()),
            Some(Json(CreateManualVersionRequest {
                label: Some("Manual Start".into()),
                seed_from_profile: Some(true),
                ..Default::default()
            })),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(seeded.version.provider, "manual");
        assert_eq!(seeded.version.model, "manual");
        assert_eq!(seeded.version.tier, "local");
        assert!(seeded
            .resume_markdown
            .contains("Operated Kubernetes clusters."));

        // Duplicate existing version.
        let dup = create_manual_version(
            UserState(st.clone()),
            Path("job-1".into()),
            Some(Json(CreateManualVersionRequest {
                source_run_id: Some(ai_res.tailor_run_id.clone()),
                label: Some("Copy of v1".into()),
                ..Default::default()
            })),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(dup.resume_markdown, ai_res.resume_markdown);

        let list = list_tailor_versions(UserState(st.clone()), Path("job-1".into()))
            .await
            .unwrap()
            .0;
        assert_eq!(list.versions.len(), 3);
        assert_eq!(list.versions[0].number, 3);

        // Delete manual version.
        let del = delete_tailor_version(
            UserState(st.clone()),
            Path(("job-1".into(), dup.version.id.clone())),
        )
        .await
        .unwrap()
        .0;
        assert!(del.deleted);

        let list_after = list_tailor_versions(UserState(st), Path("job-1".into()))
            .await
            .unwrap()
            .0;
        assert_eq!(list_after.versions.len(), 2);

        let _ = fs::remove_dir_all(profile_dir);
    }

    #[tokio::test]
    async fn flagged_run_persists_with_grounding_flags_alongside_editor() {
        let profile_dir = synthetic_profile_dir();
        let st = build_state(Arc::new(InventingAi), profile_dir.clone()).await;

        let res = tailor_job(UserState(st.clone()), Path("job-1".into()), None)
            .await
            .unwrap()
            .0;
        assert_eq!(res.grounding_flags.len(), 1, "{:#?}", res.grounding_flags);
        assert_eq!(
            res.grounding_flags[0].reason,
            "not in the cited facts: 2019, Globex, since"
        );

        let list = list_tailor_versions(UserState(st), Path("job-1".into()))
            .await
            .unwrap()
            .0;
        assert_eq!(list.versions.len(), 1);
        assert_eq!(list.versions[0].grounding_flags, res.grounding_flags);

        let _ = fs::remove_dir_all(profile_dir);
    }

    async fn rebuilt_shape(pool: &SqlitePool) -> HashSet<(String, String)> {
        sqlx::query_as(
            "SELECT m.name, c.name FROM sqlite_master m, pragma_table_info(m.name) c \
             WHERE m.type = 'table' AND m.name IN ('evaluations', 'ai_usage_events', 'tailor_runs') \
             UNION ALL \
             SELECT tbl_name, name FROM sqlite_master \
             WHERE type = 'index' AND tbl_name IN ('evaluations', 'ai_usage_events', 'tailor_runs')",
        )
        .fetch_all(pool)
        .await
        .unwrap()
        .into_iter()
        .collect()
    }

    #[tokio::test]
    async fn migration_0011_keeps_old_history_and_old_versions_still_load() {
        let migrator = sqlx::migrate!("./migrations");
        let pool = crate::db::open_pool("sqlite::memory:").await.unwrap();
        migrator.run_to(10, &pool).await.unwrap();
        for sql in [
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) \
             VALUES ('old-job', 'old-key', 'https://jobs.example.com/1', 'Example Co', 'Engineer', 'manual')",
            "INSERT INTO drive_artifacts (id, job_id, kind, drive_file_id, drive_url, title) VALUES \
             ('a-r', 'old-job', 'resume_doc', 'd1', 'https://docs.google.com/document/d/d1/edit', 'Old resume'), \
             ('a-c', 'old-job', 'cover_doc', 'd2', 'https://docs.google.com/document/d/d2/edit', 'Old letter')",
            "INSERT INTO evaluations (id, job_id, tier, model, provider, overall_score, report_md) \
             VALUES ('ev', 'old-job', 'deep', 'old-model', 'claude', 4.1, 'report')",
            "INSERT INTO ai_usage_events (id, tier, provider, model, success, error_message, job_id, cost_usd) VALUES \
             ('u1', 'fast', 'agy', 'old-model', 1, NULL, 'old-job', 0.5), \
             ('u2', 'balanced', 'claude', 'old-model', 0, 'boom', NULL, NULL)",
            "INSERT INTO tailor_runs (id, job_id, tier, provider, model, resume_artifact_id, cover_artifact_id, \
             resume_md, cover_letter_md, grounded_bullets_json, instructions, label) VALUES \
             ('run', 'old-job', 'deep', 'claude', 'old-model', 'a-r', 'a-c', 'resume text', 'letter text', \
             '[{\"id\":\"b1\",\"source_file\":\"profile/experience.md\",\"text\":\"Did work.\",\"relevance_note\":\"why\"}]', \
             '{\"one_off\":\"short\",\"standing\":\"\"}', 'Sent')",
        ] {
            sqlx::query(sql).execute(&pool).await.unwrap();
        }
        let before = rebuilt_shape(&pool).await;

        migrator.run(&pool).await.unwrap();

        let after = rebuilt_shape(&pool).await;
        let lost: Vec<_> = before.difference(&after).collect();
        assert!(lost.is_empty(), "0011 dropped {lost:?}");
        let broken: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM pragma_foreign_key_check")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(broken, 0);

        let st = AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider));
        let detail = get_tailor_version(
            UserState(st),
            Path(("old-job".to_string(), "run".to_string())),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(detail.version.tier, "deep");
        assert_eq!(detail.version.label.as_deref(), Some("Sent"));
        assert_eq!(detail.version.instructions.as_deref(), Some("short"));
        assert_eq!(detail.version.resume_title, "Old resume");
        assert!(!detail.version.has_resume_edits);
        assert_eq!(detail.resume_markdown, "resume text");
        assert_eq!(detail.grounded_bullets[0].id, "b1");
        assert_eq!(detail.grounded_bullets[0].relevance_note, "why");
    }
}
