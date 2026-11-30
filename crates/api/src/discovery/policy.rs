//! What discovery may fetch, and how politely: the deny list, `robots.txt`
//! (RFC 9309), per-host spacing and nightly caps. A `Fetcher` lasts one run.

use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use reqwest::Url;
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
/// RFC 9309 asks for at least 500 KiB. A larger file refuses the whole host.
const ROBOTS_MAX_BYTES: usize = 512 * 1024;

fn host_of(url: &Url) -> &str {
    url.host_str().unwrap_or_default().trim_end_matches('.')
}

fn refused(why: &str) -> ScanError {
    ScanError::Refused(why.to_string())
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
}

/// The rules of one `robots.txt` that apply to us.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Robots {
    /// `(allow, normalized path pattern)`.
    rules: Vec<(bool, String)>,
    pub crawl_delay: Option<Duration>,
    /// `Content-Signal: ai-input=no`: code may parse a page, but its text must
    /// never reach a model.
    pub ai_input_refused: bool,
}

impl Robots {
    fn disallow_all() -> Self {
        Self {
            rules: vec![(false, "/".into())],
            ..Self::default()
        }
    }

    /// A missing file (4xx) allows everything. Anything else that stops us
    /// reading it, 429 and 5xx included, disallows everything.
    fn from_response(response: Result<Vec<u8>, ScanError>) -> Self {
        match response {
            Ok(body) => Self::parse(&String::from_utf8_lossy(&body)),
            Err(ScanError::Status {
                status: status @ 400..=499,
                ..
            }) if status != 429 => Self::default(),
            Err(_) => Self::disallow_all(),
        }
    }

    /// Every group that names us, merged; without one, every `*` group.
    pub fn parse(text: &str) -> Self {
        let (mut ours, mut star) = (Self::default(), Self::default());
        let (mut named, mut any_agent, mut in_agents) = (false, false, false);
        let (mut for_us, mut for_all) = (false, false);
        // A signal above the first group applies to everyone.
        let mut global_refusal = false;
        for line in text.trim_start_matches('\u{feff}').split(['\n', '\r']) {
            let line = line.split('#').next().unwrap_or_default();
            let Some((key, value)) = line.split_once(':') else {
                continue;
            };
            let (key, value) = (key.trim().to_ascii_lowercase(), value.trim());
            if key == "user-agent" {
                if !in_agents {
                    (for_us, for_all) = (false, false);
                }
                (any_agent, in_agents) = (true, true);
                let token: String = value
                    .chars()
                    .take_while(|c| c.is_ascii_alphabetic() || matches!(c, '-' | '_'))
                    .collect();
                if token.eq_ignore_ascii_case(PRODUCT) {
                    (for_us, named) = (true, true);
                }
                for_all |= value == "*";
                continue;
            }
            // Only a rule ends a list of user agents (RFC 9309, 2.2.1).
            let is_rule = key == "allow" || key == "disallow";
            in_agents &= !is_rule;
            let refusal = key == "content-signal" && refuses_ai_input(value);
            global_refusal |= refusal && !any_agent;
            for (applies, group) in [(for_us, &mut ours), (for_all, &mut star)] {
                if !applies {
                    continue;
                }
                if is_rule && !value.is_empty() {
                    group.rules.push((key == "allow", normalize(value)));
                }
                if key == "crawl-delay" {
                    let seconds = value.parse::<f64>().ok().filter(|s| *s >= 0.0);
                    let delay = seconds.map(|s| Duration::from_secs_f64(s.min(86_400.0)));
                    group.crawl_delay = group.crawl_delay.max(delay);
                }
                group.ai_input_refused |= refusal;
            }
        }
        let mut found = if named { ours } else { star };
        found.ai_input_refused |= global_refusal;
        found
    }

    /// The longest matching rule wins, and `Allow` wins a tie.
    pub fn allows(&self, url: &Url) -> bool {
        let path = match url.query() {
            Some(query) => normalize(&format!("{}?{query}", url.path())),
            None => normalize(url.path()),
        };
        path == "/robots.txt"
            || self
                .rules
                .iter()
                .filter(|(_, pattern)| matches_path(pattern, &path))
                .max_by_key(|(allow, pattern)| (pattern.len(), *allow))
                .is_none_or(|(allow, _)| *allow)
    }
}

/// `search=yes, ai-input=no`, possibly after a path. Any refusal counts.
fn refuses_ai_input(value: &str) -> bool {
    value.split(',').any(|pair| {
        pair.split_once('=').is_some_and(|(key, answer)| {
            key.split_whitespace()
                .last()
                .is_some_and(|k| k.eq_ignore_ascii_case("ai-input"))
                && answer.trim().eq_ignore_ascii_case("no")
        })
    })
}

/// One spelling for rules and paths: bytes outside printable ASCII are
/// percent-encoded, and encoded unreserved characters are decoded.
fn normalize(path: &str) -> String {
    let bytes = path.as_bytes();
    let mut out = String::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = bytes
            .get(i + 1..i + 3)
            .filter(|h| bytes[i] == b'%' && h.iter().all(u8::is_ascii_hexdigit))
            .and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok());
        let (byte, width) = hex.map_or((bytes[i], 1), |decoded| (decoded, 3));
        let unreserved = byte.is_ascii_alphanumeric() || b"-._~".contains(&byte);
        let literal = if width == 3 {
            unreserved
        } else {
            byte.is_ascii_graphic()
        };
        if literal {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
        i += width;
    }
    out
}

