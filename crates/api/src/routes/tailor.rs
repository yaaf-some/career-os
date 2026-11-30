//! Resume and cover letter studio: each tailor run (`POST /api/jobs/{id}/tailor`,
//! JOB-12) is a kept version with two new Google Docs. Existing Docs are never
//! updated.
//!
//! EVO-10: the local model writes from fact ids offered from the fact bank.
//! A run the grounding check flags is kept without Docs; the user can read the
//! flags and export it anyway (`POST …/tailor/runs/{run_id}/export`).

use crate::integrations::drive::AppTags;
use crate::middleware::confirm::Confirm;
use crate::outside_writes;
use crate::users::UserState;
use std::{
    collections::{HashMap, HashSet},
    sync::{LazyLock, Mutex, MutexGuard},
};

use axum::{extract::Path, Json};
use serde::{Deserialize, Serialize};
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
    integrations::drive::{google_doc_edit_url, markdown_to_doc_html},
    routes::{
        ai::{ai_disabled, interactive},
        jobs::{JobRecord, JOB_COLUMNS},
    },
    state::AppState,
};

/// The dossier the fact bank is built from. Facts are then picked per job, so
/// this is larger than any prompt.
const FACT_SOURCE_CAP_CHARS: usize = 60_000;
/// Words taken from the title and posting to search the fact bank.
const FACT_SEARCH_TERMS: usize = 24;

/// Longest standing or one-off instructions, in characters.
pub const MAX_INSTRUCTION_CHARS: usize = 2_000;
const MAX_LABEL_CHARS: usize = 80;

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
    /// False when the grounding check flagged the run: it is saved without Docs.
    pub exported: bool,
    pub resume_doc_url: Option<String>,
    pub cover_letter_doc_url: Option<String>,
    pub generated_at: String,
    /// The facts the run cited.
    pub grounded_bullets: Vec<TailorEvidenceBullet>,
    /// Claims the check could not trace to the cited facts.
    pub grounding_flags: Vec<GroundingFlag>,
}

/// One saved tailor run.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TailorVersion {
    pub id: String,
    /// 1 for the oldest run of this job.
    pub number: i64,
    /// `local`; older versions keep their tier (`fast`, `balanced`, `deep`).
    pub tier: String,
    pub provider: String,
    pub model: String,
    /// Null on versions made before EVO-10.
    pub prompt_version: Option<String>,
    pub created_at: String,
    pub label: Option<String>,
    /// One-off instructions used for this run.
    pub instructions: Option<String>,
    /// Standing instructions as they were when this run was made.
    pub standing_instructions: Option<String>,
    pub resume_title: String,
    pub resume_doc_url: Option<String>,
    pub cover_letter_title: String,
    pub cover_letter_doc_url: Option<String>,
    /// False until the version's Docs exist in Drive.
    pub exported: bool,
    pub grounding_flags: Vec<GroundingFlag>,
}

