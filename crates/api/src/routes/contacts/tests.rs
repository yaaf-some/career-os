//! Google is always a fake local server here.

use std::sync::Arc;

use axum::{extract::Request, http::StatusCode, response::IntoResponse, Router};
use serde_json::{json, Value};
use tokio::net::TcpListener;

use super::*;
use crate::{
    ai::MockAiProvider,
    config::AppConfig,
    crypto::TokenCipher,
    db::init_pool,
    integrations::{
        calendar::CalendarClient,
        drive::DriveClient,
        gmail::GmailClient,
        google_auth::{store_google_tokens, GoogleTokenResponse},
    },
    routes::workspace::{link_thread, LinkThreadRequest},
};

async fn state() -> AppState {
    let pool = init_pool("sqlite::memory:").await.unwrap();
    for sql in [
        "INSERT INTO jobs (id, canonical_key, url, company, title, source_type) VALUES
         ('job-1','k1','https://jobs.example.com/1','Example Co','Engineer','manual'),
         ('job-2','k2','https://jobs.example.com/2','Globex','Analyst','manual')",
        "INSERT INTO applications (id, job_id, stage, next_followup_at, notes, updated_at) VALUES
         ('app-1','job-1','applied','2026-12-03T09:00:00Z','Referred by Sam','2026-11-20T09:00:00Z')",
        "INSERT INTO gmail_threads (id, thread_id, application_id, subject, from_email, snippet, needs_reply, last_message_at, synced_at, link_source) VALUES
         ('t-linked','g1','app-1','Example Co: next steps','recruiting@example.com','Tuesday?',1,'2026-11-26T15:00:00.000Z','2026-11-26T16:00:00Z','auto'),
         ('t-free','g2',NULL,'Coffee chat','Sam Rivers <sam@example.com>','100% remote',0,'2026-11-25T10:00:00.000Z','2026-11-26T16:00:00Z','auto'),
         ('t-old','g3',NULL,'Old digest','news@example.org','Weekly',0,'2026-11-01T10:00:00.000Z','2026-11-26T16:00:00Z','auto')",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    AppState::for_test(
        pool,
        AppConfig {
            scheduler_enabled: false,
            ..AppConfig::default()
        },
        Arc::new(MockAiProvider),
    )
}

fn contact(name: &str) -> ContactInput {
    ContactInput {
        name: name.into(),
        ..ContactInput::default()
    }
}

fn code<T>(res: Result<T, AppError>) -> &'static str {
    match res {
        Ok(_) => "OK",
        Err(err) => err.status_and_code().1,
    }
}

#[test]
fn email_must_be_one_plain_address() {
    for ok in ["you@example.com", "first.last+jobs@mail.example.com"] {
        assert!(is_email(ok), "{ok}");
    }
    for bad in [
        "",
        "you",
        "you@example",
        "you@@example.com",
        "a@example.com,b@example.com",
        "Sam <sam@example.com>",
        "you@example.com?bcc=other@example.com",
        "you@.example.com",
        "you@example..com",
        "you @example.com",
        "you@example.com\r\nBcc: other@example.com",
    ] {
        assert!(!is_email(bad), "{bad:?}");
    }
}

#[test]
fn contact_fields_are_validated_and_trimmed() {
    let ok = ContactInput {
        name: "  Sam Rivers ".into(),
        role: Some("  ".into()),
        phone: Some("+1 (555) 010-0100 ext. 4".into()),
        profile_url: Some("https://profiles.example.com/sam".into()),
        ..ContactInput::default()
    }
    .validated()
    .unwrap();
    assert_eq!(ok.name, "Sam Rivers");
    assert_eq!(ok.role, None);

    let rejected = |change: fn(&mut ContactInput)| {
        let mut input = contact("Sam");
        change(&mut input);
        input.validated().is_err()
    };
    assert!(rejected(|c| c.name = " ".into()));
    assert!(rejected(|c| c.name = "x".repeat(201)));
    assert!(rejected(|c| c.email = Some("nope".into())));
    assert!(rejected(|c| c.phone = Some("call me".into())));
    assert!(rejected(|c| c.phone = Some("+()".into())));
    assert!(rejected(
        |c| c.profile_url = Some("javascript:alert(1)".into())
    ));
    assert!(rejected(
        |c| c.profile_url = Some("profiles.example.com".into())
    ));
    assert!(rejected(
        |c| c.profile_url = Some("https://example.com/a b".into())
    ));
    assert!(rejected(|c| c.notes = Some("x".repeat(5_001))));
}

