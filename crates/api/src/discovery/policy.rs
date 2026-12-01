//! What discovery may fetch, and how politely: the deny list, `robots.txt`
//! (RFC 9309, parsed by the `robotxt` crate), `Content-Signal`, per-host
//! spacing and nightly caps. A `Fetcher` lasts one run.

use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex, MutexGuard,
    },
    time::Duration,
};

use reqwest::Url;
use robotxt::Robots as Rules;
use tokio::{
    sync::{OnceCell, OwnedMutexGuard},
    time::Instant,
};

use crate::scanner::{
    http::{Http, PAGE_MAX_BYTES},
    ScanError,
};

/// The name `robots.txt` groups are matched against.
const PRODUCT: &str = "career-os-discovery";
/// Honest, and with no personal contact.
pub const USER_AGENT: &str = concat!("career-os-discovery/", env!("CARGO_PKG_VERSION"));
/// What the parser reads, and RFC 9309's minimum. A larger file refuses the
/// whole host rather than being read in part.
const ROBOTS_MAX_BYTES: usize = robotxt::BYTE_LIMIT;
/// A rule no real file has. It stands in for a refusing `Content-Signal` line,
/// so the parser's own grouping says whether that line applies to us.
const NO_AI_INPUT_MARK: &str = "/~no-ai-input";
/// The longest wait a `Crawl-delay` can ask for: the host's night is then over.
const MAX_DELAY: Duration = Duration::from_secs(86_400);

fn host_of(url: &Url) -> &str {
    url.host_str().unwrap_or_default().trim_end_matches('.')
}

fn refused(why: &str) -> ScanError {
    ScanError::Refused(why.to_string())
}

/// For short sections that cannot leave their data half-written.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Sites that are never fetched, however the URL was found.
pub fn is_denied(url: &Url) -> bool {
    let host = host_of(url);
    let under = |domain: &str| {
        host.strip_suffix(domain)
            .is_some_and(|sub| sub.is_empty() || sub.ends_with('.'))
    };
    // A whole label, so country domains and subdomains are covered too.
    let brand = |label| matches!(label, "linkedin" | "indeed" | "wellfound" | "telegram");
    host.split('.').any(brand)
        || ["lnkd.in", "angel.co", "t.me"].into_iter().any(under)
        // Himalayas allows its API and closes its job pages to automation.
        || (under("himalayas.app")
            && url.path() != "/jobs/api"
            && !url.path().starts_with("/jobs/api/"))
        // Remotive is dropped: its terms bar automated access.
        || under("remotive.com")
        // Y Combinator's terms forbid scraping the site. Its API is elsewhere.
        || under("news.ycombinator.com")
}

/// What one `robots.txt` means for us.
#[derive(Debug, Clone)]
pub struct Robots {
    rules: Rules,
    /// `Content-Signal: ai-input=no`: code may parse a page, but its text must
    /// never reach a model.
    pub ai_input_refused: bool,
}

impl Robots {
    pub fn parse(text: &str) -> Self {
        Self {
            rules: Rules::parse(text.as_bytes(), PRODUCT),
            ai_input_refused: refuses_ai_input(text),
        }
    }

    /// A missing file (4xx) allows everything. Anything else that stops us
    /// reading it disallows everything: 429, 5xx, too many redirects.
    fn from_response(response: Result<Vec<u8>, ScanError>) -> Self {
        let rules = match response {
            Ok(body) => return Self::parse(&String::from_utf8_lossy(&body)),
            Err(ScanError::Status {
                status: status @ 400..=499,
                ..
            }) if status != 429 => Rules::allow_all(),
            Err(_) => Rules::disallow_all(),
        };
        Self {
            rules,
            ai_input_refused: false,
        }
    }

    pub fn allows(&self, url: &Url) -> bool {
        self.rules.is_url_allowed(url)
    }

    pub fn crawl_delay(&self) -> Option<Duration> {
        self.rules.crawl_delay()
    }
}

