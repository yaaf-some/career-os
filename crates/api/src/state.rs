use std::{sync::Arc, time::Instant};

use sqlx::SqlitePool;

use crate::{
    ai::{
        build_project_doc_digest_prompt, build_triage_batch_prompt,
        parse_project_doc_digest_response, parse_triage_batch_response, AiProvider, AiRequest,
        AiResponse, AiRouting, AiTier, ProjectDocDigest, TriageJobInput, TriageScoreItem,
        AI_DISABLED_MESSAGE, AI_ROUTING_KEY,
    },
    config::AppConfig,
    crypto::TokenCipher,
    db::{new_id, now_iso},
    error::AppError,
    integrations::{
        calendar::CalendarClient,
        drive::DriveClient,
        gmail::GmailClient,
        google_auth::{get_valid_google_access_token, GoogleOAuthClient},
        maps::MapsClient,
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
    pub calendar: CalendarClient,
    pub maps: MapsClient,
    /// Held while a Google sync runs so scheduled and manual syncs never overlap.
    pub sync_lock: Arc<tokio::sync::Mutex<()>>,
    /// Set when `LINEAR_API_KEY` and `LINEAR_TEAM_ID` are configured (JOB-6 PR C).
    pub linear: Option<crate::integrations::linear::LinearClient>,
    /// Household users (JOB-15). Set on the router's base state only; the
    /// per-user states that handlers see have `None`.
    pub users: Option<Arc<crate::users::Registry>>,
}

pub type ScannerClientRef = crate::integrations::scanner::ScannerClient;

#[cfg(test)]
impl AppState {
    /// State with default integration clients and no Google or Linear. New
    /// tests should start here and override fields as needed.
    pub fn for_test(pool: SqlitePool, config: AppConfig, ai: Arc<dyn AiProvider>) -> Self {
        Self {
            pool,
            config: Arc::new(config),
            ai,
            cipher: None,
            scanner: crate::integrations::scanner::ScannerClient::new(),
            gmail: GmailClient::new(),
            drive: DriveClient::new(),
            calendar: CalendarClient::new(),
            maps: MapsClient::new(None),
            sync_lock: Default::default(),
            users: None,
            linear: None,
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

/// One row of `ai_usage_events`.
#[derive(Debug, Clone)]
pub struct AiUsageRecord<'a> {
    pub tier: AiTier,
    pub provider: &'a str,
    pub model: &'a str,
    pub prompt_tokens: Option<i64>,
    pub completion_tokens: Option<i64>,
    pub cost_usd: Option<f64>,
    pub latency_ms: i64,
    pub success: bool,
    pub error_message: Option<&'a str>,
    pub job_id: Option<&'a str>,
}

impl<'a> AiUsageRecord<'a> {
    pub fn success(tier: AiTier, resp: &'a AiResponse, job_id: Option<&'a str>) -> Self {
        Self {
            tier,
            provider: &resp.provider,
            model: &resp.model,
            prompt_tokens: resp.prompt_tokens.map(i64::from),
            completion_tokens: resp.completion_tokens.map(i64::from),
            cost_usd: resp.cost_usd,
            latency_ms: resp.latency_ms as i64,
            success: true,
            error_message: None,
            job_id,
        }
    }

    /// The provider that failed isn't known here (the bridge tried one or two CLIs),
    /// so failures are recorded under the API-side provider name.
    pub fn failure(
        tier: AiTier,
        provider: &'a str,
        latency_ms: i64,
        error_message: &'a str,
        job_id: Option<&'a str>,
    ) -> Self {
        Self {
            tier,
            provider,
            model: "unknown",
            prompt_tokens: None,
            completion_tokens: None,
            cost_usd: None,
            latency_ms,
            success: false,
            error_message: Some(error_message),
            job_id,
        }
    }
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
}

impl AppState {
    pub fn build_google_oauth_client(&self) -> Option<GoogleOAuthClient> {
        let client_id = self.config.google_client_id.clone()?;
        let client_secret = self.config.google_client_secret.clone()?;
        let redirect_uri = self.config.google_redirect_uri.clone()?;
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

    pub async fn score_pending_batch(&self, limit: i64) -> Result<ScoreBatchOutcome, AppError> {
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
            return Err(AppError::ServiceUnavailable(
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
                model: "none".to_string(),
            });
        }

        // What each job's description said when it was sent for scoring.
        let scored_texts: std::collections::HashMap<String, String> = rows
            .iter()
            .map(|r| (r.id.clone(), r.jd_text.clone().unwrap_or_default()))
            .collect();
        let inputs: Vec<TriageJobInput> = rows
            .into_iter()
            .map(|r| TriageJobInput {
                id: r.id,
                company: r.company,
                title: r.title,
                location: r.location,
                workplace_type: r.workplace_type,
                jd_snippet: r.jd_text.unwrap_or_default(),
            })
            .collect();

        let profile =
            crate::profile::load_effective_profile(&self.pool, &self.config.data_dir).await;
        let weights = profile.scoring_weights();
        let doc_digests = self.load_project_doc_digests().await;
        let compiled_digest = profile.build_triage_digest(&doc_digests);
        let profile_summary = compiled_digest
            .as_deref()
            .or(self.config.profile_summary.as_deref())
            .unwrap_or("Senior systems/backend engineer evaluating role fit.");
        let (system_prompt, prompt) = build_triage_batch_prompt(profile_summary, &weights, &inputs);

        let routing = self.ai_routing().await;
        let started = Instant::now();
        let req = AiRequest {
            tier: AiTier::Fast,
            system_prompt: Some(system_prompt),
            prompt,
            max_tokens: Some(2000),
            temperature: Some(0.1),
            json_mode: true,
            timeout_secs: Some(150),
            routing_mode: Some(routing.mode),
            primary: None,
            allow_failover: true,
        };

        let resp = match self.ai.complete(req).await {
            Ok(r) => r,
            Err(err) => {
                let msg = err.to_string();
                let _ = self
                    .record_ai_usage(AiUsageRecord::failure(
                        AiTier::Fast,
                        self.ai.name(),
                        started.elapsed().as_millis() as i64,
                        &msg,
                        None,
                    ))
                    .await;
                return Err(err);
            }
        };

        let _ = self
            .record_ai_usage(AiUsageRecord::success(AiTier::Fast, &resp, None))
            .await;

        let items = parse_triage_batch_response(&resp.content)?;
        let now = now_iso();
        let mut updated_count = 0usize;

        for item in &items {
            // The model may only score jobs it was given.
            let Some(scored_text) = scored_texts.get(&item.job_id) else {
                continue;
            };
            let next_status = if item.recommended_status == "skipped" {
                "skipped"
            } else {
                "pending_triage"
            };
            let tier1_json =
                serde_json::to_string(item).map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;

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
            .bind(&now)
            .bind(&item.job_id)
            .bind(scored_text)
            .execute(&self.pool)
            .await?;

            if res.rows_affected() > 0 {
                updated_count += 1;
            }
        }

        Ok(ScoreBatchOutcome {
            scored: updated_count,
            items,
            provider: resp.provider,
            model: resp.model,
        })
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

    pub async fn record_ai_usage(&self, rec: AiUsageRecord<'_>) -> Result<(), AppError> {
        sqlx::query(
            r#"
            INSERT INTO ai_usage_events (
                id, tier, provider, model, prompt_tokens, completion_tokens, cost_usd,
                latency_ms, success, error_message, job_id, created_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            "#,
        )
        .bind(new_id())
        .bind(rec.tier.as_str())
        .bind(rec.provider)
        .bind(rec.model)
        .bind(rec.prompt_tokens)
        .bind(rec.completion_tokens)
        .bind(rec.cost_usd)
        .bind(rec.latency_ms)
        .bind(if rec.success { 1_i64 } else { 0_i64 })
        .bind(rec.error_message)
        .bind(rec.job_id)
        .bind(now_iso())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Routing from Settings. A missing or unreadable value falls back to defaults: a bad
    /// settings row must never make AI routes fail.
    pub async fn ai_routing(&self) -> AiRouting {
        let raw: Option<String> =
            match sqlx::query_scalar("SELECT value_json FROM settings WHERE key = ?1")
                .bind(AI_ROUTING_KEY)
                .fetch_optional(&self.pool)
                .await
            {
                Ok(v) => v,
                Err(err) => {
                    tracing::warn!(error = %err, "cannot read ai_routing; using defaults");
                    None
                }
            };
        match raw {
            None => AiRouting::default(),
            Some(raw) => AiRouting::from_stored_json(&raw).unwrap_or_else(|err| {
                tracing::warn!(error = %err, "invalid ai_routing setting; using defaults");
                AiRouting::default()
            }),
        }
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

        let threads = self
            .gmail
            .list_and_fetch_threads(
                &access_token,
                "label:inbox (interview OR application OR recruiter)",
                20,
            )
            .await?;

        let now = now_iso();
        let mut gmail_count = 0_i64;
        for thr in &threads {
            let labels_json = serde_json::to_string(&thr.labels)
                .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;
            sqlx::query(
                r#"
                INSERT INTO gmail_threads (
                    id, thread_id, subject, from_email, labels_json, snippet,
                    needs_reply, last_message_at, synced_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                ON CONFLICT(thread_id) DO UPDATE SET
                    subject = excluded.subject,
                    from_email = excluded.from_email,
                    labels_json = excluded.labels_json,
                    snippet = excluded.snippet,
                    needs_reply = excluded.needs_reply,
                    last_message_at = excluded.last_message_at,
                    synced_at = excluded.synced_at
                "#,
            )
            .bind(new_id())
            .bind(&thr.thread_id)
            .bind(&thr.subject)
            .bind(&thr.from_email)
            .bind(labels_json)
            .bind(&thr.snippet)
            .bind(if thr.needs_reply { 1_i64 } else { 0_i64 })
            .bind(&thr.last_message_at)
            .bind(&now)
            .execute(&self.pool)
            .await?;
            gmail_count += 1;
        }

        let time_min = now_iso();
        let events = self
            .calendar
            .list_upcoming_events(&access_token, &time_min, CALENDAR_PAGE as u32)
            .await?;

        const CALENDAR_PAGE: usize = 20;
        let mut cal_count = 0_i64;
        let mut last_start: Option<String> = None;
        for evt in &events {
            let starts_at = crate::sync::calendar::normalize_event_time(
                &evt.start
                    .date_time
                    .clone()
                    .or_else(|| evt.start.date.clone())
                    .unwrap_or_else(|| now.clone()),
            );
            let ends_at = crate::sync::calendar::normalize_event_time(
                &evt.end
                    .date_time
                    .clone()
                    .or_else(|| evt.end.date.clone())
                    .unwrap_or_else(|| starts_at.clone()),
            );
            last_start = Some(starts_at.clone());
            let title = evt
                .summary
                .clone()
                .unwrap_or_else(|| "Calendar Event".to_string());
            let kind = if title.to_ascii_lowercase().contains("prep") {
                "prep"
            } else if title.to_ascii_lowercase().contains("follow") {
                "followup"
            } else {
                "interview"
            };

            sqlx::query(
                r#"
                INSERT INTO calendar_events (
                    id, gcal_event_id, kind, title, starts_at, ends_at, html_link, created_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                ON CONFLICT(gcal_event_id) DO UPDATE SET
                    title = excluded.title,
                    starts_at = excluded.starts_at,
                    ends_at = excluded.ends_at,
                    html_link = excluded.html_link
                "#,
            )
            .bind(new_id())
            .bind(&evt.id)
            .bind(kind)
            .bind(title)
            .bind(starts_at)
            .bind(ends_at)
            .bind(&evt.html_link)
            .bind(&now)
            .execute(&self.pool)
            .await?;
            cal_count += 1;
        }

        // Events deleted/cancelled in Google drop out of the list; remove them
        // from the window Google actually returned (all upcoming if the page
        // wasn't full, otherwise up to the last returned start).
        let kept: Vec<String> = events.iter().map(|e| e.id.clone()).collect();
        let window_end = (events.len() >= CALENDAR_PAGE)
            .then_some(last_start)
            .flatten();
        crate::sync::calendar::prune_missing_events(
            &self.pool,
            &kept,
            &time_min,
            window_end.as_deref(),
        )
        .await?;

        crate::sync::link::relink_all(&self.pool).await?;

        if let Err(err) =
            crate::profile::drive_docs::sync_linked(self, &access_token, None, false).await
        {
            tracing::warn!(
                error = %err,
                "profile docs sync failed during google workspace sync"
            );
        }

        if self
            .config
            .google_drive_projects_folder_id
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
        {
            if let Err(err) = self.sync_project_docs(&access_token).await {
                tracing::warn!(
                    error = %err,
                    "project docs sync failed during google workspace sync"
                );
            }
        }

        Ok((gmail_count, cal_count))
    }

    /// Syncs Google Docs inside `GOOGLE_DRIVE_PROJECTS_FOLDER_ID` into SQLite `project_docs`
    /// and runs a compact fast digest pass for any new or modified Doc.
    pub async fn sync_project_docs(
        &self,
        access_token: &str,
    ) -> Result<ProjectDocsSyncOutcome, AppError> {
        let Some(folder_id) = self
            .config
            .google_drive_projects_folder_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            return Ok(ProjectDocsSyncOutcome::default());
        };

        let mut files = self
            .drive
            .list_files_in_folder(access_token, folder_id)
            .await?;

        // A linked profile doc has its own rules (psych-and-vibe never reaches a
        // resume), so it is not also a project report if it sits in this folder.
        let profile_doc_ids: Vec<String> =
            sqlx::query_scalar("SELECT drive_file_id FROM profile_docs")
                .fetch_all(&self.pool)
                .await?;
        // JOB-16: the app's own output never feeds back in as the owner's
        // report. Tagged files are dropped by tag; older untagged ones by the
        // IDs the app recorded when it made them.
        let app_made_ids: Vec<String> = sqlx::query_scalar(
            "SELECT drive_file_id FROM drive_artifacts
             UNION SELECT target_id FROM outside_writes WHERE kind = 'doc' AND target_id IS NOT NULL",
        )
        .fetch_all(&self.pool)
        .await?;
        files.retain(|f| {
            f.mime_type.as_deref() == Some("application/vnd.google-apps.document")
                && !profile_doc_ids.contains(&f.id)
                && !f.is_app_created()
                && !app_made_ids.contains(&f.id)
        });
        // The listing above is complete (it errors otherwise), so anything not
        // in it has left the folder and must stop feeding scoring and tailoring.
        let keep: Vec<String> = files.iter().map(|f| f.id.clone()).collect();
        crate::profile::drive_docs::prune_project_docs(&self.pool, &keep).await?;

        let mut outcome = ProjectDocsSyncOutcome::default();
        let routing = self.ai_routing().await;

        for file in files {
            let existing: Option<(Option<String>, Option<String>)> = sqlx::query_as(
                "SELECT modified_time, digest_json FROM project_docs WHERE drive_file_id = ?1",
            )
            .bind(&file.id)
            .fetch_optional(&self.pool)
            .await?;

            let now = now_iso();
            if let Some((prev_mod, prev_digest)) = &existing {
                if *prev_mod == file.modified_time && prev_digest.is_some() {
                    sqlx::query(
                        "UPDATE project_docs SET title = ?1, drive_url = ?2, synced_at = ?3 WHERE drive_file_id = ?4",
                    )
                    .bind(&file.name)
                    .bind(&file.web_view_link)
                    .bind(&now)
                    .bind(&file.id)
                    .execute(&self.pool)
                    .await?;
                    outcome.skipped_unchanged += 1;
                    continue;
                }
            }

            let raw_markdown = self
                .drive
                .export_doc_markdown(access_token, &file.id)
                .await?;
            let modified_changed = existing
                .as_ref()
                .is_some_and(|(prev_mod, _)| *prev_mod != file.modified_time);

            sqlx::query(
                r#"
                INSERT INTO project_docs (
                    id, drive_file_id, title, drive_url, modified_time, raw_markdown, synced_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                ON CONFLICT(drive_file_id) DO UPDATE SET
                    title = excluded.title,
                    drive_url = excluded.drive_url,
                    modified_time = excluded.modified_time,
                    raw_markdown = excluded.raw_markdown,
                    digest_json = CASE WHEN ?8 THEN NULL ELSE project_docs.digest_json END,
                    digested_at = CASE WHEN ?8 THEN NULL ELSE project_docs.digested_at END,
                    synced_at = excluded.synced_at
                "#,
            )
            .bind(new_id())
            .bind(&file.id)
            .bind(&file.name)
            .bind(&file.web_view_link)
            .bind(&file.modified_time)
            .bind(&raw_markdown)
            .bind(&now)
            .bind(modified_changed)
            .execute(&self.pool)
            .await?;
            outcome.docs_synced += 1;

            let needs_digest = existing.is_none()
                || modified_changed
                || existing.is_some_and(|(_, d)| d.is_none());
            if needs_digest && self.ai.is_enabled() && !raw_markdown.trim().is_empty() {
                let (sys, usr) = build_project_doc_digest_prompt(&file.name, &raw_markdown);
                let started = Instant::now();
                let req = AiRequest {
                    tier: AiTier::Fast,
                    system_prompt: Some(sys),
                    prompt: usr,
                    max_tokens: Some(1000),
                    temperature: Some(0.1),
                    json_mode: true,
                    timeout_secs: Some(60),
                    routing_mode: Some(routing.mode),
                    primary: None,
                    allow_failover: true,
                };
                match self.ai.complete(req).await {
                    Ok(resp) => {
                        let _ = self
                            .record_ai_usage(AiUsageRecord::success(AiTier::Fast, &resp, None))
                            .await;
                        match parse_project_doc_digest_response(&resp.content) {
                            Ok(digest) => {
                                if let Ok(digest_json) = serde_json::to_string(&digest) {
                                    sqlx::query(
                                        "UPDATE project_docs SET digest_json = ?1, digested_at = ?2 WHERE drive_file_id = ?3",
                                    )
                                    .bind(digest_json)
                                    .bind(now_iso())
                                    .bind(&file.id)
                                    .execute(&self.pool)
                                    .await?;
                                    outcome.docs_digested += 1;
                                }
                            }
                            Err(err) => {
                                tracing::warn!(title = %file.name, error = %err, "invalid project doc digest JSON");
                            }
                        }
                    }
                    Err(err) => {
                        let msg = err.to_string();
                        let _ = self
                            .record_ai_usage(AiUsageRecord::failure(
                                AiTier::Fast,
                                self.ai.name(),
                                started.elapsed().as_millis() as i64,
                                &msg,
                                None,
                            ))
                            .await;
                        tracing::warn!(title = %file.name, error = %msg, "failed to digest project doc");
                    }
                }
            }
        }

        Ok(outcome)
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