/// A generated Doc that belongs to no version, usually from a failed run.
#[derive(Debug, Serialize, FromRow, ToSchema)]
pub struct TailorLeftoverDoc {
    pub artifact_id: String,
    /// `resume_doc` or `cover_doc`.
    pub kind: String,
    pub title: String,
    pub url: String,
    pub created_at: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TailorVersionsResponse {
    /// Newest first.
    pub versions: Vec<TailorVersion>,
    pub leftovers: Vec<TailorLeftoverDoc>,
    /// A run for this job is still working, even if its request was dropped.
    pub generating: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TailorVersionDetail {
    #[serde(flatten)]
    pub version: TailorVersion,
    /// The text as generated. Later edits in Google Docs are not included.
    pub resume_markdown: String,
    pub cover_letter_markdown: String,
    pub grounded_bullets: Vec<TailorEvidenceBullet>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct RenameTailorVersionRequest {
    /// Empty or null clears the label.
    pub label: Option<String>,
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

/// Runs still working, by a per-run key: the job and the Docs recorded so far.
/// Those Docs have no version yet but are not leftovers. A restart empties this,
/// which is right, because no run survives one.
static IN_FLIGHT: LazyLock<Mutex<Runs>> = LazyLock::new(Default::default);

type Runs = HashMap<String, (String, Vec<String>)>;

fn in_flight() -> MutexGuard<'static, Runs> {
    IN_FLIGHT.lock().unwrap_or_else(|e| e.into_inner())
}

/// Registers a run until dropped, however the run ends.
struct RunGuard(String);

impl RunGuard {
    fn start(job_id: &str) -> Self {
        let key = new_id();
        in_flight().insert(key.clone(), (job_id.to_string(), Vec::new()));
        Self(key)
    }

    fn holds(&self, artifact_id: &str) {
        if let Some((_, docs)) = in_flight().get_mut(&self.0) {
            docs.push(artifact_id.to_string());
        }
    }
}

impl Drop for RunGuard {
    fn drop(&mut self) {
        in_flight().remove(&self.0);
    }
}

fn is_generating(job_id: &str) -> bool {
    in_flight().values().any(|(job, _)| job == job_id)
}

pub(crate) fn held_artifacts() -> HashSet<String> {
    in_flight()
        .values()
        .flat_map(|(_, docs)| docs.iter().cloned())
        .collect()
}

/// How `tailor_runs.instructions` stores what a run was asked to do.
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
    params(
        ("id" = String, Path, description = "Job UUID")
    ),
    request_body(content = Option<TailorJobRequest>, description = "Optional style instructions for this version"),
    responses(
        (status = 200, description = "Saved a new version. `exported` says whether its two new Google Docs were created or the grounding check held them back", body = TailorJobResponse),
        (status = 400, description = "Instructions too long", body = crate::error::ErrorResponse),
        (status = 404, description = "Job not found", body = crate::error::ErrorResponse),
        (status = 409, description = "PROFILE_NOT_LOADED, GOOGLE_NOT_CONNECTED, GOOGLE_RECONNECT_REQUIRED, or TAILOR_INCOMPLETE (the message names any Doc left in Drive)", body = crate::error::ErrorResponse),
        (status = 502, description = "LOCAL_AI_INVALID or LOCAL_AI_TRUNCATED: the model's answer failed validation twice", body = crate::error::ErrorResponse),
        (status = 503, description = "LOCAL_AI_UNAVAILABLE or LOCAL_AI_BUSY", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn tailor_job(
    UserState(state): UserState,
    Path(job_id): Path<String>,
    confirm: Confirm,
    body: Option<Json<TailorJobRequest>>,
) -> Result<Json<TailorJobResponse>, AppError> {
    // JOB-16: before any AI or Google call.
    let idempotency_key = confirm.require()?;
    outside_writes::ensure_google_writes(&state)?;
    if !state.ai.is_enabled() {
        return Err(ai_disabled());
    }

    let req = body.map(|Json(r)| r).unwrap_or_default();
    let one_off = clean_instructions(req.instructions.as_deref().unwrap_or_default())?;

    let job = sqlx::query_as::<_, JobRecord>(sqlx::AssertSqlSafe(format!(
        r#"SELECT {JOB_COLUMNS} FROM jobs WHERE id = ?1"#
    )))
    .bind(&job_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("job {job_id} not found")))?;

    let profile = crate::profile::load_effective_profile(&state.pool, &state.config.data_dir).await;
    let raw_docs = state.load_project_docs_raw().await;
    let dossier = match profile.build_tailoring_dossier(&raw_docs, FACT_SOURCE_CAP_CHARS) {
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
    // Refreshed on use: the bank always matches the profile as it is now.
    facts::refresh(&state.pool, &bank).await?;
    let posting_text = job.jd_text.clone().unwrap_or_default();
    let terms = facts::search_terms(
        &job.title,
        &posting::prepare(&posting_text, posting::POSTING_CAP_CHARS),
        FACT_SEARCH_TERMS,
    );
    let offered = facts::select(&state.pool, &terms, state.config.ai_local.facts_top_k).await?;

    // Check Google auth before running the model.
    let token = state.require_google_access_token().await?;
    // JOB-16: after Google (the first setup step), still before the AI.
    let folder = outside_writes::require_output_folder(&state)?;
    // JOB-15: both Docs are reserved before the AI runs, so a run never stops
    // halfway on the daily limit. A flagged run releases them.
    let writes = outside_writes::reserve_keyed(
        &state,
        outside_writes::Kind::Doc,
        2,
        Some(&job_id),
        &format!("Tailor: {} \u{2014} {}", job.company, job.title),
        idempotency_key,
    )
    .await?;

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

    // A phone that locks or loses signal drops the request. The run carries on
    // in its own task, so it never stops between creating a Doc and saving it.
    let run = tokio::spawn(async move {
        let result = generate_version(GenerateInput {
            guard,
            state,
            job,
            offered,
            token,
            folder,
            eval_summary,
            instructions,
            writes: &writes,
        })
        .await;
        writes.release_rest().await;
        result
    });
    run.await
        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?
        .map(Json)
}

fn profile_not_loaded() -> AppError {
    AppError::ConflictCode(
        "PROFILE_NOT_LOADED",
        "Candidate profile is not loaded; mount DATA_DIR/profile before tailoring".to_string(),
    )
}

struct GenerateInput<'a> {
    guard: RunGuard,
    state: AppState,
    job: JobRecord,
    /// The facts the model may cite.
    offered: Vec<Fact>,
    token: String,
    /// JOB-16: the output folder, checked before the AI ran.
    folder: String,
    eval_summary: Option<String>,
    instructions: RunInstructions,
    writes: &'a outside_writes::Reservation,
}

/// A Doc this run created in Drive.
struct CreatedDoc {
    artifact_id: String,
    title: String,
    url: String,
}

impl CreatedDoc {
    fn describe(&self) -> String {
        format!("\u{201c}{}\u{201d} ({})", self.title, self.url)
    }
}

fn incomplete(message: String) -> AppError {
    AppError::ConflictCode("TAILOR_INCOMPLETE", message)
}

fn short_cause(err: &AppError) -> String {
    err.to_string().chars().take(300).collect()
}

/// Where a pair of Docs goes and what a failure message starts with.
struct DocTarget<'a> {
    guard: &'a RunGuard,
    writes: &'a outside_writes::Reservation,
    state: &'a AppState,
    token: &'a str,
    folder: &'a str,
    job_id: &'a str,
    created_at: &'a str,
    /// "No version was saved" or "Nothing was exported".
    failed: &'a str,
}

/// Creates one new Doc and records it at once, so a later failure cannot leave
/// it in Drive unknown to the app. `earlier` are Docs this run already made.
async fn create_and_record_doc(
    t: &DocTarget<'_>,
    slot: usize,
    kind: &str,
    title: &str,
    html: &str,
    earlier: &[&CreatedDoc],
) -> Result<CreatedDoc, AppError> {
    let left_behind = |docs: &[&CreatedDoc]| {
        if docs.is_empty() {
            return String::new();
        }
        let names: Vec<String> = docs.iter().map(|d| d.describe()).collect();
        format!(
            " This run already created {}; it belongs to no version, so delete it in Drive.",
            names.join(" and ")
        )
    };

    let tags = AppTags {
        doc_type: kind.strip_suffix("_doc").unwrap_or(kind),
        job_id: Some(t.job_id),
    };
    let file = t
        .state
        .drive
        .create_google_doc_from_html(t.token, title, t.folder, tags, html)
        .await;
    match &file {
        Ok(created) => {
            t.writes
                .done(
                    slot,
                    title,
                    Some(&created.id),
                    Some(&google_doc_edit_url(created)),
                )
                .await
        }
        Err(err) => t.writes.failed(slot, &short_cause(err)).await,
    }
    let file = file.map_err(|err| {
        incomplete(format!(
            "{}: Google Drive did not confirm the Doc \u{201c}{title}\u{201d}. \
                 If a Doc with that name appeared in Drive just now, delete it.{} Cause: {}",
            t.failed,
            left_behind(earlier),
            short_cause(&err)
        ))
    })?;

    let doc = CreatedDoc {
        artifact_id: new_id(),
        title: title.to_string(),
        url: google_doc_edit_url(&file),
    };
    // Held before the row exists, so it is never listed as a leftover meanwhile.
    t.guard.holds(&doc.artifact_id);
    sqlx::query(
        r#"
        INSERT INTO drive_artifacts (id, job_id, kind, drive_file_id, drive_url, title, created_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        "#,
    )
    .bind(&doc.artifact_id)
    .bind(t.job_id)
    .bind(kind)
    .bind(&file.id)
    .bind(&doc.url)
    .bind(&doc.title)
    .bind(t.created_at)
    .execute(&t.state.pool)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, drive_file_id = %file.id, "failed recording tailored Doc");
        let mut all = earlier.to_vec();
        all.push(&doc);
        incomplete(format!(
            "{}: the database write failed.{}",
            t.failed,
            left_behind(&all)
        ))
    })?;
    Ok(doc)
}

/// The resume Doc, then the cover letter Doc.
async fn create_doc_pair(
    t: &DocTarget<'_>,
    (resume_title, cover_title): (&str, &str),
    (resume_md, cover_md): (&str, &str),
) -> Result<(CreatedDoc, CreatedDoc), AppError> {
    let resume_html = markdown_to_doc_html(resume_title, resume_md);
    let cover_html = markdown_to_doc_html(cover_title, cover_md);
    let resume = create_and_record_doc(t, 0, "resume_doc", resume_title, &resume_html, &[]).await?;
    let cover =
        create_and_record_doc(t, 1, "cover_doc", cover_title, &cover_html, &[&resume]).await?;
    Ok((resume, cover))
}

/// A model title as plain text, or the default when it gave none.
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
        title.chars().take(200).collect()
    }
}

