//! The nightly run. At `DISCOVERY_START_UTC`, each user whose targets turn
//! discovery on gets one run, one user after another, until the window closes.
//! A start that is missed, because the app was down or the host asleep for the
//! whole window, waits for the next night. So does a restart during the
//! window, which would otherwise start the nightly caps again.
//!
//! A run makes requests only for what is switched on. The job APIs and HN are
//! read and their hits stored through the posting guard (`hits`). The ATS index
//! and board probe run only when `discovery.sources.ats_index` is on. Otherwise
//! a run with nothing switched on makes no request.

use std::{future::Future, time::Duration};

use chrono::{DateTime, Days, NaiveTime, TimeDelta, Utc};
use sqlx::SqlitePool;
use tokio::time::Instant;

use super::{
    ats_index,
    filter::TargetFilter,
    hits,
    policy::Fetcher,
    probe,
    settings::{self, DiscoveryConfig},
    sources::{arbeitnow, himalayas, hn, Api, Search, SourceId},
    store::{self, Counts, RunStatus, SourceState},
};
use crate::{
    error::AppError,
    profile::{load_effective_profile, TargetingConfig},
    scheduler::scheduled_states,
    state::AppState,
};

/// How often the wait for a start looks at the clock again. A timer can stand
/// still while the host sleeps.
const LOOK_AGAIN: Duration = Duration::from_secs(60);
/// How long past the window a run that ignores its deadline is left before it
/// is dropped.
const GRACE: Duration = Duration::from_secs(300);

/// The first start strictly after `now`.
fn next_start(now: DateTime<Utc>, start_minute: u16) -> DateTime<Utc> {
    let today = now.date_naive().and_time(NaiveTime::MIN).and_utc()
        + TimeDelta::minutes(start_minute.into());
    if today > now {
        today
    } else {
        today + Days::new(1)
    }
}

/// Runs every night until the app stops.
pub async fn nightly(state: AppState) {
    // A run a restart cut off must not show as running until the next night.
    for (user_id, user) in scheduled_states(&state).await {
        if let Err(err) = store::close_interrupted_runs(&user.pool, Utc::now()).await {
            tracing::warn!(user_id = %user_id, error = %err, "could not close old discovery runs");
        }
    }
    let config = &state.config.discovery;
    let window = TimeDelta::minutes(config.window_minutes.into());
    let mut after = Utc::now();
    loop {
        let start = next_start(after, config.start_minute_utc);
        while let Ok(wait) = (start - Utc::now()).to_std() {
            if wait.is_zero() {
                break;
            }
            tokio::time::sleep(wait.min(LOOK_AGAIN)).await;
        }
        let ends = start + window;
        match (ends - Utc::now()).to_std() {
            Ok(left) => run_night(&state, start, Instant::now() + left).await,
            Err(_) => tracing::warn!("missed tonight's discovery window"),
        }
        after = Utc::now().max(start);
    }
}

/// One night, for one user after another. `night` is when the window opened.
async fn run_night(state: &AppState, night: DateTime<Utc>, deadline: Instant) {
    for (user_id, user) in scheduled_states(state).await {
        if let Err(err) = run_user(&user, night, deadline).await {
            tracing::warn!(user_id = %user_id, error = %err, "discovery run failed");
        }
    }
}

async fn run_user(
    state: &AppState,
    night: DateTime<Utc>,
    deadline: Instant,
) -> Result<(), AppError> {
    // Old rows go even for a user who has since turned discovery off.
    store::expire(&state.pool, Utc::now()).await?;
    let profile = load_effective_profile(&state.pool, &state.config.data_dir).await;
    let Some(targeting) = profile.targeting.clone() else {
        return Ok(());
    };
    let enabled = targeting
        .discovery
        .as_ref()
        .is_some_and(|block| block.enabled);
    if !enabled {
        return Ok(());
    }
    if Instant::now() >= deadline {
        tracing::warn!("the discovery window closed before this user's turn");
        return Ok(());
    }
    let fetcher = Fetcher::new()
        .map_err(|e| AppError::Config(e.to_string()))?
        .until(deadline);
    let pool = state.pool.clone();
    record_run(state, night, deadline, GRACE, move |run| {
        sources(pool, targeting, run, fetcher, SourceId::api)
    })
    .await
}