#[tokio::test]
async fn contacts_are_shared_between_jobs_until_deleted() {
    let st = state().await;
    let made = create_job_contact(
        UserState(st.clone()),
        Path("job-1".into()),
        Json(ContactInput {
            email: Some("sam@example.com".into()),
            company: Some("Example Co".into()),
            ..contact("Sam Rivers")
        }),
    )
    .await
    .unwrap()
    .0
    .contacts;
    let id = made[0].id.clone();
    assert_eq!(made[0].jobs.len(), 1);

    // Offered to the other job, not to the one that already has it.
    let search = |q: Option<&str>, exclude: &str| {
        search_contacts(
            UserState(st.clone()),
            Query(ContactSearchQuery {
                q: q.map(str::to_string),
                exclude_job: Some(exclude.into()),
            }),
        )
    };
    assert_eq!(search(None, "job-1").await.unwrap().0.contacts.len(), 0);
    let found = search(Some("rivers"), "job-2").await.unwrap().0.contacts;
    assert_eq!(found.len(), 1);
    // Wildcards are searched literally.
    let wild = search(Some("%"), "job-2").await.unwrap().0.contacts;
    assert!(wild.is_empty());

    for _ in 0..2 {
        let attached = attach_contact(UserState(st.clone()), Path(("job-2".into(), id.clone())))
            .await
            .unwrap()
            .0
            .contacts;
        assert_eq!(attached[0].jobs.len(), 2);
    }

    let edited = update_contact(
        UserState(st.clone()),
        Path(id.clone()),
        Json(contact("Sam R.")),
    )
    .await
    .unwrap()
    .0;
    assert_eq!(edited.name, "Sam R.");
    assert_eq!(edited.email, None, "an edit replaces every field");

    let left = detach_contact(UserState(st.clone()), Path(("job-1".into(), id.clone())))
        .await
        .unwrap()
        .0
        .contacts;
    assert!(left.is_empty());
    let again = detach_contact(UserState(st.clone()), Path(("job-1".into(), id.clone()))).await;
    assert_eq!(code(again), "NOT_FOUND");

    let _ = delete_contact(UserState(st.clone()), Path(id.clone()))
        .await
        .unwrap();
    let links: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM job_contacts")
        .fetch_one(&st.pool)
        .await
        .unwrap();
    assert_eq!(links, 0);

    let gone = delete_contact(UserState(st.clone()), Path(id.clone())).await;
    assert_eq!(code(gone), "NOT_FOUND");
    let attach = attach_contact(UserState(st.clone()), Path(("job-1".into(), id.clone()))).await;
    assert_eq!(code(attach), "NOT_FOUND");
    let update = update_contact(UserState(st.clone()), Path(id), Json(contact("x"))).await;
    assert_eq!(code(update), "NOT_FOUND");
    let create = create_job_contact(
        UserState(st.clone()),
        Path("nope".into()),
        Json(contact("x")),
    )
    .await;
    assert_eq!(code(create), "NOT_FOUND");
    let list = list_job_contacts(UserState(st), Path("nope".into())).await;
    assert_eq!(code(list), "NOT_FOUND");
}

fn entry(kind: &str, title: &str, at: Option<&str>) -> ActivityInput {
    ActivityInput {
        kind: kind.into(),
        title: title.into(),
        body: None,
        occurred_at: at.map(str::to_string),
    }
}

