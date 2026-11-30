//! `--discovery-dry-run [--db <user id>] [--source <name>]`: reads each
//! switched-on job API once and prints counts. It saves nothing, opens the
//! database read-only, and prints no company, title, place or link.

use std::{path::PathBuf, str::FromStr, time::Duration};

use anyhow::{bail, Context};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    SqlitePool,
};

use super::{
    filter::{DropRule, TargetFilter},
    policy::Fetcher,
    settings,
    settings::DiscoverySources,
    sources::{adzuna, arbeitnow, himalayas, hn, Api, Read, Search, SourceId},
};
use crate::{
    config::{AdzunaKeys, AppConfig},
    profile::{load_effective_profile, TargetingConfig},
    routes::sources::board_link::board_url,
    scanner::ScanError,
    users::ROLE_ADMIN,
};

/// The whole command. `user` is a household user's id; the default is the
/// admin. It makes no request unless `DISCOVERY_ENABLED`, the user's
/// `discovery.enabled` and the source's own switch are all on.
pub async fn run(
    config: &AppConfig,
    user: Option<&str>,
    only: Option<&str>,
) -> anyhow::Result<String> {
    if !config.discovery.enabled {
        let mut why = "DISCOVERY_ENABLED is not true, so nothing was requested.\n".to_string();
        for problem in &config.discovery.problems {
            why.push_str(&format!("{problem}\n"));
        }
        return Ok(why);
    }
    let (database, data_dir, admin) = user_paths(config, user).await?;
    let pool = open_read_only(&database).await?;
    let profile = load_effective_profile(&pool, &data_dir).await;
    let targeting = profile.targeting.as_ref().context(
        "no targets could be read: check the targets file, or the rules saved in Settings",
    )?;
    let keys = adzuna_keys(config, admin);
    report(&Fetcher::new()?, SourceId::api, targeting, keys, only).await
}

/// Never `init_pool`: that creates a missing file and runs migrations.
async fn open_read_only(url: &str) -> anyhow::Result<SqlitePool> {
    let options = SqliteConnectOptions::from_str(url)?
        .read_only(true)
        .create_if_missing(false)
        .busy_timeout(Duration::from_secs(5));
    let pool = SqlitePoolOptions::new().max_connections(1);
    Ok(pool.connect_with(options).await?)
}

/// The Adzuna key, or why there is none. Personal settings in `.env` are the
/// admin's alone, as in `users::Registry`.
fn adzuna_keys(config: &AppConfig, admin: bool) -> Result<&AdzunaKeys, &'static str> {
    if !admin {
        return Err("the Adzuna key is the admin's");
    }
    let keys = config.discovery.adzuna.as_ref();
    keys.ok_or("no key (set ADZUNA_APP_ID and ADZUNA_APP_KEY)")
}

/// A user's database and profile folder, as `users::Registry` opens them, and
/// whether they are the admin's.
async fn user_paths(
    config: &AppConfig,
    user: Option<&str>,
) -> anyhow::Result<(String, PathBuf, bool)> {
    let admin = || (config.database_url.clone(), config.data_dir.clone(), true);
    let Some(id) = user else {
        return Ok(admin());
    };
    let control = open_read_only(&config.control_database_url()).await?;
    let found: Option<(String, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT role, db_url, data_dir FROM users WHERE id = ?1")
            .bind(id)
            .fetch_optional(&control)
            .await?;
    match found {
        Some((role, _, _)) if role == ROLE_ADMIN => Ok(admin()),
        Some((_, Some(database), Some(dir))) => Ok((database, dir.into(), false)),
        _ => bail!("no database and profile folder for user {id}"),
    }
}

/// Why a source won't be asked anything.
fn skip(
    source: SourceId,
    on: &DiscoverySources,
    search: &Search,
    keys: Result<&AdzunaKeys, &'static str>,
) -> Option<&'static str> {
    let switched_on = match source {
        SourceId::Arbeitnow => on.arbeitnow,
        SourceId::Himalayas => on.himalayas,
        SourceId::Adzuna => on.adzuna,
        SourceId::Hn => on.hn,
    };
    match source {
        _ if !switched_on => Some("its switch in discovery.sources is off"),
        SourceId::Arbeitnow => None,
        SourceId::Himalayas if !search.include_remote => {
            Some("remote jobs are off, and it lists no others")
        }
        SourceId::Adzuna if keys.is_err() => keys.err(),
        _ if search.roles.is_empty() => Some("the targets name no role"),
        SourceId::Adzuna if search.places.is_empty() => Some("the targets name no search location"),
        _ => None,
    }
}

