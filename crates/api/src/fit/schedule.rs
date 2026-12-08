//! The fit scheduler (fit engine, fit-scheduler). It makes no model call.
//!
//! - Hourly ([`run_hourly`]): the shadow batch scores unassessed jobs, then the
//!   rescore redoes every current result made under another config hash or
//!   engine version. The rescore reads the stored facts only: `run::assess_job`
//!   takes no model, so a config change costs no LLM calls.
//! - Nightly ([`replay_check`]): a random sample of current results is assessed
//!   again with the current engine and config, and compared with what is stored.
//!   A mismatch means the engine is not deterministic, or a row was changed.
//!
//! Nothing here reads a clock: the caller passes `now`.

use chrono::{DateTime, Utc};
use sqlx::SqlitePool;

use crate::{
    fit::{
        config::EngineConfig,
        run::{self, BatchReport, CommitOutcome, ResultColumns},
        ENGINE_VERSION,
    },
    profile::load_effective_profile,
    state::AppState,
};

/// Jobs scored per hourly run, and rescored per hourly run.
pub const HOURLY_BATCH: u32 = 50;
/// Stored results replayed per nightly run.
pub const REPLAY_SAMPLE: u32 = 200;

/// The counts of one rescore pass.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct RescoreReport {
    /// Jobs whose current result was made under another config or engine.
    pub selected: usize,
    pub written: usize,
    /// Jobs edited, deleted, or claimed by another run mid-pass. Their results were dropped.
    pub stale: usize,
}

/// What one hourly run did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HourlyReport {
    pub shadow: BatchReport,
    pub rescore: RescoreReport,
}

/// The counts of one replay check.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ReplayReport {
    /// Stored results sampled, under the current config and engine.
    pub checked: usize,
    /// The fresh assessment reproduced the stored columns.
    pub matched: usize,
    /// The fresh assessment did not reproduce the stored columns. Job ids only.
    pub mismatched: Vec<String>,
    /// Not comparable: the job was edited or got new facts since the result was stored.
    pub skipped: usize,
}

/// Rescores up to `batch_size` jobs whose current result was made under another
/// config hash or engine version. Each job is replaced only if it still holds the
/// result that was read.
pub async fn rescore_stale(
    pool: &SqlitePool,
    config: &EngineConfig,
    batch_size: u32,
    now: DateTime<Utc>,
) -> anyhow::Result<RescoreReport> {
    let config_hash = config.config_hash();
    let stale: Vec<(String, String)> = sqlx::query_as(
        "SELECT j.id, j.fit_id FROM jobs j JOIN job_fit f ON f.id = j.fit_id
         WHERE f.config_hash <> ?1 OR f.engine_version <> ?2
         ORDER BY j.created_at, j.id LIMIT ?3",
    )
    .bind(&config_hash)
    .bind(i64::from(ENGINE_VERSION))
    .bind(i64::from(batch_size))
    .fetch_all(pool)
    .await?;

    let mut report = RescoreReport {
        selected: stale.len(),
        ..RescoreReport::default()
    };
    for (job_id, replaced_fit_id) in stale {
        let Some(prepared) = run::assess_job(pool, config, &job_id, now).await? else {
            report.stale += 1;
            continue;
        };
        match run::commit_replacing(pool, &prepared, Some(&replaced_fit_id)).await? {
            CommitOutcome::Written => report.written += 1,
            CommitOutcome::Stale => report.stale += 1,
        }
    }
    Ok(report)
}

/// The hourly pass: score unassessed jobs in shadow mode, then rescore stale results.
pub async fn run_hourly(
    pool: &SqlitePool,
    config: &EngineConfig,
    batch_size: u32,
    now: DateTime<Utc>,
) -> anyhow::Result<HourlyReport> {
    let shadow = run::run_shadow_batch(pool, config, batch_size, now).await?;
    let rescore = rescore_stale(pool, config, batch_size, now).await?;
    Ok(HourlyReport { shadow, rescore })
}

/// job id, inputs, facts id, verdict, primary rule, matched rules, flags, parts,
/// score, engine version.
type StoredRow = (
    String,
    String,
    Option<String>,
    String,
    Option<String>,
    String,
    String,
    Option<String>,
    Option<f64>,
    i64,
);