#[tokio::test]
async fn timeline_merges_entries_events_calendar_and_threads_by_time() {
    let st = state().await;
    for sql in [
        "INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at) VALUES
         ('ev-1','job-1','stage','shortlisted','applied','2026-11-20T09:00:00.000Z')",
        "INSERT INTO calendar_events (id, gcal_event_id, application_id, kind, title, starts_at, ends_at, html_link) VALUES
         ('cal-1','c1','app-1','interview','Panel','2026-12-05T17:00:00Z','2026-12-05T18:00:00Z','https://calendar.example.com/1'),
         ('cal-2','c2','app-1','prep','Prep','2026-11-25T10:00:00Z','2026-11-25T10:30:00Z','javascript:alert(1)'),
         ('cal-x','c3',NULL,'prep','Someone else','2026-11-25T10:00:00Z','2026-11-25T10:30:00Z',NULL)",
    ] {
        sqlx::query(sql).execute(&st.pool).await.unwrap();
    }
    // An offset time is stored as UTC, and sorts by instant.
    let added = add_activity(
        UserState(st.clone()),
        Path("job-1".into()),
        Json(entry(
            "call",
            " Intro call ",
            Some("2026-11-26T08:00:00-08:00"),
        )),
    )
    .await
    .unwrap()
    .0;
    assert_eq!(added.application_id.as_deref(), Some("app-1"));
    assert_eq!(added.notes, "Referred by Sam");
    assert_eq!(
        added.next_follow_up_at.as_deref(),
        Some("2026-12-03T09:00:00Z")
    );
    let order: Vec<_> = added
        .timeline
        .iter()
        .map(|i| (i.source.as_str(), i.kind.as_str()))
        .collect();
    assert_eq!(
        order,
        [
            ("calendar", "interview"),
            ("activity", "call"),
            ("gmail", "thread"),
            ("calendar", "prep"),
            ("event", "stage"),
        ]
    );
    assert_eq!(
        added.timeline[0].url.as_deref(),
        Some("https://calendar.example.com/1")
    );
    assert_eq!(added.timeline[3].url, None, "only web links are offered");
    assert_eq!(added.timeline[1].title, "Intro call");
    assert_eq!(added.timeline[1].occurred_at, "2026-11-26T16:00:00.000Z");
    assert!(added.timeline[2].needs_reply);
    assert_eq!(added.timeline[2].thread_id.as_deref(), Some("g1"));
    assert_eq!(added.timeline[4].to_value.as_deref(), Some("applied"));

    let id = added.timeline[1].id.clone();
    let edited = update_activity(
        UserState(st.clone()),
        Path(("job-1".into(), id.clone())),
        Json(entry("note", "Notes from the call", None)),
    )
    .await
    .unwrap()
    .0;
    let mine = edited.timeline.iter().find(|i| i.id == id).unwrap();
    assert_eq!(mine.kind, "note");
    assert_eq!(mine.occurred_at, "2026-11-26T16:00:00.000Z");

    // Another job can't touch it, and automatic events aren't editable.
    for (job, activity) in [("job-2", id.as_str()), ("job-1", "ev-1")] {
        let path = (job.to_string(), activity.to_string());
        let update = update_activity(
            UserState(st.clone()),
            Path(path.clone()),
            Json(entry("note", "x", None)),
        )
        .await;
        assert_eq!(code(update), "NOT_FOUND");
        let delete = delete_activity(UserState(st.clone()), Path(path)).await;
        assert_eq!(code(delete), "NOT_FOUND");
    }
    for bad in [
        entry("triage", "x", None),
        entry("note", "  ", None),
        entry("note", &"x".repeat(201), None),
        entry("note", "x", Some("yesterday")),
    ] {
        let add = add_activity(UserState(st.clone()), Path("job-1".into()), Json(bad)).await;
        assert_eq!(code(add), "BAD_REQUEST");
    }

    let after = delete_activity(UserState(st.clone()), Path(("job-1".into(), id.clone())))
        .await
        .unwrap()
        .0;
    assert!(after.timeline.iter().all(|i| i.id != id));

    // A job outside the pipeline still has its own entries, and nothing linked.
    let bare = add_activity(
        UserState(st.clone()),
        Path("job-2".into()),
        Json(entry("other", "Saw a talk", None)),
    )
    .await
    .unwrap()
    .0;
    assert_eq!(bare.application_id, None);
    assert_eq!(bare.timeline.len(), 1);

    // Saving only notes adds the job to the pipeline, once, and says so.
    for notes in ["first", "second"] {
        let patch = serde_json::from_value(json!({"jobId": "job-2", "notes": notes})).unwrap();
        let _ = crate::routes::tracker::patch_tracker(UserState(st.clone()), Json(patch))
            .await
            .unwrap();
    }
    let saved = get_job_activity(UserState(st.clone()), Path("job-2".into()))
        .await
        .unwrap()
        .0;
    let added: Vec<_> = saved
        .timeline
        .iter()
        .filter(|i| i.source == "event")
        .map(|i| (i.from_value.as_deref(), i.to_value.as_deref()))
        .collect();
    assert_eq!(added, [(None, Some("shortlisted"))]);
    let missing = get_job_activity(UserState(st), Path("nope".into())).await;
    assert_eq!(code(missing), "NOT_FOUND");
}

#[tokio::test]
async fn unlinked_threads_are_searchable_and_limited() {
    let st = state().await;
    let list = |q: Option<&str>, limit: Option<i64>| {
        list_unlinked_threads(
            UserState(st.clone()),
            Query(UnlinkedThreadsQuery {
                q: q.map(str::to_string),
                limit,
            }),
        )
    };
    let ids = |res: &UnlinkedThreadsResponse| {
        res.threads.iter().map(|t| t.id.clone()).collect::<Vec<_>>()
    };

    let all = list(None, None).await.unwrap().0;
    assert_eq!(ids(&all), ["t-free", "t-old"]);
    assert_eq!(all.total, 2);
    let one = list(None, Some(1)).await.unwrap().0;
    assert_eq!(ids(&one), ["t-free"]);
    assert_eq!(one.total, 2);
    assert_eq!(ids(&list(None, Some(0)).await.unwrap().0).len(), 1);
    for q in ["coffee", "sam@example", "100% remote"] {
        let found = list(Some(q), None).await.unwrap().0;
        assert_eq!(ids(&found), ["t-free"], "{q}");
    }
    // `_` is literal, and linked threads are never offered.
    for q in ["_ld digest", "next steps"] {
        let none = list(Some(q), None).await.unwrap().0;
        assert!(none.threads.is_empty(), "{q}");
    }
    let long = "x".repeat(201);
    assert_eq!(code(list(Some(&long), None).await), "BAD_REQUEST");
}