async fn report(
    fetcher: &Fetcher,
    api: impl Fn(SourceId) -> Api,
    targeting: &TargetingConfig,
    keys: Result<&AdzunaKeys, &'static str>,
    only: Option<&str>,
) -> anyhow::Result<String> {
    let names = SourceId::ALL.map(SourceId::name);
    if only.is_some_and(|name| !names.contains(&name)) {
        bail!("--source takes one of: {}", names.join(", "));
    }
    let Some(mut block) = targeting.discovery.clone().filter(|block| block.enabled) else {
        return Ok(
            "discovery.enabled is not true in the targets, so nothing was requested.\n".into(),
        );
    };
    // A targets file isn't checked when it is read, and these values go into URLs.
    let roles = &targeting.roles;
    let has_roles = !roles.primary.is_empty() || !roles.secondary.is_empty();
    let mut errors = Vec::new();
    settings::validate(&mut block, has_roles, &mut errors);
    if !errors.is_empty() {
        bail!("fix the targets first:\n{}", errors.join("\n"));
    }
    let tidied = TargetingConfig {
        discovery: Some(block.clone()),
        ..targeting.clone()
    };
    let filter = TargetFilter::new(&tidied);
    let search = Search::new(&tidied, &block);

    let mut out = "discovery dry run: counts only, nothing is saved\n".to_string();
    if !filter.checks_years() {
        out.push_str("years are not checked: candidate.years_of_experience is not set\n");
    }
    for source in SourceId::ALL {
        let name = source.name();
        if only.is_some_and(|wanted| wanted != name) {
            continue;
        }
        if let Some(why) = skip(source, &block.sources, &search, keys) {
            out.push_str(&format!("{name}: skipped, {why}\n"));
            continue;
        }
        let api = api(source);
        let read = match (source, keys) {
            (SourceId::Arbeitnow, _) => arbeitnow::read(fetcher, &api).await,
            (SourceId::Himalayas, _) => himalayas::read(fetcher, &api, &search).await,
            (SourceId::Adzuna, Ok(keys)) => adzuna::read(fetcher, &api, &search, keys).await,
            (SourceId::Adzuna, Err(_)) => continue,
            // No run is stored yet, so the whole thread is new.
            (SourceId::Hn, _) => hn::read(fetcher, &api, hn::Cursor::default()).await.0,
        };
        out.push_str(&counts(source, &read, &filter));
    }
    Ok(out)
}