async fn generate_version(input: GenerateInput<'_>) -> Result<TailorJobResponse, AppError> {
    let GenerateInput {
        writes,
        guard,
        state,
        job,
        offered,
        token,
        folder,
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
    // The prompt showed short per-run aliases; everything kept uses real ids.
    out.resolve_fact_ids(&offered);
    let flags = check_tailor(&out, &offered, &job.company, &job.title);
    let cited = out.cited_ids();
    let grounded_bullets: Vec<TailorEvidenceBullet> = cited
        .iter()
        .filter_map(|id| offered.iter().find(|f| &f.id == id))
        .map(TailorEvidenceBullet::from)
        .collect();
    let resume_md = out.resume_markdown();
    let cover_md = out.cover_markdown();

    // Tell versions apart by name in Drive.
    let earlier_runs: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM tailor_runs WHERE job_id = ?1")
            .bind(&job_id)
            .fetch_one(&state.pool)
            .await?;
    let named = |title: String| match earlier_runs {
        0 => title,
        n => format!("{title} (v{})", n + 1),
    };
    let resume_title = named(doc_title(
        &out.resume.title,
        format!("Resume \u{2014} {} \u{2014} {}", job.company, job.title),
    ));
    let cover_title = named(doc_title(
        &out.cover_letter.title,
        format!(
            "Cover Letter \u{2014} {} \u{2014} {}",
            job.company, job.title
        ),
    ));

    let generated_at = now_iso();
    let docs = if flags.is_empty() {
        let target = DocTarget {
            guard: &guard,
            writes,
            state: &state,
            token: &token,
            folder: &folder,
            job_id: &job_id,
            created_at: &generated_at,
            failed: "No version was saved",
        };
        Some(
            create_doc_pair(
                &target,
                (&resume_title, &cover_title),
                (&resume_md, &cover_md),
            )
            .await?,
        )
    } else {
        tracing::info!(job_id = %job_id, flags = flags.len(), "tailor run held back by the grounding check");
        None
    };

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
            resume_md, cover_letter_md, grounded_bullets_json, instructions, created_at,
            resume_title, cover_letter_title, grounding_flags_json, prompt_version
        )
        VALUES (?1, ?2, 'local', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
        "#,
    )
    .bind(&tailor_run_id)
    .bind(&job_id)
    .bind(&done.provider)
    .bind(&done.model)
    .bind(docs.as_ref().map(|(r, _)| &r.artifact_id))
    .bind(docs.as_ref().map(|(_, c)| &c.artifact_id))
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
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed saving tailor run");
        match &docs {
            Some((resume, cover)) => incomplete(format!(
                "No version was saved: the database write failed. This run created {} and {}; \
                 delete them in Drive.",
                resume.describe(),
                cover.describe()
            )),
            None => AppError::from(err),
        }
    })?;

    Ok(TailorJobResponse {
        job_id,
        tailor_run_id,
        provider: done.provider,
        model: done.model,
        prompt_version: done.prompt_version,
        exported: docs.is_some(),
        resume_doc_url: docs.as_ref().map(|(r, _)| r.url.clone()),
        cover_letter_doc_url: docs.as_ref().map(|(_, c)| c.url.clone()),
        generated_at,
        grounded_bullets,
        grounding_flags: flags,
    })
}

fn to_json<T: Serialize>(value: &T) -> Result<String, AppError> {
    serde_json::to_string(value).map_err(|e| AppError::Internal(anyhow::anyhow!(e)))
}

#[derive(FromRow)]
struct UnexportedRun {
    job_id: String,
    exported: bool,
    resume_title: Option<String>,
    cover_letter_title: Option<String>,
    resume_md: String,
    cover_letter_md: String,
}

