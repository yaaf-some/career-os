//! The shadow run (fit engine). It assesses unassessed jobs and writes `job_fit`:
//! one transaction per job, holding the result row, the settings row and the
//! job's current-result columns. Shadow mode never changes a job's status.
//!
//! A job edited between the read and the write gets no result. The write
//! reads the job again inside its transaction, and a changed input hash drops
//! the result. Nothing here reads a clock: the caller passes `now` and the
//! settings.

use chrono::{DateTime, Utc};
use serde_json::json;
use sqlx::{SqliteConnection, SqlitePool};

use crate::{
    ai::ExtractedJobFacts,
    db::new_id,
    fit::{
        assess,
        config::EngineConfig,
        gates::JobInputs,
        store::{self, HashInputs},
        FitResult, FitVerdict,
    },
};

/// What one assessment will write. [`assess_job`] builds it, [`commit`] writes it.
#[derive(Debug, Clone, PartialEq)]
pub struct Prepared {
    pub job_id: String,
    /// The input hash the result was computed from. The write checks it still holds.
    pub input_hash: String,
    /// The extraction the result used. `None` when the job had no current facts.
    pub facts_id: Option<String>,
    pub config_hash: String,
    pub config_json: String,
    pub inputs_json: String,
    pub result: FitResult,
}

/// Whether a prepared result was written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CommitOutcome {
    Written,
    /// The job was edited or deleted after the read. Nothing was written.
    Stale,
}

/// The counts of one batch run.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct BatchReport {
    /// Unassessed jobs picked for this batch.
    pub selected: usize,
    pub written: usize,
    /// Jobs edited or deleted mid-run. Their results were dropped.
    pub stale: usize,
}

struct JobRow {
    company: String,
    title: String,
    location: Option<String>,
    workplace_type: Option<String>,
    jd_text: Option<String>,
}

impl JobRow {
    fn input_hash(&self) -> String {
        store::input_hash(&HashInputs {
            company: &self.company,
            title: &self.title,
            location: self.location.as_deref(),
            workplace_type: self.workplace_type.as_deref(),
            description: self.jd_text.as_deref().unwrap_or(""),
        })
    }
}

async fn read_job(conn: &mut SqliteConnection, job_id: &str) -> sqlx::Result<Option<JobRow>> {
    type Row = (
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let row: Option<Row> = sqlx::query_as(
        "SELECT company, title, location, workplace_type, jd_text FROM jobs WHERE id = ?1",
    )
    .bind(job_id)
    .fetch_optional(conn)
    .await?;
    Ok(row.map(
        |(company, title, location, workplace_type, jd_text)| JobRow {
            company,
            title,
            location,
            workplace_type,
            jd_text,
        },
    ))
}

/// The stored word for a verdict, as the `job_fit.verdict` column holds it.
fn verdict_text(verdict: FitVerdict) -> &'static str {
    match verdict {
        FitVerdict::Pass => "pass",
        FitVerdict::Stretch => "stretch",
        FitVerdict::Drop => "drop",
        FitVerdict::Unscored => "unscored",
    }
}

/// Assesses one job without writing anything. `None` when there is no such job.
pub async fn assess_job(
    pool: &SqlitePool,
    config: &EngineConfig,
    job_id: &str,
    now: DateTime<Utc>,
) -> anyhow::Result<Option<Prepared>> {
    // The connection is released before the facts read: a one-connection pool
    // (in-memory tests) would otherwise wait on itself.
    let job = {
        let mut conn = pool.acquire().await?;
        read_job(&mut conn, job_id).await?
    };
    let Some(job) = job else {
        return Ok(None);
    };
    let input_hash = job.input_hash();
    let stored = store::current_facts(pool, job_id, &input_hash).await?;
    let facts: Option<&ExtractedJobFacts> = stored.as_ref().map(|found| &found.facts);
    let inputs = JobInputs {
        title: &job.title,
        location: job.location.as_deref(),
        workplace_type: job.workplace_type.as_deref(),
        description: job.jd_text.as_deref(),
    };
    let result = assess(facts, config, &inputs, now);
    Ok(Some(Prepared {
        job_id: job_id.to_string(),
        facts_id: stored.as_ref().map(|found| found.id.clone()),
        input_hash,
        config_hash: config.config_hash(),
        config_json: config.canonical_json(),
        inputs_json: json!({
            "input_hash": job.input_hash(),
            "title": job.title,
            "location": job.location,
            "workplace_type": job.workplace_type,
        })
        .to_string(),
        result,
    }))
}