/// What a run's sources work with.
pub struct Run {
    pub id: String,
    /// When the night's window opened. The nightly caps count from it.
    pub night: DateTime<Utc>,
    /// No request may start at or after this: see `Fetcher::until`.
    pub deadline: Instant,
}

/// What a run's sources did.
#[derive(Debug, Default)]
pub struct Report {
    pub counts: Counts,
    /// Why it stopped before it was done.
    pub stopped: Option<&'static str>,
}

/// The night's sources, in turn: the job APIs and HN that are switched on, then
/// the ATS index and the board probe when `discovery.sources.ats_index` is on.
/// `api` gives each source's address; the nightly run passes the live ones.
async fn sources(
    pool: SqlitePool,
    targeting: TargetingConfig,
    run: Run,
    fetcher: Fetcher,
    api: impl Fn(SourceId) -> Api,
) -> Result<Report, AppError> {
    let mut report = Report::default();
    read_apis(&pool, &targeting, &run, &fetcher, &api, &mut report).await?;
    // A source that stopped at its own cap still lets the index run. Only the
    // deadline ends the night here.
    if Instant::now() >= run.deadline {
        report.stopped = Some("deadline");
        return Ok(report);
    }

    let ats_enabled = targeting
        .discovery
        .as_ref()
        .is_some_and(|d| d.sources.ats_index);
    if ats_enabled {
        let now = Utc::now();
        let index_counts = ats_index::run(&pool, &fetcher, run.deadline, now).await?;
        report
            .counts
            .insert(ats_index::SOURCE_NAME.to_string(), index_counts);

        if Instant::now() >= run.deadline {
            report.stopped = Some("deadline");
            return Ok(report);
        }

        let probe_counts =
            probe::run(&pool, &targeting, run.night, run.deadline, Utc::now()).await?;
        report
            .counts
            .insert(probe::SOURCE_NAME.to_string(), probe_counts);

        if Instant::now() >= run.deadline {
            report.stopped = Some("deadline");
        }
    }
    Ok(report)
}

/// The job APIs and HN that are switched on, each asked in turn. Each source's
/// hits are stored through the guard, and only its counts go in the report.
/// A source that stops early (its cap, a refused call, the deadline) keeps what
/// it read, and the run is then partial.
async fn read_apis(
    pool: &SqlitePool,
    targeting: &TargetingConfig,
    run: &Run,
    fetcher: &Fetcher,
    api: &impl Fn(SourceId) -> Api,
    report: &mut Report,
) -> Result<(), AppError> {
    let Some(mut block) = targeting.discovery.clone() else {
        return Ok(());
    };
    let mut errors = Vec::new();
    settings::validate(&mut block, true, &mut errors);
    if !errors.is_empty() {
        // The role check ran when discovery was turned on. Here the block must
        // still be tidy, since its values go into URLs.
        tracing::warn!("discovery targets failed their checks; no job API was asked");
        return Ok(());
    }
    let tidied = TargetingConfig {
        discovery: Some(block.clone()),
        ..targeting.clone()
    };
    let filter = TargetFilter::new(&tidied);
    let search = Search::new(&tidied, &block);

    for source in [SourceId::Himalayas, SourceId::Arbeitnow, SourceId::Hn] {
        if !wanted(source, &block, &search) {
            continue;
        }
        if Instant::now() >= run.deadline {
            report.stopped = Some("deadline");
            break;
        }
        let base = api(source);
        let read = match source {
            SourceId::Himalayas => himalayas::read(fetcher, &base, &search).await,
            SourceId::Arbeitnow => arbeitnow::read(fetcher, &base).await,
            SourceId::Hn => {
                // HN keeps where it got to, so a night reads only new comments.
                let (read, reached) = hn::read(fetcher, &base, hn_cursor(pool).await?).await;
                let state = SourceState {
                    source: SourceId::Hn.name().to_string(),
                    cursor: Some(format!("{}:{}", reached.thread, reached.comment)),
                    last_success_at: read.stopped.is_none().then(|| store::stamp(Utc::now())),
                    last_error: read.stopped.as_ref().map(|_| "stopped".to_string()),
                    ..SourceState::default()
                };
                store::save_source_state(pool, &state, Utc::now()).await?;
                read
            }
            // Adzuna needs an admin key, and it is not in the nightly run yet.
            SourceId::Adzuna => continue,
        };
        let counts = hits::store_read(
            pool,
            &filter,
            source,
            &read,
            Some(run.id.as_str()),
            run.night,
            Utc::now(),
        )
        .await?;
        report.counts.insert(source.name().to_string(), counts);
        if read.stopped.is_some() && report.stopped.is_none() {
            report.stopped = Some("source stopped early");
        }
    }
    Ok(())
}

