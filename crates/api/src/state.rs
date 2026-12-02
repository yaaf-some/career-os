use std::sync::Arc;

use sqlx::SqlitePool;

use crate::{
    ai::{
        job_score_user, job_score_vars, AiProvider, AiTask, JobScoreOutput, Outcome,
        ProjectDocDigest, Routed, TriageJobInput, TriageScoreItem, Wait, AI_DISABLED_MESSAGE,
    },
    config::AppConfig,
    crypto::TokenCipher,
    db::{new_id, now_iso},
    error::AppError,
    integrations::{
        caldav::CaldavClient,
        drive::DriveClient,
        gmail::GmailClient,
        google_auth::{get_valid_google_access_token, GoogleOAuthClient},
        scanner::ScannedJob,
    },
};

#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub config: Arc<AppConfig>,
    pub ai: Arc<dyn AiProvider>,
    pub cipher: Option<TokenCipher>,
    pub scanner: ScannerClientRef,
    pub gmail: GmailClient,
    pub drive: DriveClient,
    pub caldav: CaldavClient,
    /// Held while a Google sync runs so scheduled and manual syncs never overlap.
    pub sync_lock: Arc<tokio::sync::Mutex<()>>,
    /// Held while a CalDAV sync runs so scheduled and manual syncs never overlap.
    pub caldav_sync_lock: Arc<tokio::sync::Mutex<()>>,
}

/// Extractor yielding the application's single-user [`AppState`].
#[derive(Clone)]
pub struct UserState(pub AppState);

impl axum::extract::FromRequestParts<AppState> for UserState {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(
        _parts: &mut axum::http::request::Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        Ok(Self(state.clone()))
    }
}

pub type ScannerClientRef = crate::integrations::scanner::ScannerClient;

#[cfg(test)]
impl AppState {
    /// State with default integration clients and no Google. New
    /// tests should start here and override fields as needed.
    pub fn for_test(pool: SqlitePool, config: AppConfig, ai: Arc<dyn AiProvider>) -> Self {
        let caldav = CaldavClient::from_config(&config.caldav);
        Self {
            pool,
            config: Arc::new(config),
            ai,
            cipher: None,
            scanner: crate::integrations::scanner::ScannerClient::new(),
            gmail: GmailClient::new(),
            drive: DriveClient::new(),
            caldav,
            sync_lock: Default::default(),
            caldav_sync_lock: Default::default(),
        }
    }
}

/// The scanner used to cut descriptions at 4,000 characters (slightly fewer
/// after the posting guard). A description of this length may also be one the
/// user pasted, so check [`is_cut_off_copy`] before replacing it.
const CUT_OFF_LENGTHS: std::ops::RangeInclusive<usize> = 3900..=4000;

/// How much of the old text must reappear at the start of the new one.
const SAME_TEXT_PREFIX: usize = 1500;

/// True when `new` is a longer copy of the cut-off `old`. Whitespace and list
/// bullets are ignored because the old copies had neither line breaks nor
/// bullets.
pub fn is_cut_off_copy(old: &str, new: &str) -> bool {
    let squash = |s: &str| {
        s.chars()
            .filter(|c| !c.is_whitespace() && *c != '•')
            .take(SAME_TEXT_PREFIX)
            .collect::<String>()
    };
    CUT_OFF_LENGTHS.contains(&old.chars().count())
        && new.chars().count() > old.chars().count()
        && squash(new) == squash(old)
}

#[derive(Debug, Clone)]
pub struct IngestOutcome {
    pub ingested: i64,
    pub duplicates: i64,
}

/// One row of `ai_usage_events`: the audit of one AI call (EVO-10).
#[derive(Debug, Clone)]
pub struct AiUsageRecord<'a> {
    pub task: AiTask,
    pub provider: &'a str,
    pub model: &'a str,
    pub prompt_version: &'a str,
    pub think: bool,
    pub prompt_tokens: Option<i64>,
    pub completion_tokens: Option<i64>,
    pub latency_ms: i64,
    pub outcome: Outcome,
    pub error_message: Option<&'a str>,
    pub job_id: Option<&'a str>,
}

#[derive(Debug, Clone, Default)]
pub struct ProjectDocsSyncOutcome {
    pub docs_synced: i64,
    pub docs_digested: i64,
    pub skipped_unchanged: i64,
}