/// True when a group that applies to us, or a line above the first group,
/// says `ai-input=no`.
fn refuses_ai_input(text: &str) -> bool {
    let (mut marked, mut grouped) = (String::new(), false);
    for line in text.trim_start_matches('\u{feff}').split(['\n', '\r']) {
        let uncommented = line.split('#').next().unwrap_or_default();
        let (key, value) = uncommented.split_once(':').unwrap_or_default();
        grouped |= key.trim().eq_ignore_ascii_case("user-agent");
        if key.trim().eq_ignore_ascii_case("content-signal") && signal_refuses(value) {
            if !grouped {
                return true;
            }
            marked.push_str("Disallow:");
            marked.push_str(NO_AI_INPUT_MARK);
        } else {
            marked.push_str(line);
        }
        marked.push('\n');
    }
    Rules::parse(marked.as_bytes(), PRODUCT)
        .matching_rule(NO_AI_INPUT_MARK)
        .is_some_and(|rule| rule.pattern() == NO_AI_INPUT_MARK)
}

/// `search=yes, ai-input=no`, possibly after a path. Any refusal counts.
fn signal_refuses(value: &str) -> bool {
    value.split(',').any(|pair| {
        pair.split_once('=').is_some_and(|(key, answer)| {
            key.split_whitespace()
                .last()
                .is_some_and(|k| k.eq_ignore_ascii_case("ai-input"))
                && answer.trim().eq_ignore_ascii_case("no")
        })
    })
}

/// How often one host may be asked.
#[derive(Debug, Clone, Copy)]
pub struct HostRule {
    pub spacing: Duration,
    pub nightly_cap: u32,
}

impl HostRule {
    /// Pages, and each host's `robots.txt`.
    pub const PAGE: Self = Self {
        spacing: Duration::from_secs(5),
        nightly_cap: 20,
    };

    /// A documented API at its stated interval, never under a second.
    pub fn api(stated: Duration, nightly_cap: u32) -> Self {
        Self {
            spacing: stated.max(Duration::from_secs(1)),
            nightly_cap,
        }
    }
}

#[derive(Default)]
struct HostState {
    last_done: Option<Instant>,
    requests: u32,
}

/// The right to send one request. The gap to the next one starts on drop.
pub struct Turn(OwnedMutexGuard<HostState>);

impl Drop for Turn {
    fn drop(&mut self) {
        self.0.last_done = Some(Instant::now());
    }
}

/// One request at a time per host, spaced and capped.
#[derive(Default)]
pub struct Pacer {
    hosts: Mutex<HashMap<String, Arc<tokio::sync::Mutex<HostState>>>>,
    /// Outside the per-host lock, so a 429 also stops requests already
    /// waiting for their turn.
    backed_off: Mutex<HashSet<String>>,
    /// No request starts at or after this: the night's window closes.
    until: Option<Instant>,
}

impl Pacer {
    pub async fn turn(
        &self,
        host: &str,
        rule: HostRule,
        crawl_delay: Option<Duration>,
    ) -> Result<Turn, ScanError> {
        let slot = lock(&self.hosts)
            .entry(host.to_string())
            .or_default()
            .clone();
        let mut state = slot.lock_owned().await;
        self.check_open(host)?;
        if state.requests >= rule.nightly_cap {
            return Err(refused("the host's nightly cap is used up"));
        }
        let asked = crawl_delay.unwrap_or_default().min(MAX_DELAY);
        let gap = rule.spacing.max(asked);
        let due = state.last_done.map(|done| done + gap);
        let starts = due.unwrap_or_else(Instant::now).max(Instant::now());
        if self.until.is_some_and(|until| starts >= until) {
            return Err(refused("the night's window is over"));
        }
        if let Some(due) = due {
            tokio::time::sleep_until(due).await;
            self.check_open(host)?;
        }
        state.requests += 1;
        Ok(Turn(state))
    }

    fn check_open(&self, host: &str) -> Result<(), ScanError> {
        if lock(&self.backed_off).contains(host) {
            return Err(refused("the host asked us to slow down"));
        }
        Ok(())
    }

    /// No more requests to this host for the rest of the run.
    pub fn back_off(&self, host: &str) {
        lock(&self.backed_off).insert(host.to_string());
    }
}

/// A fetched page.
#[derive(Debug)]
pub struct Page {
    /// Where the body came from, after any redirects.
    pub url: Url,
    pub body: Vec<u8>,
    /// False when any host on the way said `ai-input=no`.
    pub model_may_read: bool,
}

/// Fetches pages for one run, so `robots.txt`, spacing and caps start afresh.
pub struct Fetcher {
    http: Http,
    rule: HostRule,
    pacer: Pacer,
    robots: Mutex<HashMap<String, Arc<OnceCell<Robots>>>>,
    api_calls: AtomicU32,
}

