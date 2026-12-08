//! Stored posting facts (fit engine, PR 2): the input hash, the current facts of a
//! job, inserts and the failure count. `job_facts` is append-only. A new
//! extraction is a new row, and the current facts are the newest `ok` row with
//! this job's input hash and a schema version the engine accepts.

use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

use crate::{
    ai::{ExtractedJobFacts, QuoteReport, FACTS_SCHEMA_VERSION},
    db::{new_id, now_iso},
    fit::shortlist::{self, Candidate},
};

/// The job fields extraction reads. The raw stored values are hashed, so a
/// change to the posting clean-up rules does not change the hash.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HashInputs<'a> {
    pub company: &'a str,
    pub title: &'a str,
    pub location: Option<&'a str>,
    pub workplace_type: Option<&'a str>,
    /// The stored description (`jobs.jd_text`); a missing one hashes as empty.
    pub description: &'a str,
}

/// SHA-256 over the fields, each length-prefixed, with a tag for a missing
/// value, so no two different inputs share an encoding.
pub fn input_hash(inputs: &HashInputs<'_>) -> String {
    let mut h = Sha256::new();
    let mut put = |value: Option<&str>| match value {
        None => h.update([0u8]),
        Some(text) => {
            h.update([1u8]);
            h.update((text.len() as u64).to_be_bytes());
            h.update(text.as_bytes());
        }
    };
    put(Some(inputs.company));
    put(Some(inputs.title));
    put(inputs.location);
    put(inputs.workplace_type);
    put(Some(inputs.description));
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// The input hash of a stored job, or `None` when there is no such job.
pub async fn job_input_hash(pool: &SqlitePool, job_id: &str) -> sqlx::Result<Option<String>> {
    type JobRow = (
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let row: Option<JobRow> = sqlx::query_as(
        "SELECT company, title, location, workplace_type, jd_text FROM jobs WHERE id = ?1",
    )
    .bind(job_id)
    .fetch_optional(pool)
    .await?;
    Ok(
        row.map(|(company, title, location, workplace_type, description)| {
            input_hash(&HashInputs {
                company: &company,
                title: &title,
                location: location.as_deref(),
                workplace_type: workplace_type.as_deref(),
                description: description.as_deref().unwrap_or(""),
            })
        }),
    )
}

/// A stored extraction that passed the checks.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredFacts {
    pub id: String,
    pub schema_version: u32,
    pub prompt_version: String,
    pub model: String,
    pub seed: Option<u32>,
    pub facts: ExtractedJobFacts,
    pub quotes: QuoteReport,
    /// The posting text the model read.
    pub posting_text: String,
    pub truncated: bool,
}

/// The newest `ok` row for this job and input hash, at the current schema
/// version or later. Rows of an older schema are kept but not current.
pub async fn current_facts(
    pool: &SqlitePool,
    job_id: &str,
    input_hash: &str,
) -> anyhow::Result<Option<StoredFacts>> {
    type Row = (
        String,
        i64,
        String,
        String,
        Option<i64>,
        String,
        String,
        String,
        i64,
    );
    let row: Option<Row> = sqlx::query_as(
        "SELECT id, schema_version, prompt_version, model, seed, facts_json, quote_report_json,
                posting_text, truncated
         FROM job_facts
         WHERE job_id = ?1 AND input_hash = ?2 AND status = 'ok' AND schema_version >= ?3
         ORDER BY created_at DESC, rowid DESC
         LIMIT 1",
    )
    .bind(job_id)
    .bind(input_hash)
    .bind(i64::from(FACTS_SCHEMA_VERSION))
    .fetch_optional(pool)
    .await?;
    let Some((id, schema_version, prompt_version, model, seed, facts, quotes, posting, truncated)) =
        row
    else {
        return Ok(None);
    };
    Ok(Some(StoredFacts {
        id,
        schema_version: u32::try_from(schema_version)?,
        prompt_version,
        model,
        seed: seed.map(u32::try_from).transpose()?,
        facts: serde_json::from_str(&facts)?,
        quotes: serde_json::from_str(&quotes)?,
        posting_text: posting,
        truncated: truncated != 0,
    }))
}

/// The outcome of one extraction.
#[derive(Debug, Clone, PartialEq)]
pub enum FactsOutcome {
    Ok {
        facts: Box<ExtractedJobFacts>,
        quotes: QuoteReport,
    },
    /// No usable facts. The code names why (for example `extraction_failed`).
    Failed { error_code: String },
}

/// One extraction to store. The schema version written is the engine's.
#[derive(Debug, Clone, PartialEq)]
pub struct NewFacts<'a> {
    pub job_id: &'a str,
    pub input_hash: &'a str,
    pub prompt_version: &'a str,
    pub model: &'a str,
    pub seed: Option<u32>,
    /// The posting text the model read (as checked).
    pub posting_text: &'a str,
    pub truncated: bool,
    pub outcome: FactsOutcome,
}