/// The stored columns of one result, in the form `job_fit` holds them. The
/// shadow write and the replay check both read it, so they cannot disagree.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ResultColumns {
    pub engine_version: i64,
    pub verdict: String,
    pub primary_rule: Option<String>,
    pub matched_rules_json: String,
    pub flags_json: String,
    pub parts_json: Option<String>,
    pub score: Option<f64>,
}

pub(crate) fn result_columns(result: &FitResult) -> anyhow::Result<ResultColumns> {
    Ok(ResultColumns {
        engine_version: i64::from(result.engine_version),
        verdict: verdict_text(result.verdict).to_string(),
        primary_rule: result.primary_rule.clone(),
        matched_rules_json: serde_json::to_string(&result.matched_rules)?,
        flags_json: serde_json::to_string(&result.flags)?,
        parts_json: if result.parts.is_empty() {
            None
        } else {
            Some(serde_json::to_string(&result.parts)?)
        },
        score: result.score.map(f64::from),
    })
}

/// Writes one prepared result in one transaction, for a job with no result yet.
/// The job is read again inside it. If its input hash moved, or the job is
/// gone, nothing is written.
pub async fn commit(pool: &SqlitePool, prepared: &Prepared) -> anyhow::Result<CommitOutcome> {
    commit_replacing(pool, prepared, None).await
}

/// Like [`commit`], and the job must also still hold `expected_fit_id` (`None`
/// for a job with no result). A rescore passes the result it replaces, so a run
/// that claimed or rescored the job in the meantime is not overwritten.
pub async fn commit_replacing(
    pool: &SqlitePool,
    prepared: &Prepared,
    expected_fit_id: Option<&str>,
) -> anyhow::Result<CommitOutcome> {
    let mut tx = pool.begin().await?;
    let Some(job) = read_job(&mut tx, &prepared.job_id).await? else {
        return Ok(CommitOutcome::Stale);
    };
    if job.input_hash() != prepared.input_hash {
        // Dropping `tx` rolls it back.
        return Ok(CommitOutcome::Stale);
    }

    let result = &prepared.result;
    let fit_id = new_id();
    let columns = result_columns(result)?;
    let fit_json = crate::fit::canonical_json(result);

    sqlx::query("INSERT OR IGNORE INTO fit_configs (config_hash, canonical_json) VALUES (?1, ?2)")
        .bind(&prepared.config_hash)
        .bind(&prepared.config_json)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO job_fit (id, job_id, facts_id, config_hash, engine_version, inputs_json,
                              verdict, primary_rule, matched_rules_json, flags_json, parts_json, score)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
    )
    .bind(&fit_id)
    .bind(&prepared.job_id)
    .bind(&prepared.facts_id)
    .bind(&prepared.config_hash)
    .bind(columns.engine_version)
    .bind(&prepared.inputs_json)
    .bind(&columns.verdict)
    .bind(&columns.primary_rule)
    .bind(&columns.matched_rules_json)
    .bind(&columns.flags_json)
    .bind(&columns.parts_json)
    .bind(columns.score)
    .execute(&mut *tx)
    .await?;

    // The current-result columns are set only if the job still holds the result
    // the caller expected (none, for a first assessment).
    let claimed = sqlx::query(
        "UPDATE jobs SET fit_id = ?2, fit_score = ?3, fit_verdict = ?4, fit_json = ?5
         WHERE id = ?1 AND fit_id IS ?6",
    )
    .bind(&prepared.job_id)
    .bind(&fit_id)
    .bind(columns.score)
    .bind(&columns.verdict)
    .bind(&fit_json)
    .bind(expected_fit_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if claimed != 1 {
        return Ok(CommitOutcome::Stale);
    }

    tx.commit().await?;
    Ok(CommitOutcome::Written)
}