impl Fetcher {
    pub fn new() -> Result<Self, ScanError> {
        Ok(Self::with(Http::with_user_agent(USER_AGENT)?))
    }

    fn with(http: Http) -> Self {
        Self {
            http,
            rule: HostRule::PAGE,
            pacer: Pacer::default(),
            robots: Mutex::default(),
            api_calls: AtomicU32::new(0),
        }
    }

    /// Starts no request at or after `deadline`. A source then stops as it
    /// does at a cap, keeping what it read.
    pub fn until(mut self, deadline: Instant) -> Self {
        self.pacer.until = Some(deadline);
        self
    }

    /// API calls sent so far.
    pub fn api_calls(&self) -> u32 {
        self.api_calls.load(Ordering::Relaxed)
    }

    /// A page, if the deny list, `robots.txt` and the host's limits allow it,
    /// on the first URL and on every redirect.
    pub async fn page(&self, url: &str) -> Result<Page, ScanError> {
        let (model_open, host) = (AtomicBool::new(true), Mutex::new(String::new()));
        let (open, last) = (&model_open, &host);
        let fetched = self
            .http
            .get_following(url, PAGE_MAX_BYTES, |hop| async move {
                if is_denied(&hop) {
                    return Err(refused("the site is on the deny list"));
                }
                let robots = self.robots_for(&hop).await?;
                if !robots.allows(&hop) {
                    return Err(refused("robots.txt does not allow it"));
                }
                if robots.ai_input_refused {
                    open.store(false, Ordering::Relaxed);
                }
                self.turn(&hop, robots.crawl_delay(), last).await
            })
            .await;
        self.heed(&fetched, &host);
        let (url, body) = fetched?;
        Ok(Page {
            url,
            body,
            model_may_read: model_open.load(Ordering::Relaxed),
        })
    }

    /// One call to a documented API. It follows its own terms and limits
    /// (decision 3), so robots.txt isn't read. The deny list, the address
    /// check, `rule` and the back-off still apply, and no redirect is followed.
    pub async fn api(&self, url: &str, rule: HostRule) -> Result<Vec<u8>, ScanError> {
        let (sent, host) = (AtomicBool::new(false), Mutex::new(String::new()));
        let (first, last) = (&sent, &host);
        let fetched = self
            .http
            .get_following(url, PAGE_MAX_BYTES, |hop| async move {
                if first.swap(true, Ordering::Relaxed) {
                    return Err(refused("the API sent a redirect"));
                }
                if is_denied(&hop) {
                    return Err(refused("the site is on the deny list"));
                }
                *lock(last) = host_of(&hop).to_string();
                let turn = self.pacer.turn(host_of(&hop), rule, None).await?;
                self.api_calls.fetch_add(1, Ordering::Relaxed);
                Ok(turn)
            })
            .await;
        self.heed(&fetched, &host);
        fetched.map(|(_, body)| body)
    }

    /// A fetcher that reaches loopback mock servers.
    #[cfg(test)]
    pub(crate) fn loopback() -> Self {
        Self::with(Http::loopback_as(USER_AGENT))
    }

    async fn turn(
        &self,
        url: &Url,
        crawl_delay: Option<Duration>,
        last: &Mutex<String>,
    ) -> Result<Turn, ScanError> {
        let host = host_of(url);
        *lock(last) = host.to_string();
        self.pacer.turn(host, self.rule, crawl_delay).await
    }

    /// A 429 or 503 closes the host that sent it.
    fn heed<T>(&self, fetched: &Result<T, ScanError>, host: &Mutex<String>) {
        if let Err(ScanError::Status {
            status: 429 | 503, ..
        }) = fetched
        {
            self.pacer.back_off(&lock(host));
        }
    }

    /// The origin's rules, read once per run.
    async fn robots_for(&self, url: &Url) -> Result<Robots, ScanError> {
        let file = url.join("/robots.txt").map_err(|_| refused("not a URL"))?;
        let cell = lock(&self.robots)
            .entry(file.to_string())
            .or_default()
            .clone();
        let robots = cell.get_or_init(|| async {
            let host = Mutex::new(String::new());
            let last = &host;
            let fetched = self
                .http
                .get_following(file.as_str(), ROBOTS_MAX_BYTES, |hop| async move {
                    if is_denied(&hop) {
                        return Err(refused("the site is on the deny list"));
                    }
                    self.turn(&hop, None, last).await
                })
                .await;
            self.heed(&fetched, &host);
            Robots::from_response(fetched.map(|(_, body)| body))
        });
        Ok(robots.await.clone())
    }
}