/// Replays up to `sample` random stored results made under the current config and
/// engine. Each is assessed again from its job and the stored facts, and the
/// result is compared column by column. Writes nothing.
pub async fn replay_check(
    pool: &SqlitePool,
    config: &EngineConfig,
    sample: u32,
    now: DateTime<Utc>,
) -> anyhow::Result<ReplayReport> {
    let config_hash = config.config_hash();
    let rows: Vec<StoredRow> = sqlx::query_as(
        "SELECT j.id, f.inputs_json, f.facts_id, f.verdict, f.primary_rule,
                f.matched_rules_json, f.flags_json, f.parts_json, f.score, f.engine_version
         FROM jobs j JOIN job_fit f ON f.id = j.fit_id
         WHERE f.config_hash = ?1 AND f.engine_version = ?2
         ORDER BY RANDOM() LIMIT ?3",
    )
    .bind(&config_hash)
    .bind(i64::from(ENGINE_VERSION))
    .bind(i64::from(sample))
    .fetch_all(pool)
    .await?;

    let mut report = ReplayReport {
        checked: rows.len(),
        ..ReplayReport::default()
    };
    for (
        job_id,
        inputs_json,
        stored_facts,
        verdict,
        primary_rule,
        matched,
        flags,
        parts,
        score,
        engine,
    ) in rows
    {
        let stored = ResultColumns {
            engine_version: engine,
            verdict,
            primary_rule,
            matched_rules_json: matched,
            flags_json: flags,
            parts_json: parts,
            score,
        };
        let Some(prepared) = run::assess_job(pool, config, &job_id, now).await? else {
            report.skipped += 1;
            continue;
        };
        let stored_input: Option<String> = serde_json::from_str::<serde_json::Value>(&inputs_json)?
            .get("input_hash")
            .and_then(|value| value.as_str())
            .map(str::to_string);
        // The job was edited, or it has newer facts: the stored result is not
        // comparable with a fresh one. The rescore/shadow passes deal with it.
        if stored_input.as_deref() != Some(prepared.input_hash.as_str())
            || prepared.facts_id != stored_facts
        {
            report.skipped += 1;
            continue;
        }
        if run::result_columns(&prepared.result)? == stored {
            report.matched += 1;
        } else {
            report.mismatched.push(job_id);
        }
    }
    Ok(report)
}

/// The engine config from the profile files, as the rest of the app reads them.
pub async fn engine_config(state: &AppState) -> EngineConfig {
    let profile = load_effective_profile(&state.pool, &state.config.data_dir).await;
    EngineConfig::build(
        &profile.targeting.unwrap_or_default(),
        profile.skills.as_ref(),
    )
}

/// The hourly job for the scheduler.
pub async fn run_hourly_job(state: &AppState) -> anyhow::Result<HourlyReport> {
    let config = engine_config(state).await;
    let report = run_hourly(&state.pool, &config, HOURLY_BATCH, Utc::now()).await?;
    tracing::info!(
        selected = report.shadow.selected,
        written = report.shadow.written,
        rescore_selected = report.rescore.selected,
        rescore_written = report.rescore.written,
        "fit hourly batch done"
    );
    Ok(report)
}

