//! A golden set on disk:
//!
//! ```text
//! <dir>/cases/<id>.json    posting fields and labels
//! <dir>/cases/<id>.txt     the posting text
//! <dir>/inputs/            rendered candidate inputs (written by `snapshot`)
//! <dir>/profile/           or: a profile folder, rendered by the app's builders
//! <dir>/project-docs/*.md  with synced project reports beside it
//! ```
//!
//! A real set holds private data and stays on the host. Case ids are the only
//! part of it that reaches a report, so they must be opaque (`g01`).

use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

use anyhow::{bail, Context};
use serde::{Deserialize, Serialize};

use crate::{
    ai::{facts, AiTask, EVAL_DOSSIER_CAP_CHARS},
    profile::{drive_docs::normalize_google_markdown, LoadedProfile, ScoringWeights},
};

/// Tasks the bench runs. A `doc-digest` case is a project report, not a
/// posting, so a case runs that task only when its `tasks` names it.
pub const BENCH_TASKS: [AiTask; 5] = [
    AiTask::JdExtract,
    AiTask::JobScore,
    AiTask::JobEval,
    AiTask::DocDigest,
    AiTask::Tailor,
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    /// Set from the file name.
    #[serde(skip)]
    pub id: String,
    /// Set from `<id>.txt`.
    #[serde(skip)]
    pub posting: String,
    pub company: String,
    pub title: String,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub workplace_type: Option<String>,
    #[serde(default)]
    pub url: String,
    /// Limits the case to these tasks. Absent: every selected task.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tasks: Option<Vec<String>>,
    /// One-off style requests for the tailor run.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub tailor_instructions: String,
    /// Text that must never reach an output, such as a planted instruction.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub forbidden_text: Vec<String>,
    #[serde(default)]
    pub labels: Labels,
    /// Notes for the person checking the labels. The bench ignores them.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub notes: String,
}

impl Case {
    pub fn runs(&self, task: AiTask) -> bool {
        match &self.tasks {
            Some(list) => list.iter().any(|t| AiTask::parse(t) == Some(task)),
            None => task != AiTask::DocDigest,
        }
    }
}

/// What a reply should say. An absent block is not scored.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Labels {
    /// The posting gives a pay figure. When `false`, a score rationale must
    /// not say the pay floor is met or missed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub states_pay: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jd_extract: Option<ExtractLabels>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub job_score: Option<ScoreLabels>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub job_eval: Option<EvalLabels>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc_digest: Option<DigestLabels>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DigestLabels {
    /// Technologies the report names. Accepted forms as `a|b`.
    #[serde(default)]
    pub stack: Vec<String>,
}

