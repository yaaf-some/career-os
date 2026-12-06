//! The nightly run. At `DISCOVERY_START_UTC`, each user whose targets turn
//! discovery on gets one run, one user after another, until the window closes.
//! A start that is missed, because the app was down or the host asleep for the
//! whole window, waits for the next night. So does a restart during the
//! window, which would otherwise start the nightly caps again.
//!
//! A run makes requests only when `discovery.sources.ats_index` is on: then it
//! calls the ATS index and the board probe. Otherwise it makes no request.

use std::{future::Future, time::Duration};

use chrono::{DateTime, Days, NaiveTime, TimeDelta, Utc};
use tokio::time::Instant;

use super::{
    ats_index,
    policy::Fetcher,
    probe,
    store::{self, Counts, RunStatus},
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
    let pool = state.pool.clone();
    record_run(state, night, deadline, GRACE, move |run| {
        sources(pool, targeting, run)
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

/// The night's sources. When `discovery.sources.ats_index` is on, runs the
/// Common Crawl ATS index, then the board probe.
async fn sources(
    pool: sqlx::SqlitePool,
    targeting: TargetingConfig,
    run: Run,
) -> Result<Report, AppError> {
    let mut report = Report::default();
    let ats_enabled = targeting
        .discovery
        .as_ref()
        .is_some_and(|d| d.sources.ats_index);
    if ats_enabled {
        let now = Utc::now();
        let fetcher = Fetcher::new()
            .map_err(|e| AppError::Config(e.to_string()))?
            .until(run.deadline);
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
    use crate::{ai::MockAiProvider, config::AppConfig, db::init_pool, db::new_id};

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
        for (targets, expected) in [
            ("status: verified\n", 0),
            ("status: verified\ndiscovery: { enabled: false }\n", 0),
            ("status: verified\ndiscovery: { enabled: true }\n", 1),
        ] {
            let (state, dir) = user(targets).await;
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