/// Appends one extraction. Returns its id.
pub async fn insert_facts(pool: &SqlitePool, new: &NewFacts<'_>) -> anyhow::Result<String> {
    fn json<T: Serialize>(value: &T) -> anyhow::Result<String> {
        Ok(serde_json::to_string(value)?)
    }
    let (status, error_code, facts_json, quote_json) = match &new.outcome {
        FactsOutcome::Ok { facts, quotes } => ("ok", None, Some(json(facts)?), Some(json(quotes)?)),
        FactsOutcome::Failed { error_code } => ("failed", Some(error_code.clone()), None, None),
    };
    let id = new_id();
    sqlx::query(
        "INSERT INTO job_facts (id, job_id, input_hash, schema_version, prompt_version, model, seed,
                                status, error_code, facts_json, quote_report_json, posting_text,
                                truncated, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
    )
    .bind(&id)
    .bind(new.job_id)
    .bind(new.input_hash)
    .bind(i64::from(FACTS_SCHEMA_VERSION))
    .bind(new.prompt_version)
    .bind(new.model)
    .bind(new.seed.map(i64::from))
    .bind(status)
    .bind(error_code)
    .bind(facts_json)
    .bind(quote_json)
    .bind(new.posting_text)
    .bind(i64::from(new.truncated))
    .bind(now_iso())
    .execute(pool)
    .await?;
    Ok(id)
}

/// Failed extractions for this job and input hash. An edit to the posting starts
/// a new count, because the hash changes.
pub async fn failure_count(pool: &SqlitePool, job_id: &str, input_hash: &str) -> sqlx::Result<i64> {
    sqlx::query_scalar(
        "SELECT COUNT(*) FROM job_facts WHERE job_id = ?1 AND input_hash = ?2 AND status = 'failed'",
    )
    .bind(job_id)
    .bind(input_hash)
    .fetch_one(pool)
    .await
}

/// The shortlist for one day. Reads the day's picks, takes the best eligible
/// current results scored in `[start, end)`, and writes them, all in one
/// transaction. Returns the picks written. Picks already on the day count
/// against `cap`, and a job is picked at most once ever (`daily_picks.job_id`).
pub async fn build_day_picks(
    pool: &SqlitePool,
    day: NaiveDate,
    window: (DateTime<Utc>, DateTime<Utc>),
    cap: u32,
    min_score: u32,
) -> anyhow::Result<Vec<Candidate>> {
    let day_key = shortlist::day_key(day);
    let stamp = |at: DateTime<Utc>| at.to_rfc3339_opts(SecondsFormat::Millis, true);
    let mut tx = pool.begin().await?;

    let taken: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM daily_picks WHERE day = ?1")
        .bind(&day_key)
        .fetch_one(&mut *tx)
        .await?;
    let rows: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT j.id, f.id, CAST(f.score AS INTEGER)
         FROM jobs j JOIN job_fit f ON f.id = j.fit_id
         WHERE f.score IS NOT NULL AND f.verdict IN ('pass', 'stretch')
           AND f.created_at >= ?1 AND f.created_at < ?2
           AND NOT EXISTS (SELECT 1 FROM daily_picks p WHERE p.job_id = j.id)",
    )
    .bind(stamp(window.0))
    .bind(stamp(window.1))
    .fetch_all(&mut *tx)
    .await?;
    let candidates: Vec<Candidate> = rows
        .into_iter()
        .map(|(job_id, fit_id, score)| Candidate {
            job_id,
            fit_id,
            score: u32::try_from(score).unwrap_or(0),
        })
        .collect();

    let chosen = shortlist::select(
        &candidates,
        usize::try_from(taken).unwrap_or(usize::MAX),
        cap,
        min_score,
    );
    for (index, pick) in chosen.iter().enumerate() {
        let rank = taken + i64::try_from(index)? + 1;
        sqlx::query(
            "INSERT INTO daily_picks (id, day, job_id, rank, fit_id, score)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )
        .bind(new_id())
        .bind(&day_key)
        .bind(&pick.job_id)
        .bind(rank)
        .bind(&pick.fit_id)
        .bind(f64::from(pick.score))
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(chosen)
}

/// Quality numbers for one source: its current results by verdict, how many
/// reached `min_score`, and how many were ever picked. Sources with no
/// current results are left out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SourceQuality {
    pub source_type: String,
    /// The source row, for an ATS board or a discovery source. `None` otherwise.
    pub source_id: Option<String>,
    /// Jobs whose current result came from this source.
    pub assessed: i64,
    pub pass: i64,
    pub stretch: i64,
    pub drop: i64,
    pub unscored: i64,
    /// Current results with a score at or above `min_score`.
    pub at_min_score: i64,
    /// Jobs from this source that were picked on any day.
    pub picked: i64,
}

