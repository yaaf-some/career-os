//! Hacker News "Who is hiring", through the official Firebase API only: Y
//! Combinator's terms forbid scraping the website. Of the monthly threads, only
//! the hiring one's top-level comments are asked for. A comment's author is
//! never decoded, so it can't be kept or printed.

use serde::{de::DeserializeOwned, Deserialize};

use super::{Api, RawHit, Read, SourceId};
use crate::{
    discovery::policy::Fetcher,
    scanner::{html, ScanError},
};

/// The account that posts the monthly threads.
const ACCOUNT: &str = "whoishiring";
/// How the hiring thread's title starts.
const TITLE: &str = "Ask HN: Who is hiring?";
/// How many of the account's newest posts are looked at. It posts three threads
/// a month.
const LOOK_BACK: usize = 6;
/// A comment's page, for the person to open. It is never fetched.
const PERMALINK: &str = "https://news.ycombinator.com/item?id=";

pub fn api() -> Api {
    // The API states no limit. A thread has some 300 top-level comments, so at
    // a second apart one read takes minutes.
    Api::at("https://hacker-news.firebaseio.com", 1, 500)
}

/// How far a thread has been read.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Cursor {
    pub thread: u64,
    /// The newest comment read. Ids only grow.
    pub comment: u64,
}

#[derive(Deserialize)]
struct Account {
    submitted: Vec<u64>,
}

#[derive(Deserialize)]
struct Story {
    #[serde(rename = "type")]
    kind: Option<String>,
    by: Option<String>,
    title: Option<String>,
    /// Left out, not empty, when there is no comment.
    kids: Option<Vec<u64>>,
    /// How many comments the story has.
    descendants: Option<u64>,
}

impl Story {
    fn is_hiring(&self) -> bool {
        self.kind.as_deref() == Some("story")
            && self.by.as_deref() == Some(ACCOUNT)
            && (self.title.as_deref()).is_some_and(|title| title.starts_with(TITLE))
    }
}

#[derive(Deserialize)]
struct Comment {
    #[serde(default)]
    deleted: bool,
    #[serde(default)]
    dead: bool,
    #[serde(rename = "type")]
    kind: Option<String>,
    parent: Option<u64>,
    text: Option<String>,
}

fn changed(why: &str) -> ScanError {
    ScanError::Format(why.to_string())
}

/// One reply from `/v0/<path>.json`. The API answers `null` for what it doesn't
/// have.
async fn get<T: DeserializeOwned>(
    fetcher: &Fetcher,
    api: &Api,
    path: &str,
) -> Result<Option<T>, ScanError> {
    let url = format!("{}/v0/{path}.json", api.base);
    super::reply(&fetcher.api(&url, api.rule).await?)
}

/// The current hiring thread and its comment ids, oldest first.
async fn hiring_thread(fetcher: &Fetcher, api: &Api) -> Result<(u64, Vec<u64>), ScanError> {
    let account: Option<Account> = get(fetcher, api, &format!("user/{ACCOUNT}")).await?;
    let newest = account.map_or_else(Vec::new, |account| account.submitted);
    for id in newest.into_iter().take(LOOK_BACK) {
        let story: Option<Story> = get(fetcher, api, &format!("item/{id}")).await?;
        let Some(story) = story.filter(Story::is_hiring) else {
            continue;
        };
        // A thread just posted has none. A count without a list is a changed
        // shape.
        let none_yet = (story.descendants == Some(0)).then(Vec::new);
        let missing = || changed("the hiring thread lists no comments");
        let mut comments = story.kids.or(none_yet).ok_or_else(missing)?;
        // The API lists them as the site ranks them.
        comments.sort_unstable();
        comments.dedup();
        return Ok((id, comments));
    }
    Err(changed("no hiring thread among the newest posts"))
}

/// True when the headline offers remote work, and not only to rule it out.
fn offers_remote(headline: &str) -> bool {
    let headline = headline.to_lowercase();
    let words: Vec<&str> = headline
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    words.iter().enumerate().any(|(i, word)| {
        let ruled_out = i > 0 && matches!(words[i - 1], "no" | "not" | "non");
        *word == "remote" && !ruled_out
    })
}

/// A job from a top-level comment, read by code alone, or `None` when it can't
/// be read.
fn hit(id: u64, thread: u64, comment: Comment) -> Option<RawHit> {
    if comment.kind.as_deref() != Some("comment") || comment.parent != Some(thread) {
        return None;
    }
    let text = comment.text?;
    // HN separates paragraphs with a bare <p>. The first one is the headline.
    let text = text.strip_prefix("<p>").unwrap_or(&text);
    let headline = text.split("<p>").next().unwrap_or_default();
    let apply = format!("{PERMALINK}{id}");
    let mut hit = RawHit::new(SourceId::Hn, headline, &apply);
    hit.id = id.to_string();
    // "Company | Role | Place" is the custom, not a rule, so the title and the
    // location are the whole headline.
    let company = headline.split_once('|').map_or("", |(first, _)| first);
    hit.company = company.to_string();
    hit.location = headline.to_string();
    hit.remote = offers_remote(&html::to_text(headline));
    hit.links = html::links(text);
    hit.description = text.replace("<p>", "<br><br>");
    hit.tidy()
}