#[derive(Debug, Clone)]
pub struct ScoreBatchOutcome {
    pub scored: usize,
    pub items: Vec<TriageScoreItem>,
    pub provider: String,
    pub model: String,
    /// The local model was down or busy: the rest wait for the next batch.
    pub queued: bool,
}

impl AppState {
    pub fn build_google_oauth_client(&self) -> Option<GoogleOAuthClient> {
        let client_id = self.config.google.client_id.clone()?;
        let client_secret = self.config.google.client_secret.clone()?;
        let redirect_uri = self.config.google.redirect_uri.clone()?;
        Some(GoogleOAuthClient::new(
            client_id,
            client_secret,
            redirect_uri,
        ))
    }

    pub async fn ingest_scanned_jobs(
        &self,
        jobs: &[ScannedJob],
        source_id: Option<&str>,
    ) -> Result<IngestOutcome, AppError> {
        let mut ingested = 0_i64;
        let mut duplicates = 0_i64;

        for job in jobs {
            let id = new_id();
            let now = now_iso();
            let res = sqlx::query(
                r#"
                INSERT INTO jobs (
                    id, canonical_key, url, company, title, location, workplace_type,
                    posted_at, source_type, source_id, jd_text, guard_flags_json, triage_status,
                    created_at, updated_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?13, 'pending_scoring', ?12, ?12)
                ON CONFLICT(canonical_key) DO NOTHING
                "#,
            )
            .bind(&id)
            .bind(&job.canonical_key)
            .bind(&job.url)
            .bind(&job.company)
            .bind(&job.title)
            .bind(&job.location)
            .bind(&job.workplace_type)
            .bind(&job.posted_at)
            .bind(&job.source_type)
            .bind(source_id)
            .bind(&job.jd_text)
            .bind(&now)
            .bind(&job.guard_flags_json)
            .execute(&self.pool)
            .await?;

            if res.rows_affected() > 0 {
                ingested += 1;
            } else {
                duplicates += 1;
                self.fill_missing_description(job).await?;
            }
        }

        Ok(IngestOutcome {
            ingested,
            duplicates,
        })
    }