/// `*` matches anything and a final `$` anchors the end.
fn matches_path(pattern: &str, path: &str) -> bool {
    let (pattern, anchored) = match pattern.strip_suffix('$') {
        Some(rest) => (rest, true),
        None => (pattern, false),
    };
    let mut parts = pattern.split('*');
    let first = parts.next().unwrap_or_default();
    let Some(mut rest) = path.strip_prefix(first) else {
        return false;
    };
    let mut parts = parts.peekable();
    while let Some(part) = parts.next() {
        if anchored && parts.peek().is_none() {
            return rest.ends_with(part);
        }
        match rest.find(part) {
            Some(at) => rest = &rest[at + part.len()..],
            None => return false,
        }
    }
    !anchored || rest.is_empty()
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
pub struct HostState {
    last_done: Option<Instant>,
    requests: u32,
    backed_off: bool,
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
}

impl Pacer {
    fn host(&self, host: &str) -> Arc<tokio::sync::Mutex<HostState>> {
        let mut hosts = self.hosts.lock().unwrap_or_else(|e| e.into_inner());
        hosts.entry(host.to_string()).or_default().clone()
    }

    pub async fn turn(
        &self,
        host: &str,
        rule: HostRule,
        crawl_delay: Option<Duration>,
    ) -> Result<Turn, ScanError> {
        let state = self.host(host).lock_owned().await;
        if state.backed_off {
            return Err(refused("the host asked us to slow down"));
        }
        if state.requests >= rule.nightly_cap {
            return Err(refused("the host's nightly cap is used up"));
        }
        if let Some(done) = state.last_done {
            let gap = rule.spacing.max(crawl_delay.unwrap_or_default());
            tokio::time::sleep_until(done + gap).await;
        }
        let mut turn = Turn(state);
        turn.0.requests += 1;
        Ok(turn)
    }

    /// No more requests to this host for the rest of the run.
    pub async fn back_off(&self, host: &str) {
        self.host(host).lock().await.backed_off = true;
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
        }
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
                self.turn(&hop, robots.crawl_delay, last).await
            })
            .await;
        self.heed(&fetched, &host).await;
        let (url, body) = fetched?;
        Ok(Page {
            url,
            body,
            model_may_read: model_open.load(Ordering::Relaxed),
        })
    }

    async fn turn(
        &self,
        url: &Url,
        crawl_delay: Option<Duration>,
        last: &Mutex<String>,
    ) -> Result<Turn, ScanError> {
        let host = host_of(url);
        *last.lock().unwrap_or_else(|e| e.into_inner()) = host.to_string();
        self.pacer.turn(host, self.rule, crawl_delay).await
    }

    /// A 429 or 503 closes the host that sent it.
    async fn heed<T>(&self, fetched: &Result<T, ScanError>, host: &Mutex<String>) {
        if let Err(ScanError::Status {
            status: 429 | 503, ..
        }) = fetched
        {
            let host = host.lock().unwrap_or_else(|e| e.into_inner()).clone();
            self.pacer.back_off(&host).await;
        }
    }

    /// The origin's rules, read once per run.
    async fn robots_for(&self, url: &Url) -> Result<Robots, ScanError> {
        let file = url.join("/robots.txt").map_err(|_| refused("not a URL"))?;
        let cell = {
            let mut all = self.robots.lock().unwrap_or_else(|e| e.into_inner());
            all.entry(file.to_string()).or_default().clone()
        };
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
            self.heed(&fetched, &host).await;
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
            // Our groups merge, in any case, and hide the `*` group. A sitemap
            // line does not split a list of user agents.
            (
                "User-agent: *\nDisallow: /\n\nUser-agent: other\nSitemap: x\nuser-agent: Career-OS-Discovery/9\n\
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
    fn robots_delay_and_content_signal() {
        let read = |file: &str| {
            let robots = Robots::parse(file);
            (
                robots.crawl_delay.map(|d| d.as_secs()),
                robots.ai_input_refused,
            )
        };
        for (file, expected) in [
            ("User-agent: *\nCrawl-delay: 7\nAllow: /", (Some(7), false)),
            (
                "User-agent: *\nCrawl-delay: -1\nCrawl-delay: soon",
                (None, false),
            ),
            ("User-agent: *\nCrawl-delay: 1e300", (Some(86_400), false)),
            (
                "User-agent: *\nContent-Signal: search=yes, ai-train=no, use=reference",
                (None, false),
            ),
            (
                "User-agent: *\nContent-Signal: search=yes, AI-Input = No\nAllow: /",
                (None, true),
            ),
            (
                "User-agent: *\nContent-Signal: /blog ai-input=no",
                (None, true),
            ),
            (
                "Content-Signal: ai-input=no\nUser-agent: *\nAllow: /",
                (None, true),
            ),
            (
                "User-agent: other\nContent-Signal: ai-input=no\nDisallow: /x",
                (None, false),
            ),
        ] {
            assert_eq!(read(file), expected, "{file}");
        }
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
            https://himalayas.app/jobs/apiary"
            .split_whitespace()
        {
            assert!(is_denied(&url(denied)), "{denied}");
        }
        for open in "https://example.com/linkedin https://notlinkedin.example/ \
            https://himalayas.app/jobs/api https://himalayas.app/jobs/api/search?q=sre"
            .split_whitespace()
        {
            assert!(!is_denied(&url(open)), "{open}");
        }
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
        pacer.back_off("b.example").await;
        assert!(pacer.turn("b.example", rule, None).await.is_err());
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