/// Reads on from `reached`, moving it past each comment that was answered.
async fn follow(
    fetcher: &Fetcher,
    api: &Api,
    read: &mut Read,
    reached: &mut Cursor,
    unreadable: &mut usize,
) -> Result<(), ScanError> {
    let (thread, comments) = hiring_thread(fetcher, api).await?;
    if reached.thread != thread {
        *reached = Cursor { thread, comment: 0 };
    }
    let from = reached.comment;
    for id in comments.into_iter().filter(|id| *id > from) {
        let comment: Option<Comment> = get(fetcher, api, &format!("item/{id}")).await?;
        reached.comment = id;
        let Some(comment) = comment.filter(|c| !c.deleted && !c.dead) else {
            continue;
        };
        match hit(id, thread, comment) {
            Some(hit) => read.rows.push(hit),
            None => *unreadable += 1,
        }
    }
    Ok(())
}

/// The hiring thread's comments newer than `after`, oldest first, and how far
/// that got. The cap or a failed call keeps what was read, and the next read
/// goes on from there.
pub async fn read(fetcher: &Fetcher, api: &Api, after: Cursor) -> (Read, Cursor) {
    let before = fetcher.api_calls();
    let (mut read, mut reached, mut unreadable) = (Read::default(), after, 0);
    let ended = follow(fetcher, api, &mut read, &mut reached, &mut unreadable).await;
    read.stopped = ended.err();
    // Live comments of which none can be read mean the shape changed, which is
    // never "no jobs". They are read again next time.
    if read.rows.is_empty() && unreadable > 0 {
        reached = after;
        let why = format!("none of {unreadable} live comments can be read");
        read.stopped.get_or_insert_with(|| changed(&why));
    }
    read.requests = fetcher.api_calls() - before;
    (read, reached)
}