    /// A re-seen posting fills in a description the saved job never had, or
    /// completes one that was cut off.
    async fn fill_missing_description(&self, job: &ScannedJob) -> Result<(), AppError> {
        let Some(text) = job.jd_text.as_deref().filter(|t| !t.trim().is_empty()) else {
            return Ok(());
        };
        let found: Option<(String, String)> =
            sqlx::query_as("SELECT id, COALESCE(jd_text, '') FROM jobs WHERE canonical_key = ?1")
                .bind(&job.canonical_key)
                .fetch_optional(&self.pool)
                .await?;
        let Some((id, current)) = found else {
            return Ok(());
        };
        let filled = if current.trim().is_empty() {
            self.save_description(&id, text).await?
        } else {
            self.extend_description(&id, text).await?
        };
        // The flags describe the text just stored.
        if filled && job.guard_flags_json.is_some() {
            sqlx::query("UPDATE jobs SET guard_flags_json = ?1 WHERE id = ?2")
                .bind(&job.guard_flags_json)
                .bind(&id)
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }

    /// Replaces a cut-off copy of the same text. Scores are kept. Returns false,
    /// changing nothing, when `text` is not a longer copy of what is stored.
    pub async fn extend_description(&self, job_id: &str, text: &str) -> Result<bool, AppError> {
        let current: Option<String> =
            sqlx::query_scalar("SELECT jd_text FROM jobs WHERE id = ?1 AND jd_text IS NOT NULL")
                .bind(job_id)
                .fetch_optional(&self.pool)
                .await?;
        let Some(current) = current.filter(|old| is_cut_off_copy(old, text)) else {
            return Ok(false);
        };
        let res = sqlx::query(
            "UPDATE jobs SET jd_text = ?1, updated_at = ?2 WHERE id = ?3 AND jd_text = ?4",
        )
        .bind(text)
        .bind(now_iso())
        .bind(job_id)
        .bind(current)
        .execute(&self.pool)
        .await?;
        Ok(res.rows_affected() > 0)
    }

    /// Stores a description. A job still waiting in triage goes back to scoring,
    /// since its old score did not see this text. Any other job that was scored
    /// without a description is only marked. Returns false for an unknown job.
    pub async fn save_description(&self, job_id: &str, text: &str) -> Result<bool, AppError> {
        const REQUEUE: &str =
            "(triage_status = 'pending_triage' AND id NOT IN (SELECT job_id FROM applications))";
        let sql = format!(
            r#"
            UPDATE jobs SET
                jd_text = ?1,
                triage_status = CASE WHEN {REQUEUE} THEN 'pending_scoring' ELSE triage_status END,
                tier1_score = CASE WHEN {REQUEUE} THEN NULL ELSE tier1_score END,
                tier1_json = CASE
                    WHEN {REQUEUE} THEN NULL
                    WHEN COALESCE(TRIM(jd_text), '') = '' AND json_valid(tier1_json)
                        THEN json_set(tier1_json, '$.scored_without_description', json('true'))
                    ELSE tier1_json
                END,
                updated_at = ?2
            WHERE id = ?3
            "#
        );
        let res = sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(text)
            .bind(now_iso())
            .bind(job_id)
            .execute(&self.pool)
            .await?;
        Ok(res.rows_affected() > 0)
    }

    /// Scores up to `limit` waiting jobs, one model call per job (a batch of
    /// postings does not fit a small model's context). When the local model is
    /// down or busy, batch work stops and the rest wait for the next run.
    pub async fn score_pending_batch(
        &self,
        limit: i64,
        wait: Wait,
    ) -> Result<ScoreBatchOutcome, AppError> {
        #[derive(sqlx::FromRow)]
        struct PendingJobRow {
            id: String,
            company: String,
            title: String,
            location: Option<String>,
            workplace_type: Option<String>,
            jd_text: Option<String>,
        }

        if !self.ai.is_enabled() {
            return Err(AppError::ServiceUnavailableCode(
                "LOCAL_AI_UNAVAILABLE",
                AI_DISABLED_MESSAGE.to_string(),
            ));
        }
        let clamped_limit = limit.clamp(1, 25);
        let rows = sqlx::query_as::<_, PendingJobRow>(
            r#"
            SELECT id, company, title, location, workplace_type, jd_text
            FROM jobs
            WHERE triage_status = 'pending_scoring' AND archived_at IS NULL
            ORDER BY created_at ASC
            LIMIT ?1
            "#,
        )
        .bind(clamped_limit)
        .fetch_all(&self.pool)
        .await?;

        if rows.is_empty() {
            return Ok(ScoreBatchOutcome {
                scored: 0,
                items: Vec::new(),
                provider: self.ai.name().to_string(),
                model: self.ai.model().to_string(),
                queued: false,
            });
        }

        let profile =
            crate::profile::load_effective_profile(&self.pool, &self.config.data_dir).await;
        let weights = profile.scoring_weights();
        let doc_digests = self.load_project_doc_digests().await;
        let compiled_digest = profile.build_triage_digest(&doc_digests);
        let profile_summary = compiled_digest
            .as_deref()
            .or(self.config.profile_summary.as_deref())
            .unwrap_or("Senior systems/backend engineer evaluating role fit.")
            .to_string();
        let vars = job_score_vars(&weights);

        let mut outcome = ScoreBatchOutcome {
            scored: 0,
            items: Vec::new(),
            provider: self.ai.name().to_string(),
            model: self.ai.model().to_string(),
            queued: false,
        };
        let mut last_error = None;
        for row in rows {
            // What the description said when it was sent, to notice an edit meanwhile.
            let scored_text = row.jd_text.clone().unwrap_or_default();
            let job_id = row.id.clone();
            let user = job_score_user(
                &profile_summary,
                &TriageJobInput {
                    id: row.id,
                    company: row.company,
                    title: row.title,
                    location: row.location,
                    workplace_type: row.workplace_type,
                    jd_snippet: scored_text.clone(),
                },
            );
            let done = match self
                .ai_complete::<JobScoreOutput>(&vars, &user, Some(&job_id), wait)
                .await
            {
                Ok(Routed::Done(done)) => done,
                Ok(Routed::QueuedLocal { reason }) => {
                    tracing::info!(%reason, "local AI unavailable; scoring waits for the next batch");
                    outcome.queued = true;
                    break;
                }
                // Interactive: tell the user at once (offline, busy).
                Err(err @ AppError::ServiceUnavailableCode(..)) => return Err(err),
                Err(err) => {
                    tracing::warn!(job_id = %job_id, error = %err, "scoring one job failed");
                    last_error = Some(err);
                    continue;
                }
            };
            outcome.provider = done.provider.clone();
            outcome.model = done.model.clone();
            let item = done.value.into_item(&job_id, &weights);
            let next_status = if item.recommended_status == "skipped" {
                "skipped"
            } else {
                "pending_triage"
            };
            let tier1_json =
                serde_json::to_string(&item).map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;
            let res = sqlx::query(
                r#"
                UPDATE jobs
                SET tier1_score = ?1,
                    tier1_json = ?2,
                    triage_status = ?3,
                    updated_at = ?4
                WHERE id = ?5 AND triage_status = 'pending_scoring'
                    AND COALESCE(jd_text, '') = ?6
                "#,
            )
            .bind(item.score)
            .bind(tier1_json)
            .bind(next_status)
            .bind(now_iso())
            .bind(&job_id)
            .bind(&scored_text)
            .execute(&self.pool)
            .await?;
            if res.rows_affected() > 0 {
                outcome.scored += 1;
            }
            outcome.items.push(item);
        }
        // Every job failed: say why instead of reporting zero.
        if outcome.items.is_empty() && !outcome.queued {
            if let Some(err) = last_error {
                return Err(err);
            }
        }
        Ok(outcome)
    }

    /// Adds a line to a job's history. `kind` is `triage` or `stage`.
    pub async fn record_job_event(
        &self,
        job_id: &str,
        kind: &str,
        from: Option<&str>,
        to: &str,
    ) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )
        .bind(new_id())
        .bind(job_id)
        .bind(kind)
        .bind(from)
        .bind(to)
        .bind(now_iso())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn record_ai_usage(&self, rec: &AiUsageRecord<'_>) -> Result<(), AppError> {
        sqlx::query(
            r#"
            INSERT INTO ai_usage_events (
                id, tier, provider, model, prompt_tokens, completion_tokens, latency_ms,
                success, error_message, job_id, created_at, task, outcome, prompt_version, think
            )
            VALUES (?1, 'local', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
            "#,
        )
        .bind(new_id())
        .bind(rec.provider)
        .bind(rec.model)
        .bind(rec.prompt_tokens)
        .bind(rec.completion_tokens)
        .bind(rec.latency_ms)
        .bind(i64::from(rec.outcome.is_success()))
        .bind(rec.error_message)
        .bind(rec.job_id)
        .bind(now_iso())
        .bind(rec.task.as_str())
        .bind(rec.outcome.as_str())
        .bind(rec.prompt_version)
        .bind(i64::from(rec.think))
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// A valid Google access token, refreshing it if needed; `None` when Google
    /// isn't connected (or no encryption key is configured).
    pub async fn google_access_token(&self) -> Result<Option<String>, AppError> {
        let Some(cipher) = &self.cipher else {
            return Ok(None);
        };
        let oauth = self.build_google_oauth_client();
        get_valid_google_access_token(&self.pool, cipher, oauth.as_ref()).await
    }

    /// Like [`Self::google_access_token`] but 409 `GOOGLE_NOT_CONNECTED` when absent.
    pub async fn require_google_access_token(&self) -> Result<String, AppError> {
        self.google_access_token().await?.ok_or_else(|| {
            AppError::ConflictCode(
                "GOOGLE_NOT_CONNECTED",
                "Google is not connected; connect it in Settings first".into(),
            )
        })
    }

    pub async fn sync_google_workspace(&self) -> Result<(i64, i64), AppError> {
        let Some(access_token) = self.google_access_token().await? else {
            return Ok((0, 0));
        };

        let gmail_count = crate::sync::gmail::sync_threads(self, &access_token).await?;
        crate::sync::link::relink_all(&self.pool).await?;
        crate::sync::drive_docs::sync_workspace_docs(self, &access_token).await;

        Ok((gmail_count, 0))
    }

    /// Syncs Google Docs inside `GOOGLE_DRIVE_PROJECTS_FOLDER_ID` into SQLite `project_docs`
    /// and runs a compact fast digest pass for any new or modified Doc.
    pub async fn sync_project_docs(
        &self,
        access_token: &str,
    ) -> Result<ProjectDocsSyncOutcome, AppError> {
        crate::sync::drive_docs::sync_project_docs(self, access_token).await
    }

    pub async fn load_project_doc_digests(&self) -> Vec<String> {
        let rows: Vec<(String, String)> = match sqlx::query_as(
            "SELECT title, digest_json FROM project_docs WHERE digest_json IS NOT NULL
             AND drive_file_id NOT IN (SELECT drive_file_id FROM profile_docs) ORDER BY title ASC",
        )
        .fetch_all(&self.pool)
        .await
        {
            Ok(r) => r,
            Err(err) => {
                tracing::warn!(error = %err, "failed loading project doc digests");
                return Vec::new();
            }
        };

        rows.into_iter()
            .filter_map(|(title, raw)| {
                let d: ProjectDocDigest = serde_json::from_str(&raw).ok()?;
                let mut parts = vec![format!("{}: {}", title, d.summary)];
                if !d.stack.is_empty() {
                    parts.push(format!("Stack: {}", d.stack.join(", ")));
                }
                if !d.verified_claims.is_empty() {
                    parts.push(format!("Claims: {}", d.verified_claims.join("; ")));
                }
                Some(parts.join(" | "))
            })
            .collect()
    }

    pub async fn load_project_docs_raw(&self) -> Vec<(String, String)> {
        match sqlx::query_as::<_, (String, String)>(
            "SELECT title, raw_markdown FROM project_docs WHERE length(trim(raw_markdown)) > 0
             AND drive_file_id NOT IN (SELECT drive_file_id FROM profile_docs) ORDER BY title ASC",
        )
        .fetch_all(&self.pool)
        .await
        {
            // Google's export escapes punctuation, which would hide `tbd:` lines.
            Ok(r) => r
                .into_iter()
                .map(|(title, raw)| {
                    let clean = crate::profile::drive_docs::normalize_google_markdown(&raw);
                    (title, clean)
                })
                .collect(),
            Err(err) => {
                tracing::warn!(error = %err, "failed loading raw project docs");
                Vec::new()
            }
        }
    }
}

#[cfg(test)]
mod description_and_scoring_tests {
    use super::*;
    use crate::{ai::MockAiProvider, db::init_pool};

    async fn state() -> AppState {
        let pool = init_pool("sqlite::memory:").await.unwrap();
        AppState::for_test(pool, AppConfig::default(), Arc::new(MockAiProvider))
    }

    fn posting(jd_text: &str) -> ScannedJob {
        ScannedJob {
            canonical_key: "k1".into(),
            url: "https://jobs.example.com/1".into(),
            company: "Example Co".into(),
            title: "Platform Engineer".into(),
            location: None,
            workplace_type: None,
            posted_at: None,
            source_type: "ats_board".into(),
            jd_text: Some(jd_text.into()),
            guard_flags_json: None,
        }
    }

    async fn stored(state: &AppState) -> (String, Option<String>) {
        sqlx::query_as("SELECT jd_text, guard_flags_json FROM jobs WHERE canonical_key = 'k1'")
            .fetch_one(&state.pool)
            .await
            .unwrap()
    }

    #[test]
    fn only_a_longer_copy_of_a_cut_off_text_counts() {
        let full: String = (0..900).map(|n| format!("word{n} ")).collect();
        let cut: String = full.chars().take(3950).collect();
        assert!(is_cut_off_copy(
            &cut,
            &full.replace("word10 ", "\n\u{2022} word10 ")
        ));
        assert!(!is_cut_off_copy(&"pasted ".repeat(565), &full));
        assert!(!is_cut_off_copy("short", &full));
        assert!(!is_cut_off_copy(&cut, &cut));
    }

    #[tokio::test]
    async fn a_rescan_keeps_a_pasted_description_of_the_same_length() {
        let state = state().await;
        let pasted = "pasted ".repeat(565);
        state
            .ingest_scanned_jobs(&[posting(&pasted)], None)
            .await
            .unwrap();
        state
            .ingest_scanned_jobs(&[posting(&"scanned ".repeat(900))], None)
            .await
            .unwrap();
        assert_eq!(stored(&state).await.0, pasted);
    }

    #[tokio::test]
    async fn ingest_stores_guard_flags_with_the_text_they_describe() {
        let state = state().await;
        state
            .ingest_scanned_jobs(&[posting("")], None)
            .await
            .unwrap();
        let mut flagged = posting("Build services.");
        flagged.guard_flags_json = Some(r#"{"flagged":true}"#.into());
        state.ingest_scanned_jobs(&[flagged], None).await.unwrap();
        assert_eq!(
            stored(&state).await,
            (
                "Build services.".to_string(),
                Some(r#"{"flagged":true}"#.to_string())
            )
        );
    }
}
