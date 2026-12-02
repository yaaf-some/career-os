//! The only way the scanner reaches the network: a GET that can reach public
//! https addresses and nothing else. `post` gives Web Push (EVO-27a) the same
//! guard for its one outbound request.

use std::{
    future::Future,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};

use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    header, redirect, Url,
};

use super::ScanError;

/// Body cap for ATS board APIs, which return a whole board in one response.
pub const BOARD_MAX_BYTES: usize = 32 * 1024 * 1024;
/// Greenhouse's `/offices` repeats the job list once per office.
pub const OFFICES_MAX_BYTES: usize = 64 * 1024 * 1024;
/// Body cap for any other page.
pub const PAGE_MAX_BYTES: usize = 5 * 1024 * 1024;
/// Hops `get_following` takes before it gives up.
const MAX_REDIRECTS: usize = 3;
const TIMEOUT: Duration = Duration::from_secs(30);
const USER_AGENT: &str = "Mozilla/5.0 (compatible; career-os-scanner/0.1)";

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_multicast()
        || ip.is_broadcast()
        || ip.is_unspecified()
        || ip.is_documentation()
        || a == 0
        || (a == 100 && (64..128).contains(&b)) // CGNAT, which Tailscale uses
        || (a == 192 && b == 0 && c == 0)
        || (a == 198 && (b == 18 || b == 19))
        || a >= 240)
}

/// An allowlist: global unicast only, without the tunnel and documentation
/// ranges inside it.
fn is_public_v6(ip: Ipv6Addr) -> bool {
    let [first, second, ..] = ip.segments();
    (first & 0xe000) == 0x2000
        && !(first == 0x2001 && (second == 0 || second == 0x0db8))
        && first != 0x2002
}

pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => v6
            .to_ipv4_mapped()
            .map_or_else(|| is_public_v6(v6), is_public_v4),
    }
}

/// https on the default port, no credentials, and no non-public IP literal
/// (reqwest does not send literals to the resolver).
fn check_url(url: &Url) -> Result<(), ScanError> {
    let refuse = |why: &str| Err(ScanError::Refused(why.to_string()));
    if url.scheme() != "https" {
        return refuse("only https is allowed");
    }
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return refuse("credentials and unusual ports are not allowed");
    }
    let host = url.host_str().unwrap_or_default();
    let literal = host.trim_start_matches('[').trim_end_matches(']').parse();
    match literal {
        Ok(ip) if !is_public(ip) => refuse("the address is not public"),
        _ if host.is_empty() => refuse("the URL has no host"),
        _ => Ok(()),
    }
}

/// One non-public address refuses the whole name.
fn only_public(addrs: Vec<SocketAddr>) -> Result<Vec<SocketAddr>, &'static str> {
    if addrs.is_empty() || addrs.iter().any(|a| !is_public(a.ip())) {
        return Err("the name does not resolve to public addresses only");
    }
    Ok(addrs)
}

/// Checks the very addresses that get dialled, so DNS rebinding has no window.
struct PublicOnly;

impl Resolve for PublicOnly {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let found = tokio::net::lookup_host((name.as_str(), 0)).await?;
            let addrs = only_public(found.collect())?;
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

/// `Retry-After` in seconds, at most 30; 2 seconds when it is absent or a date.
fn retry_delay(retry_after: Option<&str>) -> Duration {
    let seconds = retry_after.and_then(|v| v.trim().parse::<u64>().ok());
    Duration::from_secs(seconds.map_or(2, |s| s.min(30)))
}

/// The error with its causes, and without the URL.
fn request_error(err: reqwest::Error) -> ScanError {
    let err = err.without_url();
    let mut message = err.to_string();
    let mut cause = std::error::Error::source(&err);
    while let Some(next) = cause {
        message = format!("{message}: {next}");
        cause = next.source();
    }
    ScanError::Request(message)
}

fn builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(TIMEOUT)
        .redirect(redirect::Policy::none())
        // A proxy would resolve names itself, past the check.
        .no_proxy()
}

