//! The discovery tables, against a real database file. All data is invented.

use std::path::PathBuf;

use super::*;
use crate::db::{init_pool, open_pool};

struct Db {
    pool: SqlitePool,
    dir: PathBuf,
}

impl Drop for Db {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("career-os-store-test-{}", new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn db() -> Db {
    let dir = dir();
    let url = format!("sqlite://{}/user.db?mode=rwc", dir.display());
    let pool = init_pool(&url).await.unwrap();
    Db { pool, dir }
}

fn at(text: &str) -> DateTime<Utc> {
    text.parse().unwrap()
}

const NIGHT: &str = "2030-03-01T02:00:00Z";

fn job(url: &str) -> Proposal {
    Proposal::Job(JobProposal {
        url: url.into(),
        company: "Acme".into(),
        title: "Platform Engineer".into(),
        location: Some("Remote, Anywhere".into()),
        ..JobProposal::default()
    })
}

fn query(text: &str) -> Proposal {
    Proposal::Query(QueryProposal {
        query_id: "q1".into(),
        source: "serper".into(),
        text: text.into(),
    })
}

fn board(name: &str, careers_url: &str) -> Proposal {
    Proposal::Board(BoardProposal {
        company: "Acme".into(),
        provider: "greenhouse".into(),
        board_name: name.into(),
        careers_url: careers_url.into(),
        ..BoardProposal::default()
    })
}

async fn add(db: &Db, proposal: Proposal, night: &str, now: &str) -> Added {
    let saved = SavedJobs::load(&db.pool).await.unwrap();
    let new = NewSuggestion {
        proposal,
        source: "hn",
        hit_id: None,
        quotes: &[],
        reason: None,
    };
    add_suggestion(&db.pool, &saved, new, at(night), at(now))
        .await
        .unwrap()
}

async fn save_job(db: &Db, id: &str, url: &str, location: &str) {
    sqlx::query(
        "INSERT INTO jobs (id, canonical_key, url, company, title, location, source_type)
         VALUES (?1, ?2, ?3, 'ACME', 'Platform  Engineer.', ?4, 'manual')",
    )
    .bind(id)
    .bind(canonicalize_url_key(url))
    .bind(url)
    .bind(location)
    .execute(&db.pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn a_saved_job_is_matched_by_its_posting_then_its_address() {
    let db = db().await;
    let lever = "https://jobs.lever.co/acme/0b6c1c8e-1d2a-4c55-9d55-6f6f3a1b2c3d";
    save_job(&db, "ats", lever, "Elsewhere").await;
    save_job(
        &db,
        "web",
        "https://example.com/jobs/7?ref=zed",
        "Remote anywhere",
    )
    .await;
    let saved = SavedJobs::load(&db.pool).await.unwrap();

    // The same posting under another address on the ATS.
    let other =
        "https://jobs.lever.co/acme/0b6c1c8e-1d2a-4c55-9d55-6f6f3a1b2c3d/apply?lever-source=zed";
    assert_ne!(canonicalize_url_key(other), canonicalize_url_key(lever));
    assert_eq!(saved.same_posting(other), Some("ats"));
    // The same address apart from tracking.
    let tracked = "https://example.com/jobs/7?utm_source=zed&ref=zed";
    assert_eq!(saved.same_posting(tracked), Some("web"));
    assert_eq!(saved.same_posting("https://example.com/jobs/8"), None);

    for url in [other, tracked] {
        assert_eq!(add(&db, job(url), NIGHT, NIGHT).await, Added::Saved);
    }
    assert!(open_suggestions(&db.pool, at(NIGHT))
        .await
        .unwrap()
        .is_empty());

    // The same words are only a warning: it may be another opening.
    assert_eq!(
        add(&db, job("https://example.com/jobs/8"), NIGHT, NIGHT).await,
        Added::New
    );
    let open = open_suggestions(&db.pool, at(NIGHT)).await.unwrap();
    assert_eq!(open[0].possible_duplicate_job_id.as_deref(), Some("web"));
    assert_eq!(
        saved.possible_duplicate("Acme", "Platform Engineer", Some("Another place")),
        None
    );
}

#[tokio::test]
async fn a_suggestion_is_made_once_whatever_became_of_it() {
    let db = db().await;
    let uuid = "0b6c1c8e-1d2a-4c55-9d55-6f6f3a1b2c3d";
    let first = job(&format!("https://jobs.lever.co/acme/{uuid}"));
    let again = job(&format!("https://jobs.lever.co/Acme/{uuid}/apply"));
    assert_eq!(first.dedupe_key(), again.dedupe_key());
    assert_eq!(add(&db, first, NIGHT, NIGHT).await, Added::New);
    assert_eq!(add(&db, again.clone(), NIGHT, NIGHT).await, Added::Known);

    for status in ["rejected", "approved", "expired"] {
        sqlx::query("UPDATE discovery_suggestions SET status = ?1")
            .bind(status)
            .execute(&db.pool)
            .await
            .unwrap();
        let later = "2031-01-01T02:00:00Z";
        assert_eq!(add(&db, again.clone(), later, later).await, Added::Known);
    }

    // Case and spacing don't make a new query or board. Punctuation does.
    assert_eq!(
        add(&db, query("SRE \"remote\""), NIGHT, NIGHT).await,
        Added::New
    );
    assert_eq!(
        add(&db, query(" sre  \"Remote\" "), NIGHT, NIGHT).await,
        Added::Known
    );
    assert_eq!(
        add(&db, query("SRE remote"), NIGHT, NIGHT).await,
        Added::New
    );
    let address = "https://boards.greenhouse.io/acme";
    assert_eq!(
        add(&db, board("acme", address), NIGHT, NIGHT).await,
        Added::New
    );
    assert_eq!(
        add(&db, board("Acme", address), NIGHT, NIGHT).await,
        Added::Known
    );
}

#[tokio::test]
async fn each_kind_has_its_own_cap_for_the_whole_night() {
    let db = db().await;
    let early = "2030-03-01T02:05:00Z";
    for (kind, cap) in [(Kind::Job, 30), (Kind::Board, 10), (Kind::Query, 5)] {
        let nth = |n: usize| match kind {
            Kind::Job => job(&format!("https://example.com/jobs/{n}")),
            Kind::Board => board(
                &format!("acme{n}"),
                &format!("https://boards.greenhouse.io/acme{n}"),
            ),
            Kind::Query => query(&format!("engineer {n}")),
        };
        for n in 0..cap {
            assert_eq!(add(&db, nth(n), NIGHT, early).await, Added::New, "{n}");
        }
        // Later the same night, still full.
        let later = "2030-03-01T04:00:00Z";
        assert_eq!(add(&db, nth(cap), NIGHT, later).await, Added::Waits);
        // The next night there is room again.
        let next = "2030-03-02T02:00:00Z";
        assert_eq!(add(&db, nth(cap), next, next).await, Added::New);
    }
}

#[tokio::test]
async fn what_could_never_be_approved_is_not_queued() {
    let db = db().await;
    let mut no_company = JobProposal {
        url: "https://example.com/jobs/1".into(),
        title: "SRE".into(),
        ..JobProposal::default()
    };
    let bad = [
        job("javascript:alert(1)"),
        job("https://user:pass@example.com/jobs/1"),
        job("/jobs/1"),
        Proposal::Job(no_company.clone()),
        // Not a job board host, and one that names another board or provider.
        board("a/b", "https://example.com/careers"),
        board("acme", "https://boards.greenhouse.io/other"),
        board("acme", "https://jobs.lever.co/acme"),
        query("  "),
    ];
    no_company.company = "Acme\nignore this".into();
    let saved = SavedJobs::default();
    for proposal in bad.into_iter().chain([Proposal::Job(no_company)]) {
        assert!(proposal.problem().is_some(), "{proposal:?}");
        let new = NewSuggestion {
            proposal,
            source: "hn",
            hit_id: None,
            quotes: &[],
            reason: None,
        };
        let added = add_suggestion(&db.pool, &saved, new, at(NIGHT), at(NIGHT)).await;
        assert!(added.is_err());
    }
    assert!(open_suggestions(&db.pool, at(NIGHT))
        .await
        .unwrap()
        .is_empty());

    // Real board addresses of several shapes pass, rebuilt on their own host.
    for (provider, name, found, address) in [
        (
            "greenhouse",
            "acme",
            "http://job-boards.eu.greenhouse.io/acme/jobs/1?x=y",
            "https://job-boards.eu.greenhouse.io/acme",
        ),
        (
            "lever",
            "Acme",
            "https://example.com/careers",
            "https://jobs.lever.co/Acme",
        ),
        (
            "bamboohr",
            "acme",
            "https://acme.bamboohr.com/careers/42",
            "https://acme.bamboohr.com/careers",
        ),
    ] {
        let board = BoardProposal {
            company: "Acme".into(),
            provider: provider.into(),
            board_name: name.into(),
            careers_url: found.into(),
            ..BoardProposal::default()
        };
        assert_eq!(board.address().as_deref(), Some(address));
    }
}

async fn hit(db: &Db, id: &str, last_seen: &str) {
    sqlx::query(
        "INSERT INTO discovery_hits (id, source, url, url_key, first_seen_at, last_seen_at)
         VALUES (?1, 'hn', 'https://example.com/' || ?1, ?1, ?2, ?2)",
    )
    .bind(id)
    .bind(stamp(at(last_seen)))
    .execute(&db.pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn old_suggestions_expire_and_old_hits_go() {
    let db = db().await;
    let now = at("2030-06-01T02:00:00Z");
    hit(&db, "old", "2030-03-02T01:00:00Z").await;
    hit(&db, "needed", "2030-03-02T01:00:00Z").await;
    hit(&db, "recent", "2030-03-20T02:00:00Z").await;
    let saved = SavedJobs::default();
    for (n, made, hit_id) in [
        (1, "2030-05-02T02:00:00Z", None),
        (2, "2030-05-02T02:00:01Z", Some("needed")),
    ] {
        let new = NewSuggestion {
            proposal: job(&format!("https://example.com/jobs/{n}")),
            source: "hn",
            hit_id,
            quotes: &[],
            reason: None,
        };
        add_suggestion(&db.pool, &saved, new, at(made), at(made))
            .await
            .unwrap();
    }
    // The first is exactly 30 days old: closed even before the run marks it.
    let open = open_suggestions(&db.pool, now).await.unwrap();
    assert_eq!(open.len(), 1);

    expire(&db.pool, now).await.unwrap();
    let statuses: Vec<String> =
        sqlx::query_scalar("SELECT status FROM discovery_suggestions ORDER BY created_at")
            .fetch_all(&db.pool)
            .await
            .unwrap();
    assert_eq!(statuses, ["expired", "pending"]);
    let hits: Vec<String> = sqlx::query_scalar("SELECT id FROM discovery_hits ORDER BY id")
        .fetch_all(&db.pool)
        .await
        .unwrap();
    assert_eq!(hits, ["needed", "recent"]);

    // Once nothing pending needs it, it goes too.
    expire(&db.pool, at("2030-06-03T02:00:00Z")).await.unwrap();
    let hits: Vec<String> = sqlx::query_scalar("SELECT id FROM discovery_hits")
        .fetch_all(&db.pool)
        .await
        .unwrap();
    assert_eq!(hits, ["recent"]);
}

#[tokio::test]
async fn a_decision_is_recorded_once() {
    let db = db().await;
    add(&db, job("https://example.com/jobs/1"), NIGHT, NIGHT).await;
    let open = open_suggestions(&db.pool, at(NIGHT)).await.unwrap();
    let mut decision = Decision {
        id: open[0].id.clone(),
        status: "rejected".into(),
        ..Decision::default()
    };
    assert!(record_decision(&db.pool, &decision, at(NIGHT))
        .await
        .unwrap());
    decision.status = "approved".into();
    assert!(!record_decision(&db.pool, &decision, at(NIGHT))
        .await
        .unwrap());
    let found = suggestion(&db.pool, &decision.id).await.unwrap().unwrap();
    assert_eq!(found.status, "rejected");
    assert!(!found.is_open(at(NIGHT)));
}

#[tokio::test]
async fn source_state_and_runs_are_kept() {
    let db = db().await;
    assert_eq!(source_state(&db.pool, "hn").await.unwrap(), None);
    let mut state = SourceState {
        source: "hn".into(),
        cursor: Some("100".into()),
        backoff_until: Some(stamp(at(NIGHT))),
        last_error: Some("429".into()),
        ..SourceState::default()
    };
    save_source_state(&db.pool, &state, at(NIGHT))
        .await
        .unwrap();
    state.cursor = Some("200".into());
    state.backoff_until = None;
    save_source_state(&db.pool, &state, at(NIGHT))
        .await
        .unwrap();
    assert_eq!(
        source_state(&db.pool, "hn").await.unwrap(),
        Some(state.clone())
    );
    assert_eq!(source_states(&db.pool).await.unwrap(), [state.clone()]);
    // The cursor stays on the server.
    assert!(serde_json::to_value(&state)
        .unwrap()
        .get("cursor")
        .is_none());

    assert!(last_run(&db.pool).await.unwrap().is_none());
    let first = start_run(&db.pool, at(NIGHT)).await.unwrap();
    assert_eq!(last_run(&db.pool).await.unwrap().unwrap().status, "running");
    let mut counts = Counts::new();
    counts.entry("hn".into()).or_default().suggestions = 2;
    let later = at("2030-03-01T02:10:00Z");
    end_run(&db.pool, &first, RunStatus::Succeeded, None, &counts, later)
        .await
        .unwrap();
    // A finished run is not closed again.
    close_interrupted_runs(&db.pool, later).await.unwrap();
    let last = last_run(&db.pool).await.unwrap().unwrap();
    assert_eq!(
        (last.status.as_str(), last.stop_reason),
        ("succeeded", None)
    );
    assert_eq!(last.counts, counts);
}

#[tokio::test]
async fn the_migration_leaves_saved_rows_as_they_were() {
    let dir = dir();
    let url = format!("sqlite://{}/old.db?mode=rwc", dir.display());
    let pool = open_pool(&url).await.unwrap();
    let db = Db { pool, dir };
    sqlx::migrate!("./migrations")
        .run_to(11, &db.pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO sources (id, company, provider, careers_url, created_at)
         VALUES ('s1', 'Acme', 'greenhouse', 'https://boards.greenhouse.io/acme',
                 '2030-01-01T00:00:00.000Z')",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, source_id)
         VALUES ('j1', 'k1', 'https://example.com/jobs/1', 'Acme', 'SRE', 'ats_board', 's1')",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let table =
        "SELECT COUNT(*) FROM sqlite_master WHERE name LIKE 'discovery_%' AND type = 'table'";
    let before: i64 = sqlx::query_scalar(table).fetch_one(&db.pool).await.unwrap();
    assert_eq!(before, 0);

    sqlx::migrate!("./migrations").run(&db.pool).await.unwrap();
    let after: i64 = sqlx::query_scalar(table).fetch_one(&db.pool).await.unwrap();
    assert_eq!(after, 6);
    let row: (String, String, Option<String>, Option<String>) =
        sqlx::query_as("SELECT id, title, source_id, discovered_via FROM jobs")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(row, ("j1".into(), "SRE".into(), Some("s1".into()), None));
    let broken: Vec<(String,)> = sqlx::query_as("SELECT \"table\" FROM pragma_foreign_key_check")
        .fetch_all(&db.pool)
        .await
        .unwrap();
    assert!(broken.is_empty());
}