#[cfg(test)]
mod tests {
    use axum::{
        http::{header, HeaderMap, StatusCode},
        routing::get,
        Router,
    };

    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    /// Which of `paths` the file allows, as `+` and `-`.
    fn verdicts(robots: &Robots, paths: &str) -> String {
        paths
            .split_whitespace()
            .map(|path| {
                let allowed = robots.allows(&url(&format!("https://example.com{path}")));
                if allowed {
                    '+'
                } else {
                    '-'
                }
            })
            .collect()
    }

    /// The parser's behaviour we rely on, so an upgrade cannot change it
    /// unnoticed.
    #[test]
    fn robots_groups_longest_match_and_wildcards() {
        for (file, paths, expected) in [
            // Longest match wins, a tie goes to Allow, an empty rule is none.
            (
                "User-agent: *\nDisallow: /jobs\nAllow: /jobs/open\nDisallow: /tie\nAllow: /tie\nDisallow:",
                "/ /jobs /jobs/open/1 /jobsx /tie /robots.txt",
                "+-+-++",
            ),
            // `*` and `$`.
            (
                "User-agent: *\nDisallow: /*.pdf$\nDisallow: /a/*/private\nDisallow: /end$\nDisallow: /*?s=",
                "/x.pdf /x.pdf?v=1 /a/b/c/private/1 /a/private /end /ending /list?s=1",
                "-+-+-+-",
            ),
            // Our groups merge, in any case, and hide the `*` group.
            (
                "User-agent: *\nDisallow: /\n\nUser-agent: other\nSitemap: x\nuser-agent: Career-OS-Discovery\n\
                 Disallow: /one\n\nUser-agent: career-os-discovery\nDisallow: /two # why",
                "/ /one /two",
                "+--",
            ),
            // A group that names us and has no rules allows everything.
            (
                "User-agent: career-os-discovery\nAllow:\nUser-agent: *\nDisallow: /",
                "/a",
                "+",
            ),
            ("Disallow: /\nUser-agent: other\nDisallow: /", "/a", "+"),
            // One spelling for encoded paths.
            (
                "User-agent: *\nDisallow: /caf\u{e9}\nDisallow: /%7Ejobs",
                "/caf%c3%a9 /~jobs /cafe",
                "--+",
            ),
        ] {
            assert_eq!(verdicts(&Robots::parse(file), paths), expected, "{file}");
        }
    }

    #[test]
    fn content_signal_follows_the_group_that_applies() {
        for (file, refused) in [
            ("User-agent: *\nContent-Signal: search=yes, ai-train=no, use=reference", false),
            ("User-agent: *\nContent-Signal: search=yes, AI-Input = No\nAllow: /", true),
            ("User-agent: *\r\nContent-Signal: /blog ai-input=no # why\r\n", true),
            ("Content-Signal: ai-input=no\nUser-agent: *\nAllow: /", true),
            ("User-agent: other\nContent-Signal: ai-input=no\nDisallow: /x", false),
            ("User-agent: *\nContent-Signal: ai-input=no\nUser-agent: career-os-discovery\nAllow: /", false),
            ("User-agent: career-os-discovery\nContent-Signal: ai-input=no\nDisallow: /", true),
            ("User-agent: *\nContent-Signal: ai-input=yes\nDisallow: /", false),
        ] {
            let robots = Robots::parse(file);
            assert_eq!(robots.ai_input_refused, refused, "{file}");
        }
        let delay = |file| Robots::parse(file).crawl_delay().map(|d| d.as_secs());
        assert_eq!(delay("User-agent: *\nCrawl-delay: 7\nAllow: /"), Some(7));
        assert_eq!(
            delay("User-agent: *\nCrawl-delay: -1\nCrawl-delay: soon"),
            None
        );
        // The signal never changes what may be fetched.
        let robots = Robots::parse("User-agent: *\nContent-Signal: ai-input=no");
        assert_eq!(verdicts(&robots, "/a /~no-ai-input"), "++");
    }