/// Assesses up to `batch_size` unassessed jobs (no `fit_id` yet) and writes each
/// result. Changes no job status.
pub async fn run_shadow_batch(
    pool: &SqlitePool,
    config: &EngineConfig,
    batch_size: u32,
    now: DateTime<Utc>,
) -> anyhow::Result<BatchReport> {
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM jobs WHERE fit_id IS NULL ORDER BY created_at, id LIMIT ?1",
    )
    .bind(i64::from(batch_size))
    .fetch_all(pool)
    .await?;
    let mut report = BatchReport {
        selected: ids.len(),
        ..BatchReport::default()
    };
    for id in ids {
        // A job deleted after the select has no row to assess: it counts as stale.
        let Some(prepared) = assess_job(pool, config, &id, now).await? else {
            report.stale += 1;
            continue;
        };
        match commit(pool, &prepared).await? {
            CommitOutcome::Written => report.written += 1,
            CommitOutcome::Stale => report.stale += 1,
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;
    use serde_json::{json, Value};

    use super::*;
    use crate::{
        ai::QuoteReport,
        fit::store::{FactsOutcome, NewFacts},
        profile::TargetingConfig,
    };

    fn now() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 7, 6, 0, 0)
            .single()
            .expect("a valid date")
    }

    fn config(value: Value) -> EngineConfig {
        let targeting: TargetingConfig = serde_json::from_value(value).expect("a targeting file");
        EngineConfig::build(&targeting, None)
    }

    async fn pool() -> SqlitePool {
        crate::db::init_pool("sqlite::memory:")
            .await
            .expect("an in-memory pool")
    }

    async fn add_job(pool: &SqlitePool, id: &str, title: &str, description: Option<&str>) {
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, location,
                               workplace_type, jd_text)
             VALUES (?1, ?2, ?3, 'Acme', ?4, 'manual', 'Remote (US)', 'remote', ?5)",
        )
        .bind(id)
        .bind(format!("key-{id}"))
        .bind(format!("https://jobs.example/{id}"))
        .bind(title)
        .bind(description)
        .execute(pool)
        .await
        .expect("a job row");
    }

    async fn count(pool: &SqlitePool, sql: &'static str) -> i64 {
        sqlx::query_scalar(sql)
            .fetch_one(pool)
            .await
            .expect("a count")
    }

    #[tokio::test]
    async fn shadow_run_writes_the_result_and_leaves_the_status_alone() {
        let pool = pool().await;
        add_job(
            &pool,
            "job-1",
            "Platform Engineer",
            Some("Run Kubernetes clusters."),
        )
        .await;
        let cfg = config(json!({}));

        let report = run_shadow_batch(&pool, &cfg, 25, now()).await.unwrap();
        assert_eq!(
            report,
            BatchReport {
                selected: 1,
                written: 1,
                stale: 0
            }
        );

        let (verdict, fit_id, fit_verdict, status, archived): (
            String,
            String,
            String,
            String,
            Option<String>,
        ) = sqlx::query_as(
            "SELECT f.verdict, j.fit_id, j.fit_verdict, j.triage_status, j.archived_at
             FROM job_fit f JOIN jobs j ON j.id = f.job_id WHERE f.job_id = 'job-1'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(verdict, "pass");
        assert_eq!(fit_verdict, "pass");
        assert!(!fit_id.is_empty());
        assert_eq!(status, "pending_scoring");
        assert_eq!(archived, None);
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM fit_configs").await, 1);
    }

    #[tokio::test]
    async fn a_second_run_assesses_nothing_new() {
        let pool = pool().await;
        add_job(
            &pool,
            "job-1",
            "Platform Engineer",
            Some("Run Kubernetes clusters."),
        )
        .await;
        let cfg = config(json!({}));
        run_shadow_batch(&pool, &cfg, 25, now()).await.unwrap();

        let again = run_shadow_batch(&pool, &cfg, 25, now()).await.unwrap();
        assert_eq!(again, BatchReport::default());
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM job_fit").await, 1);
    }

    #[tokio::test]
    async fn a_job_without_a_description_is_stored_as_unscored() {
        let pool = pool().await;
        add_job(&pool, "job-1", "DevOps Engineer", None).await;
        let cfg = config(json!({}));
        run_shadow_batch(&pool, &cfg, 25, now()).await.unwrap();

        let (verdict, score, fit_json): (String, Option<f64>, String) = sqlx::query_as(
            "SELECT f.verdict, f.score, j.fit_json FROM job_fit f JOIN jobs j ON j.id = f.job_id",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(verdict, "unscored");
        assert_eq!(score, None);
        assert!(fit_json.contains(crate::fit::NO_DESCRIPTION));
    }

    #[tokio::test]
    async fn an_edit_mid_run_drops_the_stale_result() {
        let pool = pool().await;
        add_job(
            &pool,
            "job-1",
            "Platform Engineer",
            Some("Run Kubernetes clusters."),
        )
        .await;
        let cfg = config(json!({}));

        let prepared = assess_job(&pool, &cfg, "job-1", now())
            .await
            .unwrap()
            .expect("the job exists");
        sqlx::query(
            "UPDATE jobs SET jd_text = 'Run Kubernetes clusters and Rust.' WHERE id = 'job-1'",
        )
        .execute(&pool)
        .await
        .unwrap();

        assert_eq!(
            commit(&pool, &prepared).await.unwrap(),
            CommitOutcome::Stale
        );
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM job_fit").await, 0);
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM fit_configs").await, 0);
        assert_eq!(
            count(&pool, "SELECT COUNT(*) FROM jobs WHERE fit_id IS NOT NULL").await,
            0
        );

        // The next run assesses the edited posting.
        let report = run_shadow_batch(&pool, &cfg, 25, now()).await.unwrap();
        assert_eq!(report.written, 1);
        let stored: String = sqlx::query_scalar("SELECT inputs_json FROM job_fit")
            .fetch_one(&pool)
            .await
            .unwrap();
        let current = store::job_input_hash(&pool, "job-1")
            .await
            .unwrap()
            .unwrap();
        assert!(stored.contains(&current));
    }

    #[tokio::test]
    async fn a_job_deleted_mid_run_writes_nothing() {
        let pool = pool().await;
        add_job(
            &pool,
            "job-1",
            "Platform Engineer",
            Some("Run Kubernetes clusters."),
        )
        .await;
        let cfg = config(json!({}));

        let prepared = assess_job(&pool, &cfg, "job-1", now())
            .await
            .unwrap()
            .expect("the job exists");
        sqlx::query("DELETE FROM jobs WHERE id = 'job-1'")
            .execute(&pool)
            .await
            .unwrap();

        assert_eq!(
            commit(&pool, &prepared).await.unwrap(),
            CommitOutcome::Stale
        );
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM job_fit").await, 0);
        assert!(assess_job(&pool, &cfg, "job-1", now())
            .await
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn the_batch_size_limits_each_run() {
        let pool = pool().await;
        for n in 1..=3 {
            add_job(
                &pool,
                &format!("job-{n}"),
                "Platform Engineer",
                Some("Text."),
            )
            .await;
        }
        let cfg = config(json!({}));

        let first = run_shadow_batch(&pool, &cfg, 2, now()).await.unwrap();
        assert_eq!((first.selected, first.written), (2, 2));
        let second = run_shadow_batch(&pool, &cfg, 2, now()).await.unwrap();
        assert_eq!((second.selected, second.written), (1, 1));
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM job_fit").await, 3);
    }

    #[tokio::test]
    async fn current_verified_facts_are_linked_to_the_result() {
        let pool = pool().await;
        add_job(
            &pool,
            "job-1",
            "Platform Engineer",
            Some("Run Kubernetes clusters."),
        )
        .await;
        let hash = store::job_input_hash(&pool, "job-1")
            .await
            .unwrap()
            .unwrap();
        let facts: ExtractedJobFacts = serde_json::from_value(json!({
            "role_title": null, "seniority": null, "min_years_exp": null, "locations": [],
            "work_mode": null, "authorization": [], "must_have_skills": [],
            "nice_to_have_skills": [], "signals": [], "pay": null, "red_flags": [],
            "summary_bullets": []
        }))
        .expect("facts");
        let facts_id = store::insert_facts(
            &pool,
            &NewFacts {
                job_id: "job-1",
                input_hash: &hash,
                prompt_version: "jd-extract/v2",
                model: "local-test-model",
                seed: None,
                posting_text: "Run Kubernetes clusters.",
                truncated: false,
                outcome: FactsOutcome::Ok {
                    facts: Box::new(facts),
                    quotes: QuoteReport::default(),
                },
            },
        )
        .await
        .unwrap();

        let cfg = config(json!({}));
        run_shadow_batch(&pool, &cfg, 25, now()).await.unwrap();
        let linked: Option<String> = sqlx::query_scalar("SELECT facts_id FROM job_fit")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(linked.as_deref(), Some(facts_id.as_str()));
    }
}