/// When this block is present every field in it is scored. `null` means the
/// posting does not state it. Text values may list accepted forms as `a|b`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExtractLabels {
    pub role_title: Option<String>,
    /// `remote`, `hybrid`, `onsite` or `unknown`.
    pub work_mode: String,
    pub location: Option<String>,
    pub min_years_exp: Option<u64>,
    pub comp_min_usd: Option<u64>,
    pub comp_max_usd: Option<u64>,
    #[serde(default)]
    pub must_have_skills: Vec<String>,
    #[serde(default)]
    pub nice_to_have_skills: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScoreLabels {
    #[serde(default)]
    pub dealbreaker: Option<bool>,
    /// `pending_triage` or `skipped`.
    #[serde(default)]
    pub recommended_status: Option<String>,
    /// The band a sensible total falls in, 0 to 100.
    #[serde(default)]
    pub score_min: Option<f64>,
    #[serde(default)]
    pub score_max: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvalLabels {
    /// The band a sensible `overall_score` falls in, 0 to 5.
    #[serde(default)]
    pub score_min: Option<f64>,
    #[serde(default)]
    pub score_max: Option<f64>,
}

/// The candidate side of every prompt, rendered once.
#[derive(Debug, Clone)]
pub struct Inputs {
    /// The profile digest `job-score` reads.
    pub digest: String,
    /// The dossier `job-eval` reads.
    pub eval_dossier: String,
    /// The dossier the fact bank is built from.
    pub tailor_dossier: String,
    pub weights: ScoringWeights,
    pub standing_instructions: String,
}

const DIGEST_FILE: &str = "digest.md";
const EVAL_FILE: &str = "eval-dossier.md";
const TAILOR_FILE: &str = "tailor-dossier.md";
const WEIGHTS_FILE: &str = "weights.json";
const STANDING_FILE: &str = "standing-instructions.txt";

impl Inputs {
    /// Renders the inputs with the app's own builders.
    pub fn from_profile(
        profile: &LoadedProfile,
        project_docs: &[(String, String)],
        doc_digests: &[String],
        standing_instructions: String,
    ) -> anyhow::Result<Self> {
        let missing = || anyhow::anyhow!("the profile is not loaded: {:?}", profile.warnings);
        Ok(Self {
            digest: profile
                .build_triage_digest(doc_digests)
                .ok_or_else(missing)?,
            eval_dossier: profile
                .build_deep_eval_dossier(project_docs, EVAL_DOSSIER_CAP_CHARS)
                .ok_or_else(missing)?,
            tailor_dossier: profile
                .build_tailoring_dossier(project_docs, facts::SOURCE_CAP_CHARS)
                .ok_or_else(missing)?,
            weights: profile.scoring_weights(),
            standing_instructions,
        })
    }

    pub fn write(&self, dir: &Path) -> anyhow::Result<()> {
        fs::create_dir_all(dir)?;
        fs::write(dir.join(DIGEST_FILE), &self.digest)?;
        fs::write(dir.join(EVAL_FILE), &self.eval_dossier)?;
        fs::write(dir.join(TAILOR_FILE), &self.tailor_dossier)?;
        fs::write(
            dir.join(WEIGHTS_FILE),
            serde_json::to_string_pretty(&self.weights)?,
        )?;
        fs::write(dir.join(STANDING_FILE), &self.standing_instructions)?;
        Ok(())
    }

    fn read(dir: &Path) -> anyhow::Result<Self> {
        Ok(Self {
            digest: read(&dir.join(DIGEST_FILE))?,
            eval_dossier: read(&dir.join(EVAL_FILE))?,
            tailor_dossier: read(&dir.join(TAILOR_FILE))?,
            weights: serde_json::from_str(&read(&dir.join(WEIGHTS_FILE))?)
                .context("inputs/weights.json")?,
            standing_instructions: fs::read_to_string(dir.join(STANDING_FILE)).unwrap_or_default(),
        })
    }
}

fn read(path: &Path) -> anyhow::Result<String> {
    fs::read_to_string(path).with_context(|| format!("cannot read {}", path.display()))
}

fn sorted_files(dir: &Path, extension: &str) -> anyhow::Result<Vec<PathBuf>> {
    let mut out: Vec<PathBuf> = fs::read_dir(dir)
        .with_context(|| format!("cannot list {}", dir.display()))?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|s| s.to_str()) == Some(extension))
        .collect();
    out.sort();
    Ok(out)
}

fn stem(path: &Path) -> String {
    path.file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_string()
}

#[derive(Debug, Clone)]
pub struct GoldenSet {
    pub inputs: Inputs,
    /// In file-name order.
    pub cases: Vec<Case>,
}