    #[test]
    fn a_missing_robots_file_allows_and_a_failing_one_does_not() {
        let status = |status| {
            Err(ScanError::Status {
                status,
                location: None,
                retry_after: None,
            })
        };
        for (response, allowed) in [
            (status(401), true),
            (status(404), true),
            (status(410), true),
            (status(429), false),
            (status(500), false),
            (status(503), false),
            (status(302), false),
            (Err(ScanError::Request("unreachable".into())), false),
            (Err(ScanError::TooLarge(ROBOTS_MAX_BYTES)), false),
            (Err(refused("too many redirects")), false),
            (Ok(b"User-agent: *\nDisallow: /".to_vec()), false),
        ] {
            let label = format!("{response:?}");
            let robots = Robots::from_response(response);
            assert_eq!(
                robots.allows(&url("https://example.com/a")),
                allowed,
                "{label}"
            );
        }
    }

    #[test]
    fn the_deny_list() {
        for denied in "https://linkedin.com/jobs https://uk.linkedin.com./x https://lnkd.in/x \
            https://www.indeed.com/viewjob https://indeed.co.uk/ https://wellfound.com/jobs \
            https://angel.co/x https://t.me/ https://telegram.org/ https://telegram.me/ \
            https://himalayas.app/companies/acme/jobs/1 https://www.himalayas.app/jobs \
            https://himalayas.app/jobs/apiary https://remotive.com/remote-jobs/devops \
            https://www.remotive.com/ https://remotive.com/sitemap.xml \
            https://remotive.com/remote-jobs/feed https://remotive.com/api/remote-jobs \
            https://news.ycombinator.com/item?id=1"
            .split_whitespace()
        {
            assert!(is_denied(&url(denied)), "{denied}");
        }
        for open in "https://example.com/linkedin https://notlinkedin.example/ \
            https://himalayas.app/jobs/api https://himalayas.app/jobs/api/search?q=sre \
            https://hacker-news.firebaseio.com/v0/item/1.json https://www.ycombinator.com/companies"
            .split_whitespace()
        {
            assert!(!is_denied(&url(open)), "{open}");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn no_request_starts_at_or_after_the_deadline() {
        let rule = HostRule {
            spacing: Duration::from_secs(5),
            nightly_cap: 20,
        };
        let start = Instant::now();
        let pacer = Pacer {
            until: Some(start + Duration::from_secs(12)),
            ..Pacer::default()
        };
        // At 0, 5 and 10 seconds. The next would start at 15.
        for _ in 0..3 {
            drop(pacer.turn("a.example", rule, None).await.unwrap());
        }
        let late = pacer.turn("a.example", rule, None).await.err().unwrap();
        assert!(late.to_string().contains("window is over"), "{late}");
        // It is refused at once rather than after the wait.
        assert_eq!(start.elapsed(), Duration::from_secs(10));
        // Another host still has time, until the window closes for all.
        drop(pacer.turn("b.example", rule, None).await.unwrap());
        tokio::time::advance(Duration::from_secs(2)).await;
        assert!(pacer.turn("c.example", rule, None).await.is_err());
    }

    #[tokio::test(start_paused = true)]
    async fn one_host_is_spaced_and_capped() {
        let pacer = Pacer::default();
        let rule = HostRule {
            spacing: Duration::from_secs(5),
            nightly_cap: 3,
        };
        let start = Instant::now();
        let secs = || start.elapsed().as_secs();
        let first = pacer.turn("a.example", rule, None).await.unwrap();
        // The gap runs from the end of a request, not from its start.
        tokio::time::sleep(Duration::from_secs(2)).await;
        drop(first);
        drop(pacer.turn("b.example", rule, None).await.unwrap());
        assert_eq!(secs(), 2, "another host does not wait");
        drop(pacer.turn("a.example", rule, None).await.unwrap());
        assert_eq!(secs(), 7);
        let slow = Some(Duration::from_secs(9));
        drop(pacer.turn("a.example", rule, slow).await.unwrap());
        assert_eq!(secs(), 16, "Crawl-delay is honoured");
        assert!(pacer.turn("a.example", rule, None).await.is_err(), "cap");
        // An absurd Crawl-delay waits at most a day, and never overflows.
        drop(pacer.turn("d.example", rule, None).await.unwrap());
        drop(
            pacer
                .turn("d.example", rule, Some(Duration::MAX))
                .await
                .unwrap(),
        );
        assert_eq!(secs(), 16 + 86_400);
        // A back-off also stops a request that is already waiting its turn.
        let held = pacer.turn("c.example", rule, None).await.unwrap();
        let (waiting, ()) = tokio::join!(pacer.turn("c.example", rule, None), async {
            pacer.back_off("c.example");
            drop(held);
        });
        assert!(waiting.is_err());
        let api = |s| HostRule::api(Duration::from_millis(s), 1).spacing;
        assert_eq!((api(100).as_secs(), api(3_000).as_secs()), (1, 3));
    }

    /// A fetcher for a loopback mock, with no wait between requests.
    async fn mock(robots: &'static str) -> (Fetcher, String) {
        let to = |target: &'static str| {
            get(move || async move { (StatusCode::FOUND, [(header::LOCATION, target)]) })
        };
        let agent = |headers: HeaderMap| async move {
            headers[header::USER_AGENT].to_str().unwrap().to_string()
        };
        let app = Router::new()
            .route("/robots.txt", get(move || async move { robots }))
            .route("/page", get(agent))
            .route("/hop1", to("/page"))
            .route("/hop2", to("/hop1"))
            .route("/hop3", to("/hop2"))
            .route("/hop4", to("/hop3"))
            .route("/to-private", to("https://10.0.0.1/"))
            .route("/to-http", to("http://example.com/"))
            .route("/to-denied", to("https://www.linkedin.com/jobs"))
            .route("/to-closed", to("/closed"))
            .route("/closed", get(|| async { "never served" }))
            .route("/busy", get(|| async { StatusCode::TOO_MANY_REQUESTS }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let mut fetcher = Fetcher::with(Http::loopback_as(USER_AGENT));
        fetcher.rule.spacing = Duration::ZERO;
        (fetcher, base)
    }

    #[tokio::test]
    async fn every_redirect_hop_is_checked_again() {
        let (fetcher, base) = mock("User-agent: *\nDisallow: /closed").await;
        let page = fetcher.page(&format!("{base}/hop3")).await.unwrap();
        assert_eq!(page.url.path(), "/page");
        assert!(page.model_may_read);
        assert_eq!(page.body, USER_AGENT.as_bytes(), "the test client's name");
        for (path, why) in [
            ("/hop4", "too many redirects"),
            ("/to-private", "not public"),
            ("/to-http", "only https"),
            ("/to-denied", "deny list"),
            ("/to-closed", "robots.txt"),
            ("/closed", "robots.txt"),
        ] {
            let err = fetcher.page(&format!("{base}{path}")).await.unwrap_err();
            assert!(err.to_string().contains(why), "{path}: {err}");
        }
    }

    #[tokio::test]
    async fn an_api_call_skips_robots_but_follows_no_redirect_and_backs_off() {
        let (fetcher, base) = mock("User-agent: *\nDisallow: /").await;
        let rule = HostRule {
            spacing: Duration::ZERO,
            nightly_cap: 4,
        };
        let get = |path: &str| {
            let url = format!("{base}{path}");
            let fetcher = &fetcher;
            async move { fetcher.api(&url, rule).await }
        };
        assert_eq!(get("/page").await.unwrap(), USER_AGENT.as_bytes());
        let moved = get("/hop1").await.unwrap_err();
        assert!(moved.to_string().contains("redirect"), "{moved}");
        let denied = fetcher.api("https://remotive.com/api/remote-jobs", rule);
        let denied = denied.await.unwrap_err();
        assert!(denied.to_string().contains("deny list"), "{denied}");
        assert!(get("/busy").await.is_err());
        let next = get("/page").await.unwrap_err();
        assert!(next.to_string().contains("slow down"), "{next}");
    }

    #[tokio::test]
    async fn ai_input_refusal_marks_the_page_and_429_closes_the_host() {
        let (fetcher, base) = mock("User-agent: *\nContent-Signal: ai-input=no").await;
        let page = fetcher.page(&format!("{base}/page")).await.unwrap();
        assert!(!page.model_may_read);
        let busy = fetcher.page(&format!("{base}/busy")).await.unwrap_err();
        assert!(
            matches!(busy, ScanError::Status { status: 429, .. }),
            "{busy}"
        );
        let next = fetcher.page(&format!("{base}/page")).await.unwrap_err();
        assert!(next.to_string().contains("slow down"), "{next}");
    }
}