/// The nightly job for the scheduler. A mismatch is logged as an error.
pub async fn run_nightly_job(state: &AppState) -> anyhow::Result<ReplayReport> {
    let config = engine_config(state).await;
    let report = replay_check(&state.pool, &config, REPLAY_SAMPLE, Utc::now()).await?;
    if report.mismatched.is_empty() {
        tracing::info!(
            checked = report.checked,
            matched = report.matched,
            skipped = report.skipped,
            "fit replay check passed"
        );
    } else {
        tracing::error!(
            checked = report.checked,
            mismatched = report.mismatched.len(),
            job_ids = ?report.mismatched,
            "fit replay check: stored results do not reproduce"
        );
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;
    use serde_json::{json, Value};

    use super::*;
    use crate::profile::TargetingConfig;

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

    async fn add_job(pool: &SqlitePool, id: &str) {
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, location,
                               workplace_type, jd_text)
             VALUES (?1, ?2, ?3, 'Acme', 'Platform Engineer', 'manual', 'Remote (US)', 'remote',
                     'Run Kubernetes clusters.')",
        )
        .bind(id)
        .bind(format!("key-{id}"))
        .bind(format!("https://jobs.example/{id}"))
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

    async fn current_hash(pool: &SqlitePool, job_id: &str) -> String {
        sqlx::query_scalar(
            "SELECT f.config_hash FROM jobs j JOIN job_fit f ON f.id = j.fit_id WHERE j.id = ?1",
        )
        .bind(job_id)
        .fetch_one(pool)
        .await
        .expect("a current result")
    }

    #[tokio::test]
    async fn a_config_change_rescores_each_job_once_and_calls_no_model() {
        let pool = pool().await;
        add_job(&pool, "job-1").await;
        let before = config(json!({}));
        let after = config(json!({ "fit": { "stretch_cap": 40 } }));
        assert_ne!(before.config_hash(), after.config_hash());
        run::run_shadow_batch(&pool, &before, 25, now())
            .await
            .unwrap();

        let first = rescore_stale(&pool, &after, 25, now()).await.unwrap();
        assert_eq!(
            first,
            RescoreReport {
                selected: 1,
                written: 1,
                stale: 0
            }
        );
        assert_eq!(current_hash(&pool, "job-1").await, after.config_hash());
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM job_fit").await, 2);
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM fit_configs").await, 2);
        // No facts were extracted: the rescore used none, and no model was asked.
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM job_facts").await, 0);

        let second = rescore_stale(&pool, &after, 25, now()).await.unwrap();
        assert_eq!(second, RescoreReport::default());
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM job_fit").await, 2);
    }

    #[tokio::test]
    async fn an_engine_version_change_rescores_the_job() {
        let pool = pool().await;
        add_job(&pool, "job-1").await;
        let cfg = config(json!({}));
        run::run_shadow_batch(&pool, &cfg, 25, now()).await.unwrap();
        // The row was made by an older engine.
        sqlx::query("UPDATE job_fit SET engine_version = 0")
            .execute(&pool)
            .await
            .unwrap();

        let report = rescore_stale(&pool, &cfg, 25, now()).await.unwrap();
        assert_eq!((report.selected, report.written), (1, 1));
        let engine: i64 = sqlx::query_scalar(
            "SELECT f.engine_version FROM jobs j JOIN job_fit f ON f.id = j.fit_id WHERE j.id = 'job-1'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(engine, i64::from(ENGINE_VERSION));
    }

    #[tokio::test]
    async fn a_rescore_does_not_overwrite_a_result_claimed_meanwhile() {
        let pool = pool().await;
        add_job(&pool, "job-1").await;
        let before = config(json!({}));
        let after = config(json!({ "fit": { "stretch_cap": 40 } }));
        run::run_shadow_batch(&pool, &before, 25, now())
            .await
            .unwrap();
        let replaced: String = sqlx::query_scalar("SELECT fit_id FROM jobs WHERE id = 'job-1'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let prepared = run::assess_job(&pool, &after, "job-1", now())
            .await
            .unwrap()
            .expect("the job exists");
        // Another run replaced the result while this one was being assessed.
        sqlx::query("UPDATE jobs SET fit_id = 'claimed-elsewhere' WHERE id = 'job-1'")
            .execute(&pool)
            .await
            .unwrap();

        assert_eq!(
            run::commit_replacing(&pool, &prepared, Some(&replaced))
                .await
                .unwrap(),
            CommitOutcome::Stale
        );
        assert_eq!(count(&pool, "SELECT COUNT(*) FROM job_fit").await, 1);
    }

    #[tokio::test]
    async fn the_hourly_pass_scores_new_jobs_and_rescores_old_ones() {
        let pool = pool().await;
        add_job(&pool, "job-1").await;
        run::run_shadow_batch(&pool, &config(json!({})), 25, now())
            .await
            .unwrap();
        add_job(&pool, "job-2").await;
        let after = config(json!({ "fit": { "stretch_cap": 40 } }));

        let report = run_hourly(&pool, &after, 25, now()).await.unwrap();
        assert_eq!((report.shadow.selected, report.shadow.written), (1, 1));
        assert_eq!((report.rescore.selected, report.rescore.written), (1, 1));
        assert_eq!(current_hash(&pool, "job-1").await, after.config_hash());
        assert_eq!(current_hash(&pool, "job-2").await, after.config_hash());
    }

    #[tokio::test]
    async fn replay_reproduces_a_stored_result() {
        let pool = pool().await;
        add_job(&pool, "job-1").await;
        let cfg = config(json!({}));
        run::run_shadow_batch(&pool, &cfg, 25, now()).await.unwrap();

        let report = replay_check(&pool, &cfg, 10, now()).await.unwrap();
        assert_eq!(
            report,
            ReplayReport {
                checked: 1,
                matched: 1,
                mismatched: vec![],
                skipped: 0
            }
        );
    }

    #[tokio::test]
    async fn replay_flags_a_stored_result_that_does_not_reproduce() {
        let pool = pool().await;
        add_job(&pool, "job-1").await;
        let cfg = config(json!({}));
        run::run_shadow_batch(&pool, &cfg, 25, now()).await.unwrap();
        sqlx::query("UPDATE job_fit SET score = COALESCE(score, 0) + 1")
            .execute(&pool)
            .await
            .unwrap();

        let report = replay_check(&pool, &cfg, 10, now()).await.unwrap();
        assert_eq!(report.checked, 1);
        assert_eq!(report.matched, 0);
        assert_eq!(report.mismatched, vec!["job-1".to_string()]);
    }

    #[tokio::test]
    async fn replay_only_checks_results_made_under_the_current_config() {
        let pool = pool().await;
        add_job(&pool, "job-1").await;
        run::run_shadow_batch(&pool, &config(json!({})), 25, now())
            .await
            .unwrap();

        let other = config(json!({ "fit": { "stretch_cap": 40 } }));
        let report = replay_check(&pool, &other, 10, now()).await.unwrap();
        assert_eq!(report, ReplayReport::default());
    }

    #[tokio::test]
    async fn replay_skips_a_job_edited_since_its_result() {
        let pool = pool().await;
        add_job(&pool, "job-1").await;
        let cfg = config(json!({}));
        run::run_shadow_batch(&pool, &cfg, 25, now()).await.unwrap();
        sqlx::query(
            "UPDATE jobs SET jd_text = 'Run Kubernetes clusters and Rust.' WHERE id = 'job-1'",
        )
        .execute(&pool)
        .await
        .unwrap();

        let report = replay_check(&pool, &cfg, 10, now()).await.unwrap();
        assert_eq!(
            report,
            ReplayReport {
                checked: 1,
                matched: 0,
                mismatched: vec![],
                skipped: 1
            }
        );
    }
}