#[cfg(test)]
pub(crate) mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::discovery::sources::tests::{local, mock};

    /// Invented. The account's newest posts are the other two threads, then the
    /// hiring one, 100.
    pub const FIXTURE: &str = include_str!("fixtures/hn.json");

    fn fixture() -> Value {
        serde_json::from_str(FIXTURE).unwrap()
    }

    /// What the API would answer from `data`: `null` for what it lacks.
    pub fn answer(data: &Value, target: &str) -> String {
        let key = target.trim_start_matches("/v0/").trim_end_matches(".json");
        data.get(key).unwrap_or(&Value::Null).to_string()
    }

    /// A read against a mock of `data`, with the paths it asked for.
    async fn read_from(data: Value, after: Cursor, cap: u32) -> (Read, Cursor, Vec<String>) {
        let (base, asked) = mock(move |target| (200, answer(&data, target))).await;
        let (read, reached) = read(&Fetcher::loopback(), &local(&base, cap), after).await;
        let asked = asked.lock().unwrap().clone();
        (read, reached, asked)
    }

    fn at(thread: u64, comment: u64) -> Cursor {
        Cursor { thread, comment }
    }

    fn items(ids: &[u64]) -> Vec<String> {
        ids.iter().map(|id| format!("/v0/item/{id}.json")).collect()
    }

    #[tokio::test]
    async fn reads_only_the_hiring_threads_comments_and_no_author() {
        let (read, reached, asked) = read_from(fixture(), Cursor::default(), 50).await;
        assert!(read.stopped.is_none(), "{:?}", read.stopped);
        // Nothing of the other two threads is asked for, and the older posts
        // aren't either.
        assert_eq!(asked[0], "/v0/user/whoishiring.json");
        let wanted = items(&[300, 200, 100, 101, 102, 103, 104, 105, 106]);
        assert_eq!(asked[1..], wanted[..]);
        assert_eq!(read.requests as usize, asked.len());
        assert_eq!(reached, at(100, 106));
        // Missing, deleted, dead and another thread's comments give no job.
        assert_eq!(read.rows.len(), 2);
        assert!(!format!("{:?}", read.rows).contains("zed-author"));

        let first = &read.rows[0];
        assert_eq!((first.id.as_str(), first.company.as_str()), ("101", "Acme"));
        assert_eq!(first.title, "Acme | Platform Engineer | REMOTE");
        assert_eq!(first.location, first.title);
        assert!(first.remote && !read.rows[1].remote);
        assert_eq!(first.apply_url, "https://news.ycombinator.com/item?id=101");
        assert_eq!(first.links, ["https://jobs.ashbyhq.com/acme"]);
        assert!(first.description.contains("REMOTE\n\nWe need 2+ years"));
    }

    #[tokio::test]
    async fn only_new_comment_ids_are_read_and_a_new_thread_starts_afresh() {
        let (read, reached, asked) = read_from(fixture(), at(100, 101), 50).await;
        assert_eq!(asked[4..], items(&[102, 103, 104, 105, 106])[..]);
        assert_eq!((read.rows.len(), reached), (1, at(100, 106)));
        // Nothing new, and nothing live among the new: neither is an error.
        for after in [106, 102] {
            let mut data = fixture();
            data["item/106"] = json!({ "deleted": true });
            let (read, reached, _) = read_from(data, at(100, after), 50).await;
            assert!(read.stopped.is_none() && read.rows.is_empty(), "{after}");
            assert_eq!(reached, at(100, 106));
        }
        // A thread just posted.
        let mut data = fixture();
        data["item/100"] =
            json!({ "type": "story", "by": ACCOUNT, "title": TITLE, "descendants": 0 });
        let (read, reached, _) = read_from(data, at(90, 999), 50).await;
        assert!(read.stopped.is_none() && read.rows.is_empty());
        assert_eq!(reached, at(100, 0));
        // Last month's newer comment ids don't hide this thread's.
        let (read, ..) = read_from(fixture(), at(90, 999), 50).await;
        assert_eq!(read.rows.len(), 2);

        // The cap keeps what was read, and the next run goes on from there.
        let (capped, reached, asked) = read_from(fixture(), Cursor::default(), 5).await;
        assert_eq!((capped.rows.len(), capped.requests, asked.len()), (1, 5, 5));
        assert!(capped.stopped.unwrap().to_string().contains("nightly cap"));
        assert_eq!(reached, at(100, 101));
        let (rest, ..) = read_from(fixture(), reached, 50).await;
        assert_eq!(rest.rows.len(), 1);
    }

    #[tokio::test]
    async fn a_changed_shape_is_an_error_and_never_no_jobs() {
        // Each: what one path answers instead.
        for (path, reply) in [
            ("user/whoishiring", json!(null)),
            ("user/whoishiring", json!({ "submitted": [] })),
            ("user/whoishiring", json!({ "posts": [100] })),
            ("user/whoishiring", json!({ "submitted": "Zed" })),
            // The hiring thread is past the newest six.
            (
                "user/whoishiring",
                json!({ "submitted": [300, 200, 1, 2, 3, 4, 100] }),
            ),
            // Another account's story with the title, then a comment with it.
            (
                "item/100",
                json!({ "type": "story", "by": "zed", "title": TITLE, "kids": [101] }),
            ),
            (
                "item/100",
                json!({ "type": "comment", "by": ACCOUNT, "title": TITLE, "kids": [101] }),
            ),
            (
                "item/100",
                json!({ "type": "story", "by": ACCOUNT, "title": TITLE, "descendants": 1, "replies": [101] }),
            ),
        ] {
            let mut data = fixture();
            data[path] = reply.clone();
            let (read, reached, _) = read_from(data, at(100, 101), 50).await;
            let err = read.stopped.expect("a changed shape is an error");
            assert!(matches!(err, ScanError::Format(_)), "{reply}: {err}");
            assert!(!format!("{err} {err:?}").contains("Zed"), "{err:?}");
            assert!(read.rows.is_empty() && reached == at(100, 101), "{reply}");
        }

        // Live comments of which none can be read: renamed text, or none of it.
        for broken in [
            json!({ "type": "comment", "parent": 100, "body": "Zed" }),
            json!({ "type": "comment", "parent": 100, "text": "<p> " }),
        ] {
            let mut data = fixture();
            for id in 101..=106 {
                data[format!("item/{id}")] = broken.clone();
            }
            let (read, reached, _) = read_from(data, Cursor::default(), 50).await;
            let err = read.stopped.expect("a changed shape is an error");
            assert_eq!(
                err.to_string(),
                ScanError::Format("none of 6 live comments can be read".into()).to_string()
            );
            assert_eq!(reached, Cursor::default(), "they are read again");
        }
    }

    #[tokio::test]
    async fn a_refusal_ends_the_read_without_a_retry() {
        for status in [401, 403, 429, 503] {
            // At once, and part way through the comments.
            for (from, rows) in [("/v0/user/", 0), ("/v0/item/102.", 1)] {
                let data = fixture();
                let (base, asked) = mock(move |target| {
                    if target.starts_with(from) {
                        (status, "Zed".into())
                    } else {
                        (200, answer(&data, target))
                    }
                })
                .await;
                let api = local(&base, 50);
                let (got, reached) = read(&Fetcher::loopback(), &api, Cursor::default()).await;
                let err = got.stopped.expect("a refusal is an error");
                assert_eq!(err.to_string(), format!("HTTP {status}"));
                assert!(!format!("{err:?}").contains("Zed"));
                let asked = asked.lock().unwrap();
                assert!(asked.last().unwrap().starts_with(from), "no retry");
                assert_eq!(got.rows.len(), rows);
                // The refused comment is asked for again.
                assert_eq!(reached.comment, if rows == 0 { 0 } else { 101 });
            }
        }
    }

    #[test]
    fn remote_is_what_the_headline_offers() {
        for (headline, remote) in [
            ("Acme | REMOTE (US)", true),
            ("Acme | Remote-friendly or onsite", true),
            ("Acme | ONSITE, no remote", false),
            ("Acme | Not remote", false),
            ("Acme | Non-remote", false),
            ("Acme | No relocation, remote ok", true),
            ("Acme | Remotely based", false),
            ("Acme | Springfield", false),
        ] {
            assert_eq!(offers_remote(headline), remote, "{headline}");
        }
    }
}