/// One source's counts. Every row is either matching or dropped by one rule.
fn counts(source: SourceId, read: &Read, filter: &TargetFilter) -> String {
    let (mut matching, mut known_ats) = (0, 0);
    let mut dropped = DropRule::ALL.map(|rule| (rule, 0));
    for hit in &read.rows {
        match filter.dropped_by(hit) {
            Some(rule) => {
                for entry in &mut dropped {
                    entry.1 += usize::from(entry.0 == rule);
                }
            }
            None => {
                matching += 1;
                let mut links = std::iter::once(&hit.apply_url).chain(&hit.links);
                let on_a_board = links.any(|link| board_url("", link, None).is_some());
                known_ats += usize::from(source.seeds_boards() && on_a_board);
            }
        }
    }
    let (name, requests) = (source.name(), read.requests);
    let (rows, repeats) = (read.rows.len(), read.repeats);
    let ats = if source.seeds_boards() {
        known_ats.to_string()
    } else {
        "not used".to_string()
    };
    let dropped = dropped.map(|(rule, n)| format!("{}={n}", rule.id()));
    let mut out = format!(
        "{name}: requests={requests} rows={rows} repeats={repeats} matching={matching} \
         matching_on_known_ats={ats}\n{name}: dropped {}\n",
        dropped.join(" ")
    );
    // A source's errors hold a status or a kind of failure, never the reply.
    if let Some(why) = &read.stopped {
        let why = match why {
            ScanError::Refused(why) => why.clone(),
            other => other.to_string(),
        };
        out.push_str(&format!("{name}: stopped early, {why}\n"));
    }
    out
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::discovery::sources::{
        hn::tests as hn_api,
        tests::{keys, local, mock, ADZUNA, ARBEITNOW, HIMALAYAS},
    };

    fn targets(sources: Value, include_remote: bool) -> TargetingConfig {
        serde_json::from_value(json!({
            "candidate": { "years_of_experience": 2 },
            "roles": { "primary": ["DevOps"], "secondary": ["Platform Engineer"] },
            "discovery": {
                "enabled": true, "include_remote": include_remote, "sources": sources,
                "search_locations": [{ "label": "Springfield", "country": "XX" }],
            },
        }))
        .unwrap()
    }

    const ALL_ON: [&str; 4] = ["arbeitnow", "himalayas", "adzuna", "hn"];

    fn all_on() -> Value {
        Value::Object(
            ALL_ON
                .map(|name| (name.to_string(), true.into()))
                .into_iter()
                .collect(),
        )
    }

    /// The report against a mock that serves each source its fixture.
    async fn dry_run(
        targeting: TargetingConfig,
        keys: Option<AdzunaKeys>,
        only: Option<&str>,
    ) -> (anyhow::Result<String>, usize) {
        let hn: Value = serde_json::from_str(hn_api::FIXTURE).unwrap();
        let (base, asked) = mock(move |target| {
            let body = if target.starts_with("/api/job-board-api") {
                ARBEITNOW.to_string()
            } else if target.starts_with("/jobs/api/search") {
                HIMALAYAS.to_string()
            } else if target.starts_with("/v0/") {
                hn_api::answer(&hn, target)
            } else {
                ADZUNA.to_string()
            };
            (200, body)
        })
        .await;
        let fetcher = Fetcher::loopback();
        let api = |_| local(&base, 20);
        let keys = keys.as_ref().ok_or("no key");
        let out = report(&fetcher, api, &targeting, keys, only).await;
        let asked = asked.lock().unwrap().len();
        (out, asked)
    }

    #[tokio::test]
    async fn counts_add_up_and_nothing_from_a_row_is_printed() {
        let (out, asked) = dry_run(targets(all_on(), true), Some(keys()), None).await;
        let out = out.unwrap();
        // 1 page, then 2 roles at 1 page each, twice. Then HN's account, three
        // posts and six comments.
        assert_eq!(asked, 15, "{out}");
        assert_eq!(
            out,
            "discovery dry run: counts only, nothing is saved\n\
             arbeitnow: requests=1 rows=2 repeats=0 matching=1 matching_on_known_ats=1\n\
             arbeitnow: dropped role_family=0 level=1 exclusion=0 location=0 years=0\n\
             himalayas: requests=2 rows=2 repeats=2 matching=1 matching_on_known_ats=not used\n\
             himalayas: dropped role_family=0 level=1 exclusion=0 location=0 years=0\n\
             adzuna: requests=2 rows=2 repeats=2 matching=1 matching_on_known_ats=not used\n\
             adzuna: dropped role_family=1 level=0 exclusion=0 location=0 years=0\n\
             hn: requests=10 rows=2 repeats=0 matching=1 matching_on_known_ats=1\n\
             hn: dropped role_family=0 level=1 exclusion=0 location=0 years=0\n"
        );
    }

    #[tokio::test]
    async fn only_a_switched_on_source_that_can_ask_makes_a_request() {
        // Each: sources, remote, keys, --source, requests, and a line shown.
        for (sources, remote, key, only, requests, line) in [
            (
                json!({}),
                true,
                true,
                None,
                0,
                "adzuna: skipped, its switch",
            ),
            (
                all_on(),
                true,
                true,
                Some("arbeitnow"),
                1,
                "arbeitnow: requests=1",
            ),
            (
                json!({ "adzuna": true }),
                true,
                false,
                None,
                0,
                "adzuna: skipped, no key",
            ),
            (
                json!({ "himalayas": true }),
                false,
                false,
                None,
                0,
                "himalayas: skipped, remote",
            ),
        ] {
            let key = key.then(keys);
            let (out, asked) = dry_run(targets(sources, remote), key, only).await;
            let out = out.unwrap();
            assert_eq!(asked, requests, "{out}");
            assert!(out.contains(line), "{out}");
        }
    }

    #[tokio::test]
    async fn a_closed_gate_or_a_bad_value_makes_no_request() {
        let mut off = targets(all_on(), true);
        off.discovery.as_mut().unwrap().enabled = false;
        let (out, asked) = dry_run(off, Some(keys()), None).await;
        assert!(out.unwrap().starts_with("discovery.enabled is not true"));
        assert_eq!(asked, 0);

        let mut bad = targets(all_on(), true);
        bad.discovery.as_mut().unwrap().search_locations[0].country = "../zed".into();
        let (out, asked) = dry_run(bad, Some(keys()), None).await;
        let err = out.unwrap_err().to_string();
        assert!(
            err.contains("search_locations[0].country") && !err.contains("zed"),
            "{err}"
        );
        assert_eq!(asked, 0);

        let (out, asked) = dry_run(targets(all_on(), true), None, Some("remotive")).await;
        assert!(out
            .unwrap_err()
            .to_string()
            .contains("arbeitnow, himalayas, adzuna, hn"));
        assert_eq!(asked, 0);
    }

    #[tokio::test]
    async fn it_reads_the_admins_and_a_users_database_without_writing() {
        let dir = std::env::temp_dir().join(format!("career-os-dry-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("profile")).unwrap();
        let file = |name: &str| format!("sqlite://{}/{name}?mode=rwc", dir.display());
        // A targets file with discovery off, so nothing is asked.
        std::fs::write(dir.join("profile/targeting.yml"), "status: verified\n").unwrap();
        let admin = crate::db::init_pool(&file("admin.db")).await.unwrap();
        admin.close().await;
        let control = crate::db::init_control_pool(&file("control.db"))
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO users (id, tailscale_login, display_name, role, status, db_url, data_dir, created_at) \
             VALUES ('u1', 'you@example.com', 'U', 'user', 'active', ?1, ?2, '2026-01-01')",
        )
        .bind(file("admin.db"))
        .bind(dir.to_string_lossy().as_ref())
        .execute(&control)
        .await
        .unwrap();
        control.close().await;
        let mut config = AppConfig {
            database_url: file("admin.db"),
            control_database_url: Some(file("control.db")),
            data_dir: dir.clone(),
            ..AppConfig::default()
        };
        // The kill switch stops the command before it opens anything.
        let off = run(&config, Some("nobody"), None).await.unwrap();
        assert!(off.starts_with("DISCOVERY_ENABLED is not true"), "{off}");
        config.discovery.enabled = true;
        // Only the admin's run gets the key.
        config.discovery.adzuna = Some(keys());
        for (user, admin) in [(None, true), (Some("u1"), false)] {
            assert_eq!(user_paths(&config, user).await.unwrap().2, admin);
            assert_eq!(adzuna_keys(&config, admin).is_ok(), admin);
            let out = run(&config, user, None).await.unwrap();
            assert!(out.starts_with("discovery.enabled is not true"), "{out}");
        }
        assert!(run(&config, Some("nobody"), None).await.is_err());
        // A missing database is an error, never a new empty one.
        config.database_url = file("missing.db");
        assert!(run(&config, None, None).await.is_err());
        assert!(!dir.join("missing.db").exists());
    }
}