/// The per-source quality counts, sorted by source type and then source id.
pub async fn source_quality(pool: &SqlitePool, min_score: u32) -> sqlx::Result<Vec<SourceQuality>> {
    type Row = (String, Option<String>, i64, i64, i64, i64, i64, i64, i64);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT j.source_type, j.source_id,
                COUNT(*),
                COALESCE(SUM(f.verdict = 'pass'), 0),
                COALESCE(SUM(f.verdict = 'stretch'), 0),
                COALESCE(SUM(f.verdict = 'drop'), 0),
                COALESCE(SUM(f.verdict = 'unscored'), 0),
                COALESCE(SUM(f.score >= ?1), 0),
                COALESCE(SUM(EXISTS (SELECT 1 FROM daily_picks p WHERE p.job_id = j.id)), 0)
         FROM jobs j JOIN job_fit f ON f.id = j.fit_id
         GROUP BY j.source_type, j.source_id
         ORDER BY j.source_type, j.source_id",
    )
    .bind(i64::from(min_score))
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(
            |(source_type, source_id, assessed, pass, stretch, drop, unscored, at_min, picked)| {
                SourceQuality {
                    source_type,
                    source_id,
                    assessed,
                    pass,
                    stretch,
                    drop,
                    unscored,
                    at_min_score: at_min,
                    picked,
                }
            },
        )
        .collect())
}

#[cfg(test)]
mod shortlist_store_tests {
    use chrono::TimeZone;

    use super::*;