/// Gmail returns both threads again; Drive and Calendar are empty.
async fn fake_google() -> String {
    let app = Router::new().fallback(|req: Request| async move {
        let thread = |id: &str, subject: &str| {
            json!({"id": id, "messages": [{
                "labelIds": ["INBOX"],
                "snippet": "Example Co application update",
                "internalDate": "1795000000000",
                "payload": {"headers": [
                    {"name": "Subject", "value": subject},
                    {"name": "From", "value": "Sam <sam@example.com>"}
                ]}
            }]})
        };
        let body: Value = match req.uri().path() {
            "/users/me/threads" => json!({"threads": [{"id": "g1"}, {"id": "g2"}]}),
            "/users/me/threads/g1" => thread("g1", "Example Co: next steps"),
            "/users/me/threads/g2" => thread("g2", "Example Co: coffee chat"),
            "/calendars/primary/events" => json!({"items": []}),
            "/drive/files" => json!({"files": []}),
            _ => return StatusCode::NOT_FOUND.into_response(),
        };
        axum::Json(body).into_response()
    });
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

#[tokio::test]
async fn manual_links_and_unlinks_survive_a_sync() {
    let base = fake_google().await;
    let mut st = state().await;
    let cipher = TokenCipher::from_encoded_key(&TokenCipher::generate_random_key_b64()).unwrap();
    store_google_tokens(
        &st.pool,
        &cipher,
        Some("you@example.com"),
        &GoogleTokenResponse {
            access_token: "test-access".into(),
            refresh_token: None,
            expires_in: Some(3600),
            token_type: Some("Bearer".into()),
            scope: None,
        },
    )
    .await
    .unwrap();
    st.cipher = Some(cipher);
    st.gmail = GmailClient::new().with_base_url(base.clone());
    st.calendar = CalendarClient::new().with_base_url(base.clone());
    st.drive = DriveClient::new().with_bases(format!("{base}/drive"), format!("{base}/upload"));

    // Link a thread by hand to another job, and unlink one the matcher would
    // attach to Example Co.
    sqlx::query(
        "INSERT INTO applications (id, job_id, stage, updated_at) VALUES ('app-2','job-2','applied','2026-11-21T09:00:00Z')",
    )
    .execute(&st.pool)
    .await
    .unwrap();
    for (thread, app) in [("t-free", Some("app-2")), ("t-linked", None)] {
        let _ = link_thread(
            UserState(st.clone()),
            Path(thread.into()),
            Json(LinkThreadRequest {
                application_id: app.map(str::to_string),
            }),
        )
        .await
        .unwrap();
    }

    st.sync_google_workspace().await.unwrap();

    let rows: Vec<(String, Option<String>, String, String)> = sqlx::query_as(
        "SELECT id, application_id, link_source, subject FROM gmail_threads \
         WHERE thread_id IN ('g1','g2') ORDER BY thread_id",
    )
    .fetch_all(&st.pool)
    .await
    .unwrap();
    let manual = || "manual".to_string();
    assert_eq!(
        rows,
        [
            (
                "t-linked".into(),
                None,
                manual(),
                "Example Co: next steps".into()
            ),
            (
                "t-free".into(),
                Some("app-2".into()),
                manual(),
                "Example Co: coffee chat".into()
            ),
        ]
    );
}

#[tokio::test]
async fn routes_are_registered() {
    let app = crate::build_router(state().await);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
        )
        .await
        .unwrap();
    });
    let client = reqwest::Client::new();
    let made: Value = client
        .post(format!("{base}/api/jobs/job-1/contacts"))
        .json(&json!({"name": "Sam", "profileUrl": "https://example.com/sam"}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(made["contacts"][0]["profileUrl"], "https://example.com/sam");
    for path in [
        "/api/contacts?q=sam&exclude_job=job-2",
        "/api/jobs/job-1/contacts",
        "/api/jobs/job-1/activity",
        "/api/gmail-threads/unlinked?q=coffee&limit=5",
    ] {
        let res = client.get(format!("{base}{path}")).send().await.unwrap();
        assert_eq!(res.status(), 200, "{path}");
    }
}