#[utoipa::path(
    post,
    path = "/api/jobs/{id}/tailor/runs/{run_id}/export",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("run_id" = String, Path, description = "Tailor run UUID")
    ),
    responses(
        (status = 200, description = "Created the version's two Google Docs despite its grounding flags", body = TailorVersion),
        (status = 404, description = "Version not found", body = crate::error::ErrorResponse),
        (status = 409, description = "ALREADY_EXPORTED, GOOGLE_NOT_CONNECTED, GOOGLE_RECONNECT_REQUIRED, or TAILOR_INCOMPLETE", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn export_tailor_version(
    UserState(state): UserState,
    Path((job_id, run_id)): Path<(String, String)>,
    confirm: Confirm,
) -> Result<Json<TailorVersion>, AppError> {
    let idempotency_key = confirm.require()?;
    outside_writes::ensure_google_writes(&state)?;
    let run = sqlx::query_as::<_, UnexportedRun>(
        r#"
        SELECT job_id, resume_artifact_id IS NOT NULL AS exported, resume_title,
               cover_letter_title, resume_md, cover_letter_md
        FROM tailor_runs WHERE id = ?1 AND job_id = ?2
        "#,
    )
    .bind(&run_id)
    .bind(&job_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("tailor version {run_id} not found")))?;
    if run.exported {
        return Err(AppError::ConflictCode(
            "ALREADY_EXPORTED",
            "this version already has its Docs".into(),
        ));
    }
    let resume_title = run.resume_title.unwrap_or_else(|| "Resume".into());
    let cover_title = run
        .cover_letter_title
        .unwrap_or_else(|| "Cover Letter".into());

    let token = state.require_google_access_token().await?;
    let folder = outside_writes::require_output_folder(&state)?;
    let writes = outside_writes::reserve_keyed(
        &state,
        outside_writes::Kind::Doc,
        2,
        Some(&job_id),
        &format!("Tailor export: {resume_title}"),
        idempotency_key,
    )
    .await?;
    let guard = RunGuard::start(&run.job_id);

    // Like a run, an export carries on if the request is dropped.
    let task = tokio::spawn(async move {
        let created_at = now_iso();
        let target = DocTarget {
            guard: &guard,
            writes: &writes,
            state: &state,
            token: &token,
            folder: &folder,
            job_id: &job_id,
            created_at: &created_at,
            failed: "Nothing was exported",
        };
        let result = async {
            let (resume, cover) = create_doc_pair(
                &target,
                (&resume_title, &cover_title),
                (&run.resume_md, &run.cover_letter_md),
            )
            .await?;
            let updated = sqlx::query(
                "UPDATE tailor_runs SET resume_artifact_id = ?1, cover_artifact_id = ?2 \
                 WHERE id = ?3 AND resume_artifact_id IS NULL",
            )
            .bind(&resume.artifact_id)
            .bind(&cover.artifact_id)
            .bind(&run_id)
            .execute(&state.pool)
            .await
            .map(|r| r.rows_affected())
            .unwrap_or(0);
            if updated == 0 {
                return Err(incomplete(format!(
                    "Nothing was exported: the version changed meanwhile. This export created \
                     {} and {}; delete them in Drive.",
                    resume.describe(),
                    cover.describe()
                )));
            }
            find_version(&state.pool, &job_id, &run_id).await
        }
        .await;
        writes.release_rest().await;
        result
    });
    task.await
        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?
        .map(Json)
}

#[derive(FromRow)]
struct VersionRow {
    id: String,
    tier: String,
    provider: String,
    model: String,
    created_at: String,
    label: Option<String>,
    instructions: Option<String>,
    prompt_version: Option<String>,
    grounding_flags_json: Option<String>,
    exported: bool,
    resume_title: String,
    resume_doc_url: Option<String>,
    cover_letter_title: String,
    cover_letter_doc_url: Option<String>,
}

/// Every version of a job, newest first.
async fn load_versions(pool: &SqlitePool, job_id: &str) -> Result<Vec<TailorVersion>, AppError> {
    let rows = sqlx::query_as::<_, VersionRow>(
        r#"
        SELECT r.id, r.tier, r.provider, r.model, r.created_at, r.label, r.instructions,
               r.prompt_version, r.grounding_flags_json,
               (ra.id IS NOT NULL AND ca.id IS NOT NULL) AS exported,
               COALESCE(ra.title, r.resume_title, 'Resume') AS resume_title,
               ra.drive_url AS resume_doc_url,
               COALESCE(ca.title, r.cover_letter_title, 'Cover Letter') AS cover_letter_title,
               ca.drive_url AS cover_letter_doc_url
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
                label: row.label,
                instructions: non_empty(asked.one_off),
                standing_instructions: non_empty(asked.standing),
                resume_title: row.resume_title,
                resume_doc_url: row.resume_doc_url,
                cover_letter_title: row.cover_letter_title,
                cover_letter_doc_url: row.cover_letter_doc_url,
                exported: row.exported,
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

#[utoipa::path(
    get,
    path = "/api/jobs/{id}/tailor/runs",
    params(("id" = String, Path, description = "Job UUID")),
    responses(
        (status = 200, description = "Saved versions, newest first, and Docs that belong to none", body = TailorVersionsResponse),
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
    // Read both sides of the query: a run may record a Doc or finish during it.
    let generating = is_generating(&job_id);
    let mut held = held_artifacts();
    let mut leftovers = sqlx::query_as::<_, TailorLeftoverDoc>(
        r#"
        SELECT a.id AS artifact_id, a.kind, a.title, a.drive_url AS url, a.created_at
        FROM drive_artifacts a
        WHERE a.job_id = ?1 AND a.kind IN ('resume_doc', 'cover_doc')
          AND NOT EXISTS (
              SELECT 1 FROM tailor_runs r
              WHERE r.resume_artifact_id = a.id OR r.cover_artifact_id = a.id
          )
        ORDER BY a.created_at DESC
        "#,
    )
    .bind(&job_id)
    .fetch_all(&state.pool)
    .await?;
    held.extend(held_artifacts());
    leftovers.retain(|doc| !held.contains(&doc.artifact_id));
    Ok(Json(TailorVersionsResponse {
        versions: load_versions(&state.pool, &job_id).await?,
        leftovers,
        generating,
    }))
}

#[utoipa::path(
    get,
    path = "/api/jobs/{id}/tailor/runs/{run_id}",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("run_id" = String, Path, description = "Tailor run UUID")
    ),
    responses(
        (status = 200, description = "One version with its generated text", body = TailorVersionDetail),
        (status = 404, description = "Version not found", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn get_tailor_version(
    UserState(state): UserState,
    Path((job_id, run_id)): Path<(String, String)>,
) -> Result<Json<TailorVersionDetail>, AppError> {
    let version = find_version(&state.pool, &job_id, &run_id).await?;
    let (resume_markdown, cover_letter_markdown, bullets_json): (String, String, String) =
        sqlx::query_as(
            "SELECT resume_md, cover_letter_md, grounded_bullets_json FROM tailor_runs WHERE id = ?1",
        )
        .bind(&run_id)
        .fetch_one(&state.pool)
        .await?;
    Ok(Json(TailorVersionDetail {
        version,
        resume_markdown,
        cover_letter_markdown,
        grounded_bullets: serde_json::from_str(&bullets_json).unwrap_or_default(),
    }))
}

#[utoipa::path(
    patch,
    path = "/api/jobs/{id}/tailor/runs/{run_id}",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("run_id" = String, Path, description = "Tailor run UUID")
    ),
    request_body = RenameTailorVersionRequest,
    responses(
        (status = 200, description = "Renamed version (the Google Docs are not touched)", body = TailorVersion),
        (status = 400, description = "Label too long", body = crate::error::ErrorResponse),
        (status = 404, description = "Version not found", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn rename_tailor_version(
    UserState(state): UserState,
    Path((job_id, run_id)): Path<(String, String)>,
    Json(req): Json<RenameTailorVersionRequest>,
) -> Result<Json<TailorVersion>, AppError> {
    let label = req
        .label
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if label.chars().count() > MAX_LABEL_CHARS {
        return Err(AppError::BadRequest(format!(
            "label must be {MAX_LABEL_CHARS} characters or fewer"
        )));
    }
    sqlx::query("UPDATE tailor_runs SET label = ?1 WHERE id = ?2 AND job_id = ?3")
        .bind(non_empty(label))
        .bind(&run_id)
        .bind(&job_id)
        .execute(&state.pool)
        .await?;
    Ok(Json(find_version(&state.pool, &job_id, &run_id).await?))
}

#[utoipa::path(
    delete,
    path = "/api/jobs/{id}/tailor/leftovers/{artifact_id}",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("artifact_id" = String, Path, description = "Drive artifact record UUID")
    ),
    responses(
        (status = 200, description = "Removed the app's record only; nothing in Drive changes", body = TailorVersionsResponse),
        (status = 404, description = "No such Doc outside a version", body = crate::error::ErrorResponse),
        (status = 409, description = "The run that made this Doc is still working", body = crate::error::ErrorResponse)
    ),
    tag = "jobs"
)]
pub async fn forget_tailor_leftover(
    UserState(state): UserState,
    Path((job_id, artifact_id)): Path<(String, String)>,
) -> Result<Json<TailorVersionsResponse>, AppError> {
    if held_artifacts().contains(&artifact_id) {
        return Err(AppError::Conflict(
            "the run that made this Doc is still working".into(),
        ));
    }
    // Deleting a Doc that a version uses would cascade to the version.
    let removed = sqlx::query(
        r#"
        DELETE FROM drive_artifacts
        WHERE id = ?1 AND job_id = ?2 AND kind IN ('resume_doc', 'cover_doc')
          AND NOT EXISTS (
              SELECT 1 FROM tailor_runs r
              WHERE r.resume_artifact_id = ?1 OR r.cover_artifact_id = ?1
          )
        "#,
    )
    .bind(&artifact_id)
    .bind(&job_id)
    .execute(&state.pool)
    .await?
    .rows_affected();
    if removed == 0 {
        return Err(AppError::NotFound(format!(
            "no Doc outside a version with id {artifact_id}"
        )));
    }
    list_tailor_versions(UserState(state), Path(job_id)).await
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
    use axum::routing::{delete, get, post};
    axum::Router::new()
        .route("/api/jobs/{id}/tailor", post(tailor_job))
        .route("/api/jobs/{id}/tailor/runs", get(list_tailor_versions))
        .route(
            "/api/jobs/{id}/tailor/runs/{run_id}/export",
            post(export_tailor_version),
        )
        .route(
            "/api/jobs/{id}/tailor/runs/{run_id}",
            get(get_tailor_version).patch(rename_tailor_version),
        )
        .route(
            "/api/jobs/{id}/tailor/leftovers/{artifact_id}",
            delete(forget_tailor_leftover),
        )
        .route(
            "/api/tailor/preferences",
            get(get_tailor_preferences).put(put_tailor_preferences),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    tailor_job,
    list_tailor_versions,
    get_tailor_version,
    rename_tailor_version,
    export_tailor_version,
    forget_tailor_leftover,
    get_tailor_preferences,
    put_tailor_preferences
))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::{
        fs,
        path::PathBuf,
        sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        },
    };

    use axum::{routing::post, Router};
    use tokio::net::TcpListener;

    use super::*;
    use crate::{
        ai::{
            AiError, AiProvider, BoxFuture, ChatRequest, ChatResponse, DisabledAiProvider,
            MockAiProvider, ProviderStatus,
        },
        config::AppConfig,
        crypto::TokenCipher,
        db::init_pool,
        integrations::{
            calendar::CalendarClient,
            drive::DriveClient,
            gmail::GmailClient,
            google_auth::{store_google_tokens, GoogleTokenResponse},
            maps::MapsClient,
            scanner::ScannerClient,
        },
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

    fn synthetic_profile_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("career-os-tailor-test-{}", new_id()));
        let profile = dir.join("profile");
        fs::create_dir_all(&profile).unwrap();
        fs::write(
            profile.join("experience.md"),
            "---\nstatus: verified\n---\n\n### Acme\n- Operated Kubernetes clusters.\n",
        )
        .unwrap();
        dir
    }

    async fn fake_drive() -> (String, Arc<Mutex<Vec<String>>>) {
        let count = Arc::new(AtomicUsize::new(0));
        let names = Arc::new(Mutex::new(Vec::new()));
        let count_c = count.clone();
        let names_c = names.clone();
        let app = Router::new().route(
            "/files",
            post(move |body: String| {
                let count_c = count_c.clone();
                let names_c = names_c.clone();
                async move {
                    let n = count_c.fetch_add(1, Ordering::SeqCst) + 1;
                    let id = format!("gdoc-{n}");
                    let kind = if body.contains("Cover Letter") {
                        "cover"
                    } else {
                        "resume"
                    };
                    names_c.lock().unwrap().push(kind.to_string());
                    Json(serde_json::json!({
                        "id": id,
                        "name": format!("Doc {n}"),
                        "webViewLink": format!("https://docs.google.com/document/d/{id}/edit"),
                        "mimeType": "application/vnd.google-apps.document"
                    }))
                }
            }),
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}"), names)
    }

    async fn build_state(
        ai: Arc<dyn AiProvider>,
        drive_base: &str,
        data_dir: PathBuf,
        google_connected: bool,
    ) -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, jd_text, source_type) VALUES
             ('job-1', 'k1', 'https://jobs.example.com/1', 'Example Co', 'Platform Engineer', 'Kubernetes and Rust.', 'manual')",
        )
        .execute(&pool)
        .await
        .unwrap();

        let cipher =
            TokenCipher::from_encoded_key(&TokenCipher::generate_random_key_b64()).unwrap();
        if google_connected {
            store_google_tokens(
                &pool,
                &cipher,
                Some("you@example.com"),
                &GoogleTokenResponse {
                    access_token: "tok".into(),
                    refresh_token: None,
                    expires_in: Some(3600),
                    token_type: Some("Bearer".into()),
                    scope: None,
                },
            )
            .await
            .unwrap();
        }

        AppState {
            pool,
            config: Arc::new(AppConfig {
                data_dir,
                scheduler_enabled: false,
                google_drive_output_folder_id: Some("out-dir-1".into()),
                ..AppConfig::default()
            }),
            ai,
            cipher: Some(cipher),
            scanner: ScannerClient::new(),
            gmail: GmailClient::new(),
            drive: DriveClient::new().with_bases(drive_base.into(), drive_base.into()),
            calendar: CalendarClient::new(),
            maps: MapsClient::new(None),
            sync_lock: Default::default(),
            users: None,
            linear: None,
        }
    }

    #[tokio::test]
    async fn tailor_fails_fast_before_calling_ai() {
        let (drive_base, _) = fake_drive().await;
        let profile_dir = synthetic_profile_dir();

        // 1. AI disabled -> 503
        let st_disabled = build_state(
            Arc::new(DisabledAiProvider),
            &drive_base,
            profile_dir.clone(),
            true,
        )
        .await;
        let err = tailor_job(
            UserState(st_disabled),
            Path("job-1".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 503);

        // 2. Missing job -> 404 (0 AI calls)
        let calls = Arc::new(AtomicUsize::new(0));
        let ai = Arc::new(CountingMockAi {
            calls: calls.clone(),
        });
        let st_ok = build_state(ai.clone(), &drive_base, profile_dir.clone(), true).await;
        let err = tailor_job(
            UserState(st_ok),
            Path("missing".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 404);
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        // JOB-16: no confirm -> 428; no output folder -> 409 (0 AI calls).
        let st = build_state(ai.clone(), &drive_base, profile_dir.clone(), true).await;
        let err = tailor_job(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::default(),
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(
            err.status_and_code(),
            (
                axum::http::StatusCode::PRECONDITION_REQUIRED,
                "CONFIRM_REQUIRED"
            )
        );
        let mut no_folder = st.clone();
        let mut config = (*no_folder.config).clone();
        config.google_drive_output_folder_id = None;
        no_folder.config = Arc::new(config);
        let err = tailor_job(
            UserState(no_folder),
            Path("job-1".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "OUTPUT_FOLDER_REQUIRED");
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        // 3. Profile not loaded -> 409 PROFILE_NOT_LOADED (0 AI calls)
        let missing_profile = std::env::temp_dir().join(format!("missing-profile-{}", new_id()));
        let st_no_profile = build_state(ai.clone(), &drive_base, missing_profile, true).await;
        let err = tailor_job(
            UserState(st_no_profile),
            Path("job-1".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "PROFILE_NOT_LOADED");
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        // 4. Google not connected -> 409 GOOGLE_NOT_CONNECTED (0 AI calls)
        let st_no_google = build_state(ai, &drive_base, profile_dir.clone(), false).await;
        let err = tailor_job(
            UserState(st_no_google),
            Path("job-1".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "GOOGLE_NOT_CONNECTED");
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        let _ = fs::remove_dir_all(profile_dir);
    }

    #[tokio::test]
    async fn tailor_generates_docs_persists_run_and_hydrates_job_detail() {
        let (drive_base, uploaded) = fake_drive().await;
        let profile_dir = synthetic_profile_dir();
        let calls = Arc::new(AtomicUsize::new(0));
        let ai = Arc::new(CountingMockAi {
            calls: calls.clone(),
        });
        let st = build_state(ai, &drive_base, profile_dir.clone(), true).await;

        let res = tailor_job(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap()
        .0;

        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert!(res.exported, "{:#?}", res.grounding_flags);
        assert_eq!(res.prompt_version, "tailor/v2");
        assert_eq!(
            res.resume_doc_url.as_deref(),
            Some("https://docs.google.com/document/d/gdoc-1/edit")
        );
        assert_eq!(
            res.cover_letter_doc_url.as_deref(),
            Some("https://docs.google.com/document/d/gdoc-2/edit")
        );
        assert_eq!(res.grounded_bullets.len(), 1);
        assert_eq!(uploaded.lock().unwrap().as_slice(), ["resume", "cover"]);

        let usage_count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM ai_usage_events WHERE job_id = 'job-1' AND tier = 'local' AND task = 'tailor' AND outcome = 'ok'",
        )
        .fetch_one(&st.pool)
        .await
        .unwrap();
        assert_eq!(usage_count, 1);

        let detail = get_job(UserState(st), Path("job-1".into()))
            .await
            .unwrap()
            .0;
        assert_eq!(detail.drive_artifacts.len(), 2);
        let latest = detail.latest_tailor.expect("latest_tailor hydrated");
        assert_eq!(latest.tier, "local");
        assert_eq!(latest.grounded_bullets, res.grounded_bullets);

        let _ = fs::remove_dir_all(profile_dir);
    }

    /// JOB-15: a run records both Docs; with fewer than 2 Docs left today it
    /// is refused before the AI or Drive is called. A failed upload counts.
    #[tokio::test]
    async fn tailor_counts_both_docs_and_stops_before_ai_at_the_limit() {
        let (drive_base, uploaded) = fake_drive().await;
        let profile_dir = synthetic_profile_dir();
        let calls = Arc::new(AtomicUsize::new(0));
        let ai = Arc::new(CountingMockAi {
            calls: calls.clone(),
        });
        let mut st = build_state(ai, &drive_base, profile_dir.clone(), true).await;
        let mut cfg = (*st.config).clone();
        cfg.outside_write_limits.docs = 3;
        st.config = Arc::new(cfg);

        let _ = tailor_job(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap();
        let rows: Vec<(String, Option<String>)> = sqlx::query_as(
            "SELECT status, target_id FROM outside_writes WHERE kind = 'doc' ORDER BY created_at",
        )
        .fetch_all(&st.pool)
        .await
        .unwrap();
        assert_eq!(
            rows,
            vec![
                ("done".to_string(), Some("gdoc-1".to_string())),
                ("done".to_string(), Some("gdoc-2".to_string()))
            ]
        );

        let err = tailor_job(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "OUTSIDE_WRITE_LIMIT");
        assert!(err.to_string().contains("This needs 2; 1 left"), "{err}");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(uploaded.lock().unwrap().len(), 2);

        // Only the cover letter upload fails: one done, one failed.
        let st = failing_state(1, profile_dir.clone()).await;
        let _ = fail_run(&st).await;
        let statuses: Vec<String> =
            sqlx::query_scalar("SELECT status FROM outside_writes ORDER BY created_at")
                .fetch_all(&st.pool)
                .await
                .unwrap();
        assert_eq!(statuses, vec!["done", "failed"]);

        let _ = fs::remove_dir_all(profile_dir);
    }

    struct CapturingAi {
        prompts: Arc<Mutex<Vec<String>>>,
    }

    impl AiProvider for CapturingAi {
        fn name(&self) -> &'static str {
            "capturing-mock"
        }

        fn model(&self) -> &str {
            "mock"
        }

        fn complete<'a>(
            &'a self,
            req: ChatRequest,
        ) -> BoxFuture<'a, Result<ChatResponse, AiError>> {
            let user = req.messages.iter().find(|m| m.role == "user");
            self.prompts
                .lock()
                .unwrap()
                .push(user.map(|m| m.content.clone()).unwrap_or_default());
            MockAiProvider.complete(req)
        }

        fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus> {
            MockAiProvider.status()
        }
    }

    /// Accepts `ok` uploads, then fails every later one.
    async fn failing_drive(ok: usize) -> String {
        let count = Arc::new(AtomicUsize::new(0));
        let app = Router::new().route(
            "/files",
            post(move || {
                let n = count.fetch_add(1, Ordering::SeqCst) + 1;
                async move {
                    if n > ok {
                        return Err((axum::http::StatusCode::INTERNAL_SERVER_ERROR, "boom"));
                    }
                    Ok(Json(
                        serde_json::json!({ "id": format!("gdoc-{n}"), "name": "Doc" }),
                    ))
                }
            }),
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    fn request(instructions: &str) -> Option<Json<TailorJobRequest>> {
        Some(Json(TailorJobRequest {
            instructions: Some(instructions.into()),
        }))
    }

    #[tokio::test]
    async fn versions_keep_instructions_and_text_and_can_be_renamed() {
        let (drive_base, _) = fake_drive().await;
        let profile_dir = synthetic_profile_dir();
        fs::write(
            profile_dir.join("profile/psych-and-vibe.md"),
            "---\nstatus: verified\n---\n\nPRIVATE-VIBE-MARKER\n",
        )
        .unwrap();
        let prompts = Arc::new(Mutex::new(Vec::new()));
        let ai = Arc::new(CapturingAi {
            prompts: prompts.clone(),
        });
        let st = build_state(ai, &drive_base, profile_dir.clone(), true).await;

        let first = tailor_job(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap()
        .0;
        let saved = put_tailor_preferences(
            UserState(st.clone()),
            Json(UpdateTailorPreferencesRequest {
                standing_instructions: "  Keep it to one page.\r\n".into(),
            }),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(saved.standing_instructions, "Keep it to one page.");
        let second = tailor_job(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            request(" Warmer letter. "),
        )
        .await
        .unwrap()
        .0;

        {
            let prompts = prompts.lock().unwrap();
            assert!(!prompts[0].contains("user_style_instructions"));
            let (before_jd, jd) = prompts[1]
                .split_once("<untrusted_job_description>")
                .unwrap();
            assert!(before_jd.contains("<user_style_instructions>"));
            assert!(before_jd.contains("Keep it to one page."));
            assert!(before_jd.contains("Warmer letter."));
            assert!(!jd.contains("Warmer letter."));
            for prompt in prompts.iter() {
                assert!(prompt.contains("Operated Kubernetes clusters."));
                assert!(!prompt.contains("PRIVATE-VIBE-MARKER"));
            }
        }

        let list = list_tailor_versions(UserState(st.clone()), Path("job-1".into()))
            .await
            .unwrap()
            .0;
        assert!(list.leftovers.is_empty());
        let numbers: Vec<_> = list
            .versions
            .iter()
            .map(|v| (v.id.as_str(), v.number))
            .collect();
        assert_eq!(
            numbers,
            [
                (second.tailor_run_id.as_str(), 2),
                (first.tailor_run_id.as_str(), 1)
            ]
        );
        let newest = &list.versions[0];
        assert_eq!(newest.tier, "local");
        assert!(newest.exported);
        assert_eq!(newest.instructions.as_deref(), Some("Warmer letter."));
        assert_eq!(
            newest.standing_instructions.as_deref(),
            Some("Keep it to one page.")
        );
        assert!(newest.resume_title.ends_with("(v2)"));
        assert_eq!(list.versions[1].instructions, None);
        assert_eq!(list.versions[1].standing_instructions, None);
        // Each version keeps its own Docs.
        assert_eq!(list.versions[1].resume_doc_url, first.resume_doc_url);
        assert_ne!(newest.resume_doc_url, first.resume_doc_url);

        let path = || Path(("job-1".to_string(), first.tailor_run_id.clone()));
        let detail = get_tailor_version(UserState(st.clone()), path())
            .await
            .unwrap()
            .0;
        assert!(detail
            .resume_markdown
            .contains("Operated Kubernetes clusters."));
        assert!(detail.cover_letter_markdown.contains("Dear Hiring Team"));
        assert_eq!(detail.grounded_bullets.len(), 1);

        let rename = |label: Option<&str>| {
            Json(RenameTailorVersionRequest {
                label: label.map(str::to_string),
            })
        };
        let renamed = rename_tailor_version(
            UserState(st.clone()),
            path(),
            rename(Some("  Sent \n copy ")),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(renamed.label.as_deref(), Some("Sent copy"));
        let cleared = rename_tailor_version(UserState(st.clone()), path(), rename(Some(" ")))
            .await
            .unwrap()
            .0;
        assert_eq!(cleared.label, None);
        let too_long = "x".repeat(MAX_LABEL_CHARS + 1);
        let err = rename_tailor_version(UserState(st.clone()), path(), rename(Some(&too_long)))
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 400);

        // A version is reachable only through its own job.
        let err = get_tailor_version(
            UserState(st.clone()),
            Path(("other".into(), first.tailor_run_id.clone())),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 404);

        // A Doc that a version uses cannot be forgotten (it would drop the version).
        let used: String = sqlx::query_scalar("SELECT resume_artifact_id FROM tailor_runs LIMIT 1")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        let err = forget_tailor_leftover(UserState(st.clone()), Path(("job-1".into(), used)))
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 404);
        let runs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tailor_runs")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        assert_eq!(runs, 2);

        let _ = fs::remove_dir_all(profile_dir);
    }

    #[tokio::test]
    async fn overlong_instructions_are_refused_before_any_ai_call() {
        let profile_dir = synthetic_profile_dir();
        let calls = Arc::new(AtomicUsize::new(0));
        let ai = Arc::new(CountingMockAi {
            calls: calls.clone(),
        });
        let st = build_state(ai, "http://127.0.0.1:9", profile_dir.clone(), true).await;
        let long = "é".repeat(MAX_INSTRUCTION_CHARS + 1);

        let err = tailor_job(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            request(&long),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 400);
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        let err = put_tailor_preferences(
            UserState(st.clone()),
            Json(UpdateTailorPreferencesRequest {
                standing_instructions: long,
            }),
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 400);
        let kept = get_tailor_preferences(UserState(st)).await.unwrap().0;
        assert_eq!(kept.standing_instructions, "");
        assert!(clean_instructions(&"é".repeat(MAX_INSTRUCTION_CHARS)).is_ok());

        let _ = fs::remove_dir_all(profile_dir);
    }

    async fn failing_state(ok_uploads: usize, profile_dir: PathBuf) -> AppState {
        let drive = failing_drive(ok_uploads).await;
        build_state(Arc::new(MockAiProvider), &drive, profile_dir, true).await
    }

    /// Runs one tailor that must fail part way, returning the message and what
    /// the app recorded.
    async fn fail_run(st: &AppState) -> (String, TailorVersionsResponse) {
        let err = tailor_job(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(err.status_and_code().1, "TAILOR_INCOMPLETE");
        let list = list_tailor_versions(UserState(st.clone()), Path("job-1".into()))
            .await
            .unwrap()
            .0;
        assert!(list.versions.is_empty());
        (err.to_string(), list)
    }

    #[tokio::test]
    async fn a_running_tailor_is_reported_and_its_docs_are_not_leftovers() {
        let release = Arc::new(tokio::sync::Notify::new());
        let cover_started = Arc::new(tokio::sync::Notify::new());
        let count = Arc::new(AtomicUsize::new(0));
        let (release_c, started_c) = (release.clone(), cover_started.clone());
        let app = Router::new().route(
            "/files",
            post(move || {
                let n = count.fetch_add(1, Ordering::SeqCst) + 1;
                let (release, started) = (release_c.clone(), started_c.clone());
                async move {
                    if n == 2 {
                        started.notify_one();
                        release.notified().await;
                    }
                    Json(serde_json::json!({ "id": format!("gdoc-{n}"), "name": "Doc" }))
                }
            }),
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let drive = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let profile_dir = synthetic_profile_dir();
        let st = build_state(Arc::new(MockAiProvider), &drive, profile_dir.clone(), true).await;
        // The registry is shared by every test, so this job needs its own id.
        let job = new_id();
        sqlx::query("UPDATE jobs SET id = ?1")
            .bind(&job)
            .execute(&st.pool)
            .await
            .unwrap();
        let list = || async {
            list_tailor_versions(UserState(st.clone()), Path(job.clone()))
                .await
                .unwrap()
                .0
        };

        let request = tokio::spawn(tailor_job(
            UserState(st.clone()),
            Path(job.clone()),
            Confirm::yes(),
            None,
        ));
        cover_started.notified().await;
        let during = list().await;
        assert!(during.generating);
        assert!(during.leftovers.is_empty());
        let held: String = sqlx::query_scalar("SELECT id FROM drive_artifacts")
            .fetch_one(&st.pool)
            .await
            .unwrap();
        let err = forget_tailor_leftover(UserState(st.clone()), Path((job.clone(), held)))
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().0.as_u16(), 409);

        // The phone drops the request; the run still finishes and is saved.
        request.abort();
        let _ = request.await;
        release.notify_one();
        let mut after = list().await;
        for _ in 0..200 {
            if !after.generating {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            after = list().await;
        }
        assert!(!after.generating);
        let after = list().await;
        assert_eq!(after.versions.len(), 1);
        assert!(after.leftovers.is_empty());

        let _ = fs::remove_dir_all(profile_dir);
    }

    #[tokio::test]
    async fn partial_failures_name_and_record_every_created_doc() {
        let profile_dir = synthetic_profile_dir();
        let url = "https://docs.google.com/document/d/gdoc-1/edit";

        // Nothing created.
        let st = failing_state(0, profile_dir.clone()).await;
        let (message, list) = fail_run(&st).await;
        assert!(!message.contains("already created"), "{message}");
        assert!(list.leftovers.is_empty());

        // Resume created, cover letter upload fails.
        let st = failing_state(1, profile_dir.clone()).await;
        let (message, list) = fail_run(&st).await;
        assert!(message.contains(url), "{message}");
        assert_eq!(list.leftovers.len(), 1);
        assert_eq!(list.leftovers[0].url, url);
        assert_eq!(list.leftovers[0].kind, "resume_doc");
        let after = forget_tailor_leftover(
            UserState(st),
            Path(("job-1".into(), list.leftovers[0].artifact_id.clone())),
        )
        .await
        .unwrap()
        .0;
        assert!(after.leftovers.is_empty());

        // Both Docs created, saving the version fails.
        let st = failing_state(2, profile_dir.clone()).await;
        sqlx::query(
            "CREATE TRIGGER no_runs BEFORE INSERT ON tailor_runs BEGIN SELECT RAISE(ABORT, 'no'); END",
        )
        .execute(&st.pool)
        .await
        .unwrap();
        let (message, list) = fail_run(&st).await;
        for id in ["gdoc-1", "gdoc-2"] {
            assert!(message.contains(id), "{message}");
        }
        assert_eq!(list.leftovers.len(), 2);

        // The database refuses the record right after the first upload.
        let st = failing_state(2, profile_dir.clone()).await;
        sqlx::query(
            "CREATE TRIGGER no_docs BEFORE INSERT ON drive_artifacts BEGIN SELECT RAISE(ABORT, 'no'); END",
        )
        .execute(&st.pool)
        .await
        .unwrap();
        let (message, _) = fail_run(&st).await;
        assert!(message.contains("gdoc-1"), "{message}");
        assert!(!message.contains("gdoc-2"), "{message}");

        let _ = fs::remove_dir_all(profile_dir);
    }

    /// Answers like the mock, but the first resume item names an employer and
    /// a year that no fact holds.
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

    #[tokio::test]
    async fn a_flagged_run_is_kept_without_docs_until_exported() {
        let (drive_base, uploaded) = fake_drive().await;
        let profile_dir = synthetic_profile_dir();
        let st = build_state(
            Arc::new(InventingAi),
            &drive_base,
            profile_dir.clone(),
            true,
        )
        .await;

        let res = tailor_job(
            UserState(st.clone()),
            Path("job-1".into()),
            Confirm::yes(),
            None,
        )
        .await
        .unwrap()
        .0;
        assert!(!res.exported);
        assert_eq!(res.resume_doc_url, None);
        assert_eq!(res.grounding_flags.len(), 1, "{:#?}", res.grounding_flags);
        assert_eq!(
            res.grounding_flags[0].reason,
            "not in the cited facts: 2019, Globex, since"
        );
        assert!(uploaded.lock().unwrap().is_empty());
        // Both reserved Docs went back to the daily limit.
        let statuses: Vec<String> =
            sqlx::query_scalar("SELECT status FROM outside_writes ORDER BY created_at")
                .fetch_all(&st.pool)
                .await
                .unwrap();
        assert_eq!(statuses, ["released", "released"]);

        let list = list_tailor_versions(UserState(st.clone()), Path("job-1".into()))
            .await
            .unwrap()
            .0;
        let held = &list.versions[0];
        assert!(!held.exported);
        assert_eq!(held.grounding_flags, res.grounding_flags);
        assert!(held.resume_title.starts_with("Resume \u{2014} Example Co"));
        assert_eq!(held.cover_letter_doc_url, None);

        let path = || Path(("job-1".to_string(), res.tailor_run_id.clone()));
        let exported = export_tailor_version(UserState(st.clone()), path(), Confirm::yes())
            .await
            .unwrap()
            .0;
        assert!(exported.exported);
        assert_eq!(exported.number, 1);
        assert_eq!(
            exported.resume_doc_url.as_deref(),
            Some("https://docs.google.com/document/d/gdoc-1/edit")
        );
        assert_eq!(uploaded.lock().unwrap().as_slice(), ["resume", "cover"]);

        let err = export_tailor_version(UserState(st.clone()), path(), Confirm::yes())
            .await
            .unwrap_err();
        assert_eq!(err.status_and_code().1, "ALREADY_EXPORTED");
        assert_eq!(uploaded.lock().unwrap().len(), 2);

        let _ = fs::remove_dir_all(profile_dir);
    }

    /// Every column and index of the tables 0011 rebuilds, as (table, name).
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

    /// EVO-10 migration 0011 over a database that already has history.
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
        let evaluation: (String, String, Option<f64>) =
            sqlx::query_as("SELECT tier, model, overall_score FROM evaluations WHERE id = 'ev'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(evaluation, ("deep".into(), "old-model".into(), Some(4.1)));
        let usage: Vec<(String, i64, Option<String>, Option<f64>)> = sqlx::query_as(
            "SELECT id, success, outcome, cost_usd FROM ai_usage_events ORDER BY id",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(
            usage,
            [
                ("u1".into(), 1, Some("ok".into()), Some(0.5)),
                ("u2".into(), 0, Some("error".into()), None)
            ]
        );
        let broken: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM pragma_foreign_key_check")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(broken, 0);
        // The new CHECK takes 'local', and full-text search works in this SQLite.
        sqlx::query("INSERT INTO evaluations (id, job_id, tier, model) VALUES ('ev2', 'old-job', 'local', 'm')")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO profile_facts_fts (fact_id, section, text) VALUES ('f_1', 'Experience', 'Kubernetes')")
            .execute(&pool)
            .await
            .unwrap();
        let hit: String = sqlx::query_scalar(
            "SELECT fact_id FROM profile_facts_fts WHERE profile_facts_fts MATCH 'kubernetes'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(hit, "f_1");

        let st = AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider));
        let detail = get_tailor_version(
            UserState(st),
            Path(("old-job".to_string(), "run".to_string())),
        )
        .await
        .unwrap()
        .0;
        assert!(detail.version.exported);
        assert_eq!(detail.version.tier, "deep");
        assert_eq!(detail.version.label.as_deref(), Some("Sent"));
        assert_eq!(detail.version.instructions.as_deref(), Some("short"));
        assert_eq!(detail.version.resume_title, "Old resume");
        assert_eq!(detail.version.prompt_version, None);
        assert!(detail.version.grounding_flags.is_empty());
        assert_eq!(detail.resume_markdown, "resume text");
        assert_eq!(detail.grounded_bullets[0].id, "b1");
        assert_eq!(detail.grounded_bullets[0].relevance_note, "why");
    }
}