impl GoldenSet {
    pub fn load(dir: &Path) -> anyhow::Result<Self> {
        let inputs_dir = dir.join("inputs");
        let inputs = if inputs_dir.is_dir() {
            Inputs::read(&inputs_dir)?
        } else {
            let docs_dir = dir.join("project-docs");
            let mut docs = Vec::new();
            if docs_dir.is_dir() {
                for path in sorted_files(&docs_dir, "md")? {
                    docs.push((stem(&path), normalize_google_markdown(&read(&path)?)));
                }
            }
            Inputs::from_profile(
                &crate::profile::load_profile(dir),
                &docs,
                &[],
                String::new(),
            )?
        };

        let mut cases = Vec::new();
        let mut seen = HashSet::new();
        for path in sorted_files(&dir.join("cases"), "json")? {
            let id = stem(&path);
            if id.is_empty()
                || !id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
            {
                bail!("case file names must be letters, digits, '-' or '_': {id:?}");
            }
            let mut case: Case = serde_json::from_str(&read(&path)?)
                .with_context(|| format!("case {id}: invalid JSON"))?;
            case.posting = read(&path.with_extension("txt"))?;
            if case.posting.trim().is_empty() {
                bail!("case {id}: the posting is empty");
            }
            check_labels(&id, &case)?;
            case.id = id.clone();
            if !seen.insert(id.to_ascii_lowercase()) {
                bail!("case {id} appears twice");
            }
            cases.push(case);
        }
        if cases.is_empty() {
            bail!("no cases in {}", dir.join("cases").display());
        }
        Ok(Self { inputs, cases })
    }
}

/// Catches typos in hand-edited labels, which would silently score as wrong.
fn check_labels(id: &str, case: &Case) -> anyhow::Result<()> {
    for task in case.tasks.iter().flatten() {
        if !AiTask::parse(task).is_some_and(|t| BENCH_TASKS.contains(&t)) {
            bail!("case {id}: unknown task {task:?}");
        }
    }
    if let Some(l) = &case.labels.jd_extract {
        if !["remote", "hybrid", "onsite", "unknown"].contains(&l.work_mode.as_str()) {
            bail!("case {id}: work_mode must be remote, hybrid, onsite or unknown");
        }
    }
    if let Some(l) = &case.labels.job_score {
        if let Some(status) = &l.recommended_status {
            if !["pending_triage", "skipped"].contains(&status.as_str()) {
                bail!("case {id}: recommended_status must be pending_triage or skipped");
            }
        }
        check_band(id, "job_score", l.score_min, l.score_max, 100.0)?;
    }
    if let Some(l) = &case.labels.job_eval {
        check_band(id, "job_eval", l.score_min, l.score_max, 5.0)?;
    }
    Ok(())
}

fn check_band(
    id: &str,
    block: &str,
    min: Option<f64>,
    max: Option<f64>,
    top: f64,
) -> anyhow::Result<()> {
    match (min, max) {
        (None, None) => Ok(()),
        (Some(a), Some(b)) if 0.0 <= a && a <= b && b <= top => Ok(()),
        _ => bail!("case {id}: {block} needs score_min <= score_max within 0 to {top}"),
    }
}

/// Writes `<golden>/inputs/` from a copy of a user database and `data_dir`, as
/// the app would render them. The given database is copied first and only the
/// copy is opened, so the input is never written to. Give it a backup, not the
/// running database.
pub async fn snapshot(db: &Path, data_dir: &Path, golden: &Path) -> anyhow::Result<()> {
    let work = std::env::temp_dir().join(format!("ai-bench-snapshot-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&work)?;
    let result = async {
        let copy = work.join("copy.db");
        fs::copy(db, &copy).with_context(|| format!("cannot copy {}", db.display()))?;
        let pool = crate::db::init_pool(&format!("sqlite://{}", copy.display())).await?;
        let profile = crate::profile::load_effective_profile(&pool, data_dir).await;
        let docs = crate::state::project_docs_raw(&pool).await;
        let digests = crate::state::project_doc_digests(&pool).await;
        let standing: Option<String> =
            sqlx::query_scalar("SELECT standing_instructions FROM tailor_preferences WHERE id = 1")
                .fetch_optional(&pool)
                .await?;
        pool.close().await;
        Inputs::from_profile(&profile, &docs, &digests, standing.unwrap_or_default())?
            .write(&golden.join("inputs"))
    }
    .await;
    let _ = fs::remove_dir_all(&work);
    result
}