    fn at(day: u32, hour: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, day, hour, 0, 0)
            .single()
            .expect("a utc instant")
    }

    async fn pool() -> SqlitePool {
        let pool = crate::db::init_pool("sqlite::memory:")
            .await
            .expect("an in-memory pool");
        for id in ["s1", "s2"] {
            sqlx::query(
                "INSERT INTO sources (id, company, provider, careers_url) VALUES (?1, 'Acme', 'greenhouse', 'https://jobs.example')",
            )
            .bind(id)
            .execute(&pool)
            .await
            .expect("a source");
        }
        pool
    }

    /// Adds a job with a current result: `verdict`, `score`, scored at `scored`.
    async fn add_scored(
        pool: &SqlitePool,
        job: &str,
        source: (&str, Option<&str>),
        verdict: &str,
        score: Option<f64>,
        scored: &str,
    ) {
        sqlx::query(
            "INSERT OR IGNORE INTO fit_configs (config_hash, canonical_json) VALUES ('c', '{}')",
        )
        .execute(pool)
        .await
        .expect("a config");
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, source_id)
             VALUES (?1, ?1, ?2, 'Acme', 'Platform Engineer', ?3, ?4)",
        )
        .bind(job)
        .bind(format!("https://jobs.example/{job}"))
        .bind(source.0)
        .bind(source.1)
        .execute(pool)
        .await
        .expect("a job");
        let fit = format!("fit-{job}");
        sqlx::query(
            "INSERT INTO job_fit (id, job_id, config_hash, engine_version, inputs_json, verdict,
                                  score, created_at)
             VALUES (?1, ?2, 'c', 1, '{}', ?3, ?4, ?5)",
        )
        .bind(&fit)
        .bind(job)
        .bind(verdict)
        .bind(score)
        .bind(scored)
        .execute(pool)
        .await
        .expect("a fit result");
        sqlx::query("UPDATE jobs SET fit_id = ?2, fit_score = ?3 WHERE id = ?1")
            .bind(job)
            .bind(&fit)
            .bind(score)
            .execute(pool)
            .await
            .expect("the current result");
    }

    #[tokio::test]
    async fn the_day_takes_the_best_in_its_window_and_respects_the_cap() {
        let pool = pool().await;
        let inside = "2026-12-07T08:00:00.000Z";
        add_scored(
            &pool,
            "a",
            ("ats_board", Some("s1")),
            "pass",
            Some(80.0),
            inside,
        )
        .await;
        add_scored(
            &pool,
            "b",
            ("ats_board", Some("s1")),
            "pass",
            Some(95.0),
            inside,
        )
        .await;
        add_scored(
            &pool,
            "c",
            ("ats_board", Some("s1")),
            "stretch",
            Some(70.0),
            inside,
        )
        .await;
        add_scored(
            &pool,
            "low",
            ("ats_board", Some("s1")),
            "pass",
            Some(40.0),
            inside,
        )
        .await;
        // Scored outside the window: not a candidate for this day.
        add_scored(
            &pool,
            "old",
            ("ats_board", Some("s1")),
            "pass",
            Some(99.0),
            "2026-12-06T08:00:00.000Z",
        )
        .await;
        let day = NaiveDate::from_ymd_opt(2026, 12, 7).expect("a date");

        let first = build_day_picks(&pool, day, (at(7, 6), at(8, 6)), 2, 60)
            .await
            .unwrap();
        let ids: Vec<&str> = first.iter().map(|p| p.job_id.as_str()).collect();
        assert_eq!(ids, ["b", "a"]);

        // A second build the same day finds the cap full and writes nothing.
        let again = build_day_picks(&pool, day, (at(7, 6), at(8, 6)), 2, 60)
            .await
            .unwrap();
        assert!(again.is_empty());

        let ranks: Vec<(String, i64)> = sqlx::query_as(
            "SELECT job_id, rank FROM daily_picks WHERE day = '2026-12-07' ORDER BY rank",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(ranks, [("b".to_string(), 1), ("a".to_string(), 2)]);
    }

    #[tokio::test]
    async fn a_picked_job_is_not_picked_again_on_a_later_day() {
        let pool = pool().await;
        add_scored(
            &pool,
            "a",
            ("manual", None),
            "pass",
            Some(90.0),
            "2026-12-07T08:00:00.000Z",
        )
        .await;
        let first = build_day_picks(
            &pool,
            NaiveDate::from_ymd_opt(2026, 12, 7).expect("a date"),
            (at(7, 6), at(8, 6)),
            5,
            60,
        )
        .await
        .unwrap();
        assert_eq!(first.len(), 1);
        let later = build_day_picks(
            &pool,
            NaiveDate::from_ymd_opt(2026, 12, 8).expect("a date"),
            (at(6, 0), at(9, 0)),
            5,
            60,
        )
        .await
        .unwrap();
        // The window covers its scoring time, so only the once-only rule keeps it out.
        let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM daily_picks")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(rows, 1);
        assert!(later.is_empty());
    }

    #[tokio::test]
    async fn source_quality_counts_each_verdict_and_pick_per_source() {
        let pool = pool().await;
        let t = "2026-12-07T08:00:00.000Z";
        add_scored(&pool, "a", ("ats_board", Some("s1")), "pass", Some(80.0), t).await;
        add_scored(
            &pool,
            "b",
            ("ats_board", Some("s1")),
            "stretch",
            Some(50.0),
            t,
        )
        .await;
        add_scored(&pool, "c", ("ats_board", Some("s1")), "drop", None, t).await;
        add_scored(&pool, "d", ("ats_board", Some("s2")), "unscored", None, t).await;
        add_scored(&pool, "e", ("manual", None), "pass", Some(61.0), t).await;
        build_day_picks(
            &pool,
            NaiveDate::from_ymd_opt(2026, 12, 7).expect("a date"),
            (at(7, 6), at(8, 6)),
            1,
            60,
        )
        .await
        .unwrap();

        let quality = source_quality(&pool, 60).await.unwrap();
        let row = |source_type: &str, source_id: Option<&str>, counts: [i64; 7]| SourceQuality {
            source_type: source_type.into(),
            source_id: source_id.map(str::to_string),
            assessed: counts[0],
            pass: counts[1],
            stretch: counts[2],
            drop: counts[3],
            unscored: counts[4],
            at_min_score: counts[5],
            picked: counts[6],
        };
        assert_eq!(
            quality,
            [
                row("ats_board", Some("s1"), [3, 1, 1, 1, 0, 1, 1]),
                row("ats_board", Some("s2"), [1, 0, 0, 0, 1, 0, 0]),
                row("manual", None, [1, 1, 0, 0, 0, 1, 0]),
            ]
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{ExtractedJobFacts, Quoted, WorkMode};

    fn inputs() -> HashInputs<'static> {
        HashInputs {
            company: "Acme",
            title: "Platform Engineer",
            location: Some("Remote (US)"),
            workplace_type: Some("remote"),
            description: "Run Kubernetes clusters.",
        }
    }

    #[test]
    fn the_hash_is_stable_and_follows_every_job_field() {
        let base = input_hash(&inputs());
        assert_eq!(base, input_hash(&inputs()));
        assert_eq!(base.len(), 64);
        let changes = [
            HashInputs {
                company: "Acme Two",
                ..inputs()
            },
            HashInputs {
                title: "SRE",
                ..inputs()
            },
            HashInputs {
                location: Some("Springfield"),
                ..inputs()
            },
            HashInputs {
                location: None,
                ..inputs()
            },
            HashInputs {
                workplace_type: Some("hybrid"),
                ..inputs()
            },
            HashInputs {
                description: "Run Kubernetes clusters. ",
                ..inputs()
            },
        ];
        for changed in changes {
            assert_ne!(input_hash(&changed), base, "{changed:?}");
        }
        // Missing and empty are different values, and so are split fields.
        let empty = HashInputs {
            location: Some(""),
            ..inputs()
        };
        let missing = HashInputs {
            location: None,
            ..inputs()
        };
        assert_ne!(input_hash(&empty), input_hash(&missing));
        let shifted = HashInputs {
            company: "Acm",
            title: "ePlatform Engineer",
            ..inputs()
        };
        assert_ne!(input_hash(&shifted), base);
    }

    async fn seeded_pool() -> SqlitePool {
        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, location, workplace_type, jd_text)
             VALUES ('job-1', 'k1', 'https://jobs.example/1', 'Acme', 'Platform Engineer', 'manual',
                     'Remote (US)', 'remote', 'Run Kubernetes clusters.')",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    #[tokio::test]
    async fn the_db_hash_moves_only_with_job_fields() {
        let pool = seeded_pool().await;
        let before = job_input_hash(&pool, "job-1").await.unwrap().unwrap();
        assert_eq!(job_input_hash(&pool, "missing").await.unwrap(), None);

        // Workflow columns are not extraction inputs.
        sqlx::query(
            "UPDATE jobs SET updated_at = '2031-01-01T00:00:00.000Z', triage_status = 'skipped',
                             archived_at = '2031-01-02T00:00:00.000Z' WHERE id = 'job-1'",
        )
        .execute(&pool)
        .await
        .unwrap();
        assert_eq!(
            job_input_hash(&pool, "job-1").await.unwrap().unwrap(),
            before
        );

        sqlx::query(
            "UPDATE jobs SET jd_text = 'Run Kubernetes clusters and Rust.' WHERE id = 'job-1'",
        )
        .execute(&pool)
        .await
        .unwrap();
        let after = job_input_hash(&pool, "job-1").await.unwrap().unwrap();
        assert_ne!(after, before);

        sqlx::query("UPDATE jobs SET title = 'Senior Platform Engineer' WHERE id = 'job-1'")
            .execute(&pool)
            .await
            .unwrap();
        assert_ne!(
            job_input_hash(&pool, "job-1").await.unwrap().unwrap(),
            after
        );
    }

    fn ok_facts(label: &str) -> ExtractedJobFacts {
        ExtractedJobFacts {
            role_title: Some(Quoted {
                value: label.into(),
                quote: label.into(),
            }),
            seniority: None,
            min_years_exp: None,
            locations: vec![],
            work_mode: Some(Quoted {
                value: WorkMode::Remote,
                quote: "Remote (US)".into(),
            }),
            authorization: vec![],
            must_have_skills: vec![],
            nice_to_have_skills: vec![],
            signals: vec![],
            pay: None,
            red_flags: vec![],
            summary_bullets: vec![],
        }
    }

    fn new_ok<'a>(hash: &'a str, label: &'a str) -> NewFacts<'a> {
        NewFacts {
            job_id: "job-1",
            input_hash: hash,
            prompt_version: "jd-extract/v2",
            model: "qwen3.5:9b",
            seed: Some(42),
            posting_text: "Run Kubernetes clusters.",
            truncated: false,
            outcome: FactsOutcome::Ok {
                facts: Box::new(ok_facts(label)),
                quotes: QuoteReport {
                    checked: 2,
                    matched: 2,
                    ..QuoteReport::default()
                },
            },
        }
    }

    #[tokio::test]
    async fn facts_are_appended_and_the_newest_ok_row_is_current() {
        let pool = seeded_pool().await;
        let hash = job_input_hash(&pool, "job-1").await.unwrap().unwrap();
        assert!(current_facts(&pool, "job-1", &hash)
            .await
            .unwrap()
            .is_none());

        insert_facts(&pool, &new_ok(&hash, "Platform Engineer"))
            .await
            .unwrap();
        let first = current_facts(&pool, "job-1", &hash).await.unwrap().unwrap();
        assert_eq!(first.facts, ok_facts("Platform Engineer"));
        assert_eq!(first.schema_version, FACTS_SCHEMA_VERSION);
        assert_eq!((first.model.as_str(), first.seed), ("qwen3.5:9b", Some(42)));
        assert_eq!(first.quotes.matched, 2);
        assert_eq!(first.posting_text, "Run Kubernetes clusters.");

        // A later read for the same hash is a new row; the newest one is current.
        insert_facts(&pool, &new_ok(&hash, "Platform Lead"))
            .await
            .unwrap();
        let second = current_facts(&pool, "job-1", &hash).await.unwrap().unwrap();
        assert_eq!(second.facts, ok_facts("Platform Lead"));
        assert_ne!(second.id, first.id);
        let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM job_facts WHERE job_id = 'job-1'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(rows, 2);

        // Another posting text has its own hash, so the old facts are not current for it.
        assert!(current_facts(&pool, "job-1", "other-hash")
            .await
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn an_older_schema_row_is_kept_but_not_current() {
        let pool = seeded_pool().await;
        let hash = job_input_hash(&pool, "job-1").await.unwrap().unwrap();
        sqlx::query(
            "INSERT INTO job_facts (id, job_id, input_hash, schema_version, prompt_version, model,
                                    status, facts_json, quote_report_json, posting_text)
             VALUES ('old-1', 'job-1', ?1, 1, 'jd-extract/v1', 'm', 'ok', ?2, ?3, 'x')",
        )
        .bind(&hash)
        .bind(serde_json::to_string(&ok_facts("Old")).unwrap())
        .bind(serde_json::to_string(&QuoteReport::default()).unwrap())
        .execute(&pool)
        .await
        .unwrap();
        assert!(current_facts(&pool, "job-1", &hash)
            .await
            .unwrap()
            .is_none());
        let kept: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM job_facts WHERE id = 'old-1'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(kept, 1);
    }

    #[tokio::test]
    async fn failures_are_counted_per_input_hash() {
        let pool = seeded_pool().await;
        let hash = job_input_hash(&pool, "job-1").await.unwrap().unwrap();
        assert_eq!(failure_count(&pool, "job-1", &hash).await.unwrap(), 0);
        for _ in 0..2 {
            insert_facts(
                &pool,
                &NewFacts {
                    outcome: FactsOutcome::Failed {
                        error_code: "extraction_failed".into(),
                    },
                    ..new_ok(&hash, "x")
                },
            )
            .await
            .unwrap();
        }
        assert_eq!(failure_count(&pool, "job-1", &hash).await.unwrap(), 2);
        // A failure is not a current result.
        assert!(current_facts(&pool, "job-1", &hash)
            .await
            .unwrap()
            .is_none());

        // The posting changed: the count starts again for the new hash.
        sqlx::query("UPDATE jobs SET jd_text = 'New text' WHERE id = 'job-1'")
            .execute(&pool)
            .await
            .unwrap();
        let new_hash = job_input_hash(&pool, "job-1").await.unwrap().unwrap();
        assert_eq!(failure_count(&pool, "job-1", &new_hash).await.unwrap(), 0);
    }
}