/// Whether a source is switched on and has something to search for. Himalayas
/// lists remote jobs only, so it needs remote jobs to be on.
fn wanted(source: SourceId, block: &DiscoveryConfig, search: &Search) -> bool {
    let on = match source {
        SourceId::Himalayas => block.sources.himalayas,
        SourceId::Arbeitnow => block.sources.arbeitnow,
        SourceId::Hn => block.sources.hn,
        SourceId::Adzuna => false,
    };
    let remote_ok = source != SourceId::Himalayas || search.include_remote;
    on && remote_ok && !search.roles.is_empty()
}

/// Where HN's reading stopped last night. A missing or unreadable cursor starts
/// from the beginning, and the store's dedupe keeps that from repeating jobs.
async fn hn_cursor(pool: &SqlitePool) -> Result<hn::Cursor, AppError> {
    let text = store::source_state(pool, SourceId::Hn.name())
        .await?
        .and_then(|state| state.cursor)
        .unwrap_or_default();
    let (thread, comment) = text.split_once(':').unwrap_or(("", ""));
    Ok(hn::Cursor {
        thread: thread.parse().unwrap_or(0),
        comment: comment.parse().unwrap_or(0),
    })
}

/// Records one user's run around `work`.
async fn record_run<F>(
    state: &AppState,
    night: DateTime<Utc>,
    deadline: Instant,
    grace: Duration,
    work: impl FnOnce(Run) -> F,
) -> Result<(), AppError>
where
    F: Future<Output = Result<Report, AppError>>,
{
    let id = store::start_run(&state.pool, Utc::now()).await?;
    let run = Run {
        id: id.clone(),
        night,
        deadline,
    };
    let done = tokio::time::timeout_at(deadline + grace, work(run)).await;
    let (status, why, counts, failure) = match done {
        Ok(Ok(report)) => {
            let status = match report.stopped {
                Some(_) => RunStatus::Partial,
                None => RunStatus::Succeeded,
            };
            (status, report.stopped, report.counts, None)
        }
        Ok(Err(err)) => (RunStatus::Failed, Some("error"), Counts::new(), Some(err)),
        Err(_) => (
            RunStatus::Failed,
            Some("overran the window"),
            Counts::new(),
            None,
        ),
    };
    store::end_run(&state.pool, &id, status, why, &counts, Utc::now()).await?;
    failure.map_or(Ok(()), Err)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::AppConfig,
        db::{init_pool, new_id},
        discovery::{
            sources::tests::{local, mock, HIMALAYAS},
            store::JobProposal,
        },
        profile::load_profile,
    };

    fn at(text: &str) -> DateTime<Utc> {
        text.parse().unwrap()
    }

    #[test]
    fn a_start_is_the_next_one_on_the_clock_across_midnight_and_restarts() {
        // 23:30, so the window crosses midnight.
        let late = 23 * 60 + 30;
        for (now, next) in [
            ("2030-01-31T23:29:59Z", "2030-01-31T23:30:00Z"),
            ("2030-01-31T23:30:00Z", "2030-02-01T23:30:00Z"),
            // A restart inside the window, after midnight, waits for tonight's.
            ("2030-02-01T00:15:00Z", "2030-02-01T23:30:00Z"),
        ] {
            assert_eq!(next_start(at(now), late), at(next), "{now}");
        }
        for (now, next) in [
            ("2030-12-31T23:59:00Z", "2031-01-01T00:30:00Z"),
            ("2030-06-01T00:00:00Z", "2030-06-01T00:30:00Z"),
            // A restart just after the start.
            ("2030-06-01T00:31:00Z", "2030-06-02T00:30:00Z"),
        ] {
            assert_eq!(next_start(at(now), 30), at(next), "{now}");
        }
    }

    /// A state with its own database file and the given targets file.
    async fn user(targets: &str) -> (AppState, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("career-os-nightly-{}", new_id()));
        std::fs::create_dir_all(dir.join("profile")).unwrap();
        std::fs::write(dir.join("profile/targeting.yml"), targets).unwrap();
        let config = AppConfig {
            database_url: format!("sqlite://{}/user.db?mode=rwc", dir.display()),
            data_dir: dir.clone(),
            ..AppConfig::default()
        };
        let pool = init_pool(&config.database_url).await.unwrap();
        let state = AppState::for_test(pool, config, Arc::new(MockAiProvider));
        (state, dir)
    }

    async fn runs(state: &AppState) -> Vec<(String, Option<String>)> {
        let sql = "SELECT status, stop_reason FROM discovery_runs ORDER BY rowid";
        let rows = sqlx::query_as(sql).fetch_all(&state.pool);
        rows.await.unwrap()
    }

    fn row(status: &str, why: Option<&str>) -> (String, Option<String>) {
        (status.to_string(), why.map(str::to_string))
    }

    fn in_an_hour() -> Instant {
        Instant::now() + Duration::from_secs(3600)
    }

    #[tokio::test]
    async fn a_night_runs_only_for_a_user_who_turned_discovery_on() {
        // Each source is pinned off: under the owner's defaults a switched-on
        // discovery would call the live APIs from a unit test.
        const NONE: &str = "sources: { himalayas: false, hn: false, ats_index: false }";
        for (targets, expected) in [
            ("status: verified\n".to_string(), 0),
            (
                "status: verified\ndiscovery: { enabled: false }\n".to_string(),
                0,
            ),
            (
                format!("status: verified\ndiscovery: {{ enabled: true, {NONE} }}\n"),
                1,
            ),
        ] {
            let (state, dir) = user(&targets).await;
            // An old suggestion expires whatever the setting says.
            sqlx::query(
                "INSERT INTO discovery_suggestions (id, kind, dedupe_key, source, payload_json, created_at)
                 VALUES ('s1', 'job', 'job:old', 'hn', '{}', '2000-01-01T00:00:00.000Z')",
            )
            .execute(&state.pool)
            .await
            .unwrap();
            run_night(&state, Utc::now(), in_an_hour()).await;
            let ran = runs(&state).await;
            assert_eq!(ran.len(), expected, "{targets}");
            assert!(ran.iter().all(|run| *run == row("succeeded", None)));
            let status: String = sqlx::query_scalar("SELECT status FROM discovery_suggestions")
                .fetch_one(&state.pool)
                .await
                .unwrap();
            assert_eq!(status, "expired");
            // A window that has closed starts no run.
            run_night(&state, Utc::now(), Instant::now()).await;
            assert_eq!(runs(&state).await.len(), expected, "{targets}");
            std::fs::remove_dir_all(dir).unwrap();
        }
    }

    /// One night's sources against the mock APIs, with the Himalayas and HN
    /// fixtures. Nothing leaves the test.
    async fn night_against_mock(state: &AppState, dir: &std::path::Path) -> Report {
        let targeting = load_profile(dir).targeting.expect("targets read");
        let hn_data: serde_json::Value = serde_json::from_str(hn::tests::FIXTURE).unwrap();
        let (base, _) = mock(move |target: &str| {
            let body = if target.starts_with("/v0/") {
                hn::tests::answer(&hn_data, target)
            } else {
                HIMALAYAS.to_string()
            };
            (200, body)
        })
        .await;
        let night = Utc::now();
        let run = Run {
            id: store::start_run(&state.pool, night).await.unwrap(),
            night,
            deadline: in_an_hour(),
        };
        sources(
            state.pool.clone(),
            targeting,
            run,
            Fetcher::loopback().until(in_an_hour()),
            |_| local(&base, 100),
        )
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn a_night_stores_the_api_and_hn_hits_and_a_repeat_night_adds_none() {
        let (state, dir) = user(
            "status: verified\n\
             roles: { primary: [Platform Engineer] }\n\
             discovery:\n  enabled: true\n  include_remote: true\n  \
             sources: { himalayas: true, hn: true, arbeitnow: false, adzuna: false, ats_index: false }\n",
        )
        .await;

        let first = night_against_mock(&state, &dir).await;
        let himalayas = &first.counts["himalayas"];
        let hn_counts = &first.counts["hn"];
        assert!(himalayas.requests > 0 && hn_counts.requests > 0);
        assert!(himalayas.new >= 1, "the Platform Engineer row is kept");
        assert_eq!(himalayas.suggestions, himalayas.new);
        // The ATS index is off, so it made no call and has no counts.
        assert!(!first.counts.contains_key("ats_index"));

        // HN's reading point is kept, so the next night starts from it.
        let cursor = store::source_state(&state.pool, "hn").await.unwrap();
        assert!(cursor
            .and_then(|s| s.cursor)
            .is_some_and(|c| c.contains(':')));

        // A second night finds the same postings, and adds none.
        let second = night_against_mock(&state, &dir).await;
        assert_eq!(second.counts["himalayas"].new, 0);
        assert_eq!(second.counts["himalayas"].suggestions, 0);

        // The run row sees numbers only: no stored title or company.
        let shown = serde_json::to_string(&first.counts).unwrap();
        let payloads: Vec<String> =
            sqlx::query_scalar("SELECT payload_json FROM discovery_suggestions WHERE kind = 'job'")
                .fetch_all(&state.pool)
                .await
                .unwrap();
        assert!(!payloads.is_empty());
        for json in payloads {
            let job: JobProposal = serde_json::from_str(&json).unwrap();
            assert!(!shown.contains(&job.title) && !shown.contains(&job.company));
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_night_with_every_source_off_reads_nothing() {
        let (state, dir) = user(
            "status: verified\n\
             roles: { primary: [Platform Engineer] }\n\
             discovery:\n  enabled: true\n  \
             sources: { himalayas: false, hn: false, arbeitnow: false, adzuna: false, ats_index: false }\n",
        )
        .await;
        let report = night_against_mock(&state, &dir).await;
        assert!(report.counts.is_empty() && report.stopped.is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_run_records_how_it_ended() {
        let (state, dir) = user("status: verified\n").await;
        let night = Utc::now();
        // A run a restart cut off is closed when the next one starts.
        store::start_run(&state.pool, night).await.unwrap();
        record_run(&state, night, in_an_hour(), GRACE, |run| async move {
            assert!(run.night == night && !run.id.is_empty());
            let mut report = Report {
                stopped: Some("deadline"),
                ..Report::default()
            };
            report.counts.entry("hn".into()).or_default().requests = 3;
            Ok(report)
        })
        .await
        .unwrap();
        let last = store::last_run(&state.pool).await.unwrap().unwrap();
        assert_eq!(
            (last.status.as_str(), last.counts["hn"].requests),
            ("partial", 3)
        );
        assert!(last.ended_at.is_some());

        let failed = record_run(&state, night, in_an_hour(), GRACE, |_| async {
            Err(AppError::BadRequest("zed".into()))
        });
        assert!(failed.await.is_err());
        // One that ignores its deadline is dropped.
        let soon = Instant::now() + Duration::from_millis(20);
        record_run(&state, night, soon, Duration::ZERO, |_| async {
            tokio::time::sleep(Duration::from_secs(30)).await;
            Ok(Report::default())
        })
        .await
        .unwrap();
        assert_eq!(
            runs(&state).await,
            [
                row("failed", Some("interrupted")),
                row("partial", Some("deadline")),
                row("failed", Some("error")),
                row("failed", Some("overran the window")),
            ]
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