/// The status line of a `post` answer.
#[derive(Debug, Clone)]
pub struct PostAnswer {
    pub status: u16,
    pub retry_after: Option<String>,
}

/// Refuses a URL that `Http` would never dial: not https, a credential or an
/// unusual port, or a non-public IP literal. Names are checked again, at
/// connect time, by the resolver.
pub fn check_public_https(url: &str) -> Result<(), ScanError> {
    let url = Url::parse(url).map_err(|_| ScanError::Refused("not a URL".into()))?;
    check_url(&url)
}

#[derive(Clone)]
pub struct Http {
    client: reqwest::Client,
    /// Lets tests reach their own mock servers. Not in release builds.
    #[cfg(test)]
    loopback: bool,
}

impl Http {
    pub fn new() -> Result<Self, ScanError> {
        Self::with_user_agent(USER_AGENT)
    }

    /// The same guard under another name (EVO-18's discovery).
    pub fn with_user_agent(user_agent: &str) -> Result<Self, ScanError> {
        let client = builder()
            .user_agent(user_agent)
            .dns_resolver(Arc::new(PublicOnly))
            .build()
            .map_err(request_error)?;
        Ok(Self {
            client,
            #[cfg(test)]
            loopback: false,
        })
    }

    #[cfg(test)]
    pub fn loopback() -> Self {
        Self::loopback_as(USER_AGENT)
    }

    #[cfg(test)]
    pub fn loopback_as(user_agent: &str) -> Self {
        let client = builder().user_agent(user_agent).build().unwrap();
        Self {
            client,
            loopback: true,
        }
    }

    fn check(&self, url: &Url) -> Result<(), ScanError> {
        #[cfg(test)]
        if self.loopback && url.scheme() == "http" && url.host_str() == Some("127.0.0.1") {
            return Ok(());
        }
        check_url(url)
    }

    /// The body of a 2xx answer, up to `max_bytes`. A 429 or 503 is tried
    /// once more.
    pub async fn get(&self, url: &str, max_bytes: usize) -> Result<Vec<u8>, ScanError> {
        let url = Url::parse(url).map_err(|_| ScanError::Refused("not a URL".into()))?;
        self.check(&url)?;
        match self.get_once(url.clone(), max_bytes).await {
            Err(ScanError::Status {
                status: 429 | 503,
                retry_after,
                ..
            }) => {
                tokio::time::sleep(retry_delay(retry_after.as_deref())).await;
                self.get_once(url, max_bytes).await
            }
            first => first,
        }
    }

    /// Opt-in: like `get`, but follows up to `MAX_REDIRECTS` redirects, and
    /// never retries. Every URL, the first included, must pass the address
    /// check and then `allow`, whose guard is held while that request runs.
    /// Returns the body and the URL it came from.
    pub async fn get_following<G, Fut>(
        &self,
        url: &str,
        max_bytes: usize,
        allow: impl Fn(Url) -> Fut,
    ) -> Result<(Url, Vec<u8>), ScanError>
    where
        Fut: Future<Output = Result<G, ScanError>>,
    {
        let mut url = Url::parse(url).map_err(|_| ScanError::Refused("not a URL".into()))?;
        for _ in 0..=MAX_REDIRECTS {
            self.check(&url)?;
            let _guard = allow(url.clone()).await?;
            match self.get_once(url.clone(), max_bytes).await {
                Ok(body) => return Ok((url, body)),
                Err(ScanError::Status {
                    status: 301 | 302 | 303 | 307 | 308,
                    location: Some(next),
                    ..
                }) => {
                    url = url
                        .join(&next)
                        .map_err(|_| ScanError::Refused("the redirect is not a URL".into()))?;
                }
                Err(err) => return Err(err),
            }
        }
        Err(ScanError::Refused("too many redirects".into()))
    }

