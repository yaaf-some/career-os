//! TEMPORARY (EVO-7). Runs this scanner and the Node sidecar on the same saved
//! sources and reports how they differ. It reads the database and writes
//! nothing, and nothing it scans is saved.
//!
//! Remove in EVO-9 with the sidecar: this file, `pub mod shadow;`, and the
//! `--scan-shadow` branch in `main.rs`.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fmt::Write,
    str::FromStr,
    time::{Duration, Instant},
};

use anyhow::{bail, Context};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    SqlitePool,
};

use crate::{
    config::AppConfig,
    integrations::scanner::{
        canonicalize_url_key, scan_via_sidecar, ScannedJob, ScannerClient, SidecarAccepted,
    },
    routes::sources::{load_sources, SourceRecord},
    users::ROLE_ADMIN,
};

use super::{iso_date, Scanner, Source};

/// `--scan-shadow [--db <user id>] [--verbose]`. The default database is the
/// admin's. Without `verbose` the report holds no company, title or URL.
pub async fn run(config: &AppConfig, user: Option<&str>, verbose: bool) -> anyhow::Result<String> {
    let sidecar = config.scanner_url.as_deref();
    let sidecar = sidecar.context("SCANNER_URL is not set")?;
    let pool = open_read_only(&database_url(config, user).await?).await?;
    compare(&Scanner::new()?, &pool, sidecar, verbose).await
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

async fn database_url(config: &AppConfig, user: Option<&str>) -> anyhow::Result<String> {
    let Some(id) = user else {
        return Ok(config.database_url.clone());
    };
    let control = open_read_only(&config.control_database_url()).await?;
    let found: Option<(String, Option<String>)> =
        sqlx::query_as("SELECT role, db_url FROM users WHERE id = ?1")
            .bind(id)
            .fetch_optional(&control)
            .await?;
    match found {
        Some((role, _)) if role == ROLE_ADMIN => Ok(config.database_url.clone()),
        Some((_, Some(url))) => Ok(url),
        _ => bail!("no database for user {id}"),
    }
}

#[derive(Default)]
struct Totals {
    boards: usize,
    node_errors: usize,
    rust_errors: usize,
    /// Boards the sidecar reads and this scanner fails on.
    lost_boards: usize,
    both: usize,
    only_node: usize,
    only_rust: usize,
    max_bytes: usize,
    board_time: Duration,
}

/// A posting as the sidecar returned it. A rejected one has only a title and a
/// location to compare.
struct NodePosting {
    source: Option<String>,
    title: String,
    location: Option<String>,
    accepted: Option<SidecarAccepted>,
}

/// Over the postings both sides found. The last three fields count only those
/// the sidecar accepted.
#[derive(Default)]
struct Differences {
    shared: usize,
    title: usize,
    location: usize,
    accepted: usize,
    workplace: usize,
    date: usize,
    description: usize,
}

impl Differences {
    fn add(&mut self, node: &NodePosting, rust: &ScannedJob) {
        let flat = |text: Option<&str>| {
            let words: Vec<&str> = text.unwrap_or_default().split_whitespace().collect();
            words.join(" ")
        };
        self.shared += 1;
        self.title += usize::from(flat(Some(&node.title)) != flat(Some(&rust.title)));
        let (here, there) = (node.location.as_deref(), rust.location.as_deref());
        self.location += usize::from(flat(here) != flat(there));
        let Some(node) = &node.accepted else {
            return;
        };
        let length = |text: &Option<String>| flat(text.as_deref()).chars().count();
        let (a, b) = (length(&node.jd_text), length(&rust.jd_text));
        let workplace = |model: &Option<String>| model.clone().unwrap_or("unknown".into());
        self.accepted += 1;
        self.workplace +=
            usize::from(workplace(&node.workplace_type) != workplace(&rust.workplace_type));
        let node_date = node.posted_at.as_deref().and_then(iso_date);
        self.date += usize::from(node_date != rust.posted_at);
        // One side has none, or the lengths are more than 10% apart.
        self.description += usize::from(a.abs_diff(b) * 10 > a.max(b));
    }
}

async fn compare(
    scanner: &Scanner,
    pool: &SqlitePool,
    sidecar: &str,
    verbose: bool,
) -> anyhow::Result<String> {
    let sources = load_sources(pool, "WHERE s.enabled = 1").await?;
    let entries: Vec<_> = sources.iter().map(SourceRecord::sidecar_entry).collect();
    let started = Instant::now();
    // No filter settings, so no age limit: every posting comes back, as
    // accepted or as rejected.
    let client = ScannerClient::new();
    let settings = serde_json::json!({});
    let node = scan_via_sidecar(client.http(), sidecar, &entries, settings).await?;
    let node_time = started.elapsed();

    let started = Instant::now();
    let asked = sources.iter().map(|s| Source {
        id: s.id.clone(),
        company: s.company.clone(),
        provider: s.provider.clone(),
        careers_url: s.careers_url.clone(),
        board_id: s.board_id.clone(),
    });
    let rust = scanner.scan_boards(asked.collect()).await;
    let rust_time = started.elapsed();

    // Both sides use one key, and count a posting once across all boards.
    let mut node_found: HashMap<String, NodePosting> = HashMap::new();
    for job in node.accepted {
        let key = canonicalize_url_key(&job.url);
        node_found.entry(key).or_insert_with(|| NodePosting {
            source: job.source_ref.clone(),
            title: job.title.clone(),
            location: job.location.clone(),
            accepted: Some(job),
        });
    }
    for job in node.rejected {
        let key = canonicalize_url_key(&job.url);
        node_found.entry(key).or_insert(NodePosting {
            source: job.source_ref,
            title: job.title,
            location: job.location,
            accepted: None,
        });
    }
    let mut node_counts: HashMap<String, usize> = HashMap::new();
    for source in node_found.values().filter_map(|p| p.source.clone()) {
        *node_counts.entry(source).or_default() += 1;
    }

    let mut totals: BTreeMap<&str, Totals> = BTreeMap::new();
    let mut differences = Differences::default();
    let mut seen = HashSet::new();
    let mut providers: HashMap<&str, &str> = HashMap::new();
    let mut boards = String::new();
    for (source, board) in sources.iter().zip(&rust) {
        providers.insert(&source.id, board.provider);
        let total = totals.entry(board.provider).or_default();
        total.boards += 1;
        total.max_bytes = total.max_bytes.max(board.bytes);
        total.board_time += board.elapsed;
        let node_error = node
            .errors
            .iter()
            .find(|e| e.source_ref.as_deref() == Some(&source.id));
        total.node_errors += usize::from(node_error.is_some());
        let rust_line = match &board.postings {
            Ok(postings) => {
                for posting in postings {
                    let key = &posting.job.canonical_key;
                    if !seen.insert(key) {
                        continue;
                    }
                    let Some(found) = node_found.remove(key) else {
                        total.only_rust += 1;
                        continue;
                    };
                    total.both += 1;
                    differences.add(&found, &posting.job);
                }
                postings.len().to_string()
            }
            Err(err) => {
                total.rust_errors += 1;
                total.lost_boards += usize::from(node_error.is_none());
                err.to_string()
            }
        };
        let node_count = node_counts.get(&source.id).copied().unwrap_or(0);
        writeln!(
            boards,
            "{} [{}]: Node {node_count}{}; Rust {rust_line}",
            source.company,
            board.provider,
            node_error.map_or(String::new(), |e| format!(" ({})", e.error)),
        )?;
    }
    for posting in node_found.into_values() {
        let source = posting.source;
        let provider = source.and_then(|s| providers.get(s.as_str()).copied());
        let total = totals.entry(provider.unwrap_or("unattributed"));
        total.or_default().only_node += 1;
    }

    let mut report = String::from(
        "provider boards node-errors rust-errors lost-boards both only-node only-rust \
         max-bytes board-seconds\n",
    );
    for (provider, t) in &totals {
        writeln!(
            report,
            "{provider} {} {} {} {} {} {} {} {} {:.1}",
            t.boards,
            t.node_errors,
            t.rust_errors,
            t.lost_boards,
            t.both,
            t.only_node,
            t.only_rust,
            t.max_bytes,
            t.board_time.as_secs_f64(),
        )?;
    }
    let d = differences;
    writeln!(
        report,
        "differences over {} shared postings: title {}, location {}",
        d.shared, d.title, d.location,
    )?;
    writeln!(
        report,
        "differences over {} of them that Node accepted: workplace {}, date {}, description {}",
        d.accepted, d.workplace, d.date, d.description,
    )?;
    writeln!(
        report,
        "whole scan: Node {:.1} s, Rust {:.1} s",
        node_time.as_secs_f64(),
        rust_time.as_secs_f64(),
    )?;
    if verbose {
        report.push_str(&boards);
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use axum::{
        routing::{get, post},
        Json, Router,
    };
    use serde_json::json;

    use crate::db::{init_pool, new_id};

    use super::*;

    #[tokio::test]
    async fn counts_by_default_and_names_only_when_verbose() {
        let file = std::env::temp_dir().join(format!("career-os-shadow-{}.db", new_id()));
        let url = format!("sqlite://{}?mode=rwc", file.display());
        let pool = init_pool(&url).await.unwrap();
        for (id, provider, careers_url) in [
            ("s1", "greenhouse", "https://boards.greenhouse.io/acme"),
            ("s2", "lever", "https://jobs.lever.co/acme"),
        ] {
            sqlx::query(
                "INSERT INTO sources (id, company, provider, careers_url) VALUES (?1, 'Acme', ?2, ?3)",
            )
            .bind(id)
            .bind(provider)
            .bind(careers_url)
            .execute(&pool)
            .await
            .unwrap();
        }
        pool.close().await;

        let job = |id: u8| format!("https://job-boards.greenhouse.io/acme/jobs/{id}");
        let node = json!({
            "accepted": [{
                "url": format!("{}?utm_source=x", job(1)), "company": "Acme",
                "title": "Rocket  Engineer", "location": "Remote", "workplaceType": "remote",
                "postedAt": "2026-11-20T06:00:00-06:00", "jdText": "Build rockets.",
                "sourceRef": "s1"
            }],
            "rejected": [
                { "url": job(4), "company": "Acme", "title": "Pilot", "location": "Springfield",
                  "reasonCode": "x", "sourceRef": "s1" },
                { "url": job(3), "company": "Acme", "title": "Chef", "reasonCode": "x", "sourceRef": "s1" },
                { "url": "https://jobs.lever.co/acme/1", "company": "Acme", "title": "Clerk",
                  "reasonCode": "x", "sourceRef": "s2" }
            ],
            "errors": []
        });
        let listed = |id: u8| {
            json!({
                "id": id, "title": "Rocket Engineer", "absolute_url": job(id),
                "location": { "name": "Springfield" },
                "first_published": "2026-11-20T12:00:00Z", "content": "Build rockets."
            })
        };
        // The same posting twice is counted once. The Lever board is a 404.
        let board = json!({ "jobs": [listed(1), listed(2), listed(2), listed(4)] });
        let app = Router::new()
            .route("/scan/ats", post(move || async move { Json(node) }))
            .route("/gh/acme/jobs", get(move || async move { Json(board) }));
        let base = super::super::tests::serve(app).await;
        let pool = open_read_only(&url).await.unwrap();
        assert!(sqlx::query("DELETE FROM sources")
            .execute(&pool)
            .await
            .is_err());
        let scanner = Scanner::local(&base);

        let report = compare(&scanner, &pool, &base, false).await.unwrap();
        let row = |provider: &str| {
            let line = report.lines().find(|l| l.starts_with(provider)).unwrap();
            let columns: Vec<&str> = line.split(' ').skip(1).take(7).collect();
            columns.join(" ")
        };
        // boards, errors (Node, Rust), lost, both, only Node, only Rust
        assert_eq!(row("greenhouse"), "1 0 0 0 2 1 1", "{report}");
        assert_eq!(row("lever"), "1 0 1 1 0 1 0", "{report}");
        // Job 4 is shared but rejected: only its title and location compare.
        for line in [
            "over 2 shared postings: title 1, location 1\n",
            "over 1 of them that Node accepted: workplace 1, date 0, description 0\n",
        ] {
            assert!(report.contains(line), "{line}: {report}");
        }
        for private in [
            "Acme",
            "Rocket",
            "Pilot",
            "Chef",
            "Clerk",
            "Springfield",
            "http",
        ] {
            assert!(!report.contains(private), "{private}: {report}");
        }

        let verbose = compare(&scanner, &pool, &base, true).await.unwrap();
        assert!(
            verbose.contains("Acme [greenhouse]: Node 3; Rust 4"),
            "{verbose}"
        );
        assert!(
            verbose.contains("Acme [lever]: Node 1; Rust HTTP 404"),
            "{verbose}"
        );
        pool.close().await;
        std::fs::remove_file(file).unwrap();
    }

    #[tokio::test]
    async fn a_missing_database_is_an_error_not_a_new_file() {
        let file = std::env::temp_dir().join(format!("career-os-shadow-none-{}.db", new_id()));
        let config = AppConfig {
            database_url: format!("sqlite://{}?mode=rwc", file.display()),
            scanner_url: Some("http://127.0.0.1:9".into()),
            ..AppConfig::default()
        };
        assert!(run(&config, None, false).await.is_err());
        assert!(!file.exists());
    }
}