    /// Posts `body` and returns the status, without following redirects. The
    /// answer body is read only to enforce `max_bytes`; a push service's
    /// reply text is never kept. A non-2xx status is an answer, not an error.
    pub async fn post(
        &self,
        url: &str,
        headers: &[(String, Vec<u8>)],
        body: Vec<u8>,
        max_bytes: usize,
    ) -> Result<PostAnswer, ScanError> {
        let url = Url::parse(url).map_err(|_| ScanError::Refused("not a URL".into()))?;
        self.check(&url)?;
        let mut request = self.client.post(url).body(body);
        for (name, value) in headers {
            let value = header::HeaderValue::from_bytes(value)
                .map_err(|_| ScanError::Refused("invalid header value".into()))?;
            request = request.header(name.as_str(), value);
        }
        let mut resp = request.send().await.map_err(request_error)?;
        let status = resp.status().as_u16();
        let retry_after = resp
            .headers()
            .get(header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        if resp.content_length().is_some_and(|n| n > max_bytes as u64) {
            return Err(ScanError::TooLarge(max_bytes));
        }
        let mut read = 0usize;
        while let Some(chunk) = resp.chunk().await.map_err(request_error)? {
            read += chunk.len();
            if read > max_bytes {
                return Err(ScanError::TooLarge(max_bytes));
            }
        }
        Ok(PostAnswer {
            status,
            retry_after,
        })
    }

    async fn get_once(&self, url: Url, max_bytes: usize) -> Result<Vec<u8>, ScanError> {
        let mut resp = self.client.get(url).send().await.map_err(request_error)?;
        if !resp.status().is_success() {
            let text = |name| Some(resp.headers().get(name)?.to_str().ok()?.to_string());
            return Err(ScanError::Status {
                status: resp.status().as_u16(),
                location: text(header::LOCATION),
                retry_after: text(header::RETRY_AFTER),
            });
        }
        if resp.content_length().is_some_and(|n| n > max_bytes as u64) {
            return Err(ScanError::TooLarge(max_bytes));
        }
        // The length header is optional and untrusted, so count while reading.
        let mut body = Vec::new();
        while let Some(chunk) = resp.chunk().await.map_err(request_error)? {
            if body.len() + chunk.len() > max_bytes {
                return Err(ScanError::TooLarge(max_bytes));
            }
            body.extend_from_slice(&chunk);
        }
        Ok(body)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use axum::{http::StatusCode, routing::get, Router};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::*;
    use crate::scanner::tests::serve;

    #[test]
    fn only_public_addresses_pass() {
        for blocked in "0.1.2.3 10.0.0.1 100.64.0.1 100.127.255.254 127.0.0.1 169.254.169.254 \
            172.16.0.1 192.0.0.8 192.0.2.1 192.168.1.1 198.18.0.1 198.19.0.1 198.51.100.1 \
            203.0.113.1 224.0.0.1 240.0.0.1 255.255.255.255 :: ::1 ::127.0.0.1 ::ffff:127.0.0.1 \
            ::ffff:10.0.0.1 ::ffff:169.254.169.254 ::ffff:100.64.0.1 64:ff9b::a00:1 fc00::1 \
            fd7a:115c:a1e0::1 fe80::1 ff02::1 2001::1 2001:db8::1 2002:a00:1::1"
            .split_whitespace()
        {
            assert!(!is_public(blocked.parse().unwrap()), "{blocked}");
        }
        for open in "1.1.1.1 8.8.8.8 100.63.0.1 100.128.0.1 172.32.0.1 192.0.1.1 198.20.0.1 \
            ::ffff:8.8.8.8 2606:4700::1111 2001:4860:4860::8888"
            .split_whitespace()
        {
            assert!(is_public(open.parse().unwrap()), "{open}");
        }
    }

    #[test]
    fn urls_and_resolved_names_are_refused() {
        for bad in [
            "http://example.com/",
            "ftp://example.com/",
            "https://user@example.com/",
            "https://example.com:8443/",
            "https://127.0.0.1/",
            "https://2130706433/",
            "https://[::1]/",
            "https://[::ffff:10.0.0.1]/",
        ] {
            assert!(check_url(&Url::parse(bad).unwrap()).is_err(), "{bad}");
        }
        assert!(check_url(&Url::parse("https://example.com/jobs").unwrap()).is_ok());
        let addr = |ip: &str| SocketAddr::new(ip.parse().unwrap(), 0);
        assert!(only_public(vec![addr("1.1.1.1")]).is_ok());
        assert!(only_public(vec![addr("1.1.1.1"), addr("10.0.0.1")]).is_err());
        assert!(only_public(vec![]).is_err());
    }

    #[tokio::test]
    async fn the_real_client_refuses_loopback() {
        let http = Http::new().unwrap();
        let literal = http.get("https://127.0.0.1/", 10).await.unwrap_err();
        assert!(matches!(literal, ScanError::Refused(_)), "{literal}");
        let named = http.get("https://localhost/", 10).await.unwrap_err();
        assert!(named.to_string().contains("public addresses"), "{named}");
    }

    #[test]
    fn retry_after_is_clamped() {
        for (header, seconds) in [
            (Some("0"), 0),
            (Some(" 7 "), 7),
            (Some("86400"), 30),
            (Some("Wed, 21 Oct 2026 07:28:00 GMT"), 2),
            (None, 2),
        ] {
            assert_eq!(retry_delay(header).as_secs(), seconds, "{header:?}");
        }
    }

    #[tokio::test]
    async fn retries_once_and_follows_no_redirect() {
        let hits = Arc::new(AtomicUsize::new(0));
        let (flaky, busy) = (hits.clone(), Arc::new(AtomicUsize::new(0)));
        let busy_hits = busy.clone();
        let limited = |status| (status, [(header::RETRY_AFTER, "0")], "");
        let app = Router::new()
            .route(
                "/flaky",
                get(move || async move {
                    match flaky.fetch_add(1, Ordering::SeqCst) {
                        0 => Err(limited(StatusCode::TOO_MANY_REQUESTS)),
                        _ => Ok("ok"),
                    }
                }),
            )
            .route(
                "/busy",
                get(move || async move {
                    busy_hits.fetch_add(1, Ordering::SeqCst);
                    limited(StatusCode::SERVICE_UNAVAILABLE)
                }),
            )
            .route(
                "/moved",
                get(|| async { (StatusCode::FOUND, [(header::LOCATION, "/flaky")]) }),
            )
            .route("/big", get(|| async { "x".repeat(11) }));
        let base = serve(app).await;
        let http = Http::loopback();
        let get = |path: &str| {
            let (http, url) = (http.clone(), format!("{base}{path}"));
            async move { http.get(&url, 10).await }
        };

        assert_eq!(get("/flaky").await.unwrap(), b"ok");
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        assert!(get("/busy").await.is_err());
        assert_eq!(busy.load(Ordering::SeqCst), 2);
        match get("/moved").await.unwrap_err() {
            ScanError::Status {
                status: 302,
                location,
                ..
            } => assert_eq!(location.as_deref(), Some("/flaky")),
            other => panic!("{other}"),
        }
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        assert!(matches!(get("/big").await, Err(ScanError::TooLarge(10))));
    }

    #[tokio::test]
    async fn caps_a_body_that_declares_no_length() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let _ = socket.read(&mut [0; 1024]).await;
            let reply = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n\
                         6\r\nxxxxxx\r\n6\r\nxxxxxx\r\n0\r\n\r\n";
            socket.write_all(reply.as_bytes()).await.unwrap();
        });
        let result = Http::loopback().get(&url, 10).await;
        assert!(matches!(result, Err(ScanError::TooLarge(10))));
    }
}
