//! Blocks cross-site writes. `tailscale serve` adds the identity header to any
//! request from the owner's browser, so identity alone cannot tell the app's
//! own requests from ones another website triggered.
//!
//! Every write must also carry [`CLIENT_HEADER`] (EVO-2). A cross-site form
//! cannot send a custom header, and a cross-site `fetch` that sets one needs a
//! CORS preflight that only the configured origin passes. Non-browser clients
//! (`curl`, tests) must send it on purpose.

use axum::{
    extract::{Request, State},
    http::{header, HeaderMap, Method},
    middleware::Next,
    response::{IntoResponse, Response},
};

use crate::error::AppError;

/// Header every write must carry. The web client sends `web`; any non-empty
/// value is accepted.
pub const CLIENT_HEADER: &str = "X-CareerOS-Client";

/// True when a state-changing request carries [`CLIENT_HEADER`] and comes from
/// the app itself or from a non-browser client (which sends neither
/// `Sec-Fetch-Site` nor `Origin`).
pub fn is_allowed_write(method: &Method, headers: &HeaderMap, cors_origin: Option<&str>) -> bool {
    if matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) {
        return true;
    }
    let get = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    if get(CLIENT_HEADER).is_none_or(|v| v.trim().is_empty()) {
        return false;
    }
    let origin = get(header::ORIGIN.as_str());
    if origin.is_some() && origin == cors_origin {
        return true;
    }
    // Set by the browser and unaffected by proxies, so prefer it.
    if let Some(site) = get("sec-fetch-site") {
        return matches!(site, "same-origin" | "none");
    }
    let Some(origin) = origin else {
        return true;
    };
    let Some((_, authority)) = origin.split_once("://") else {
        return false;
    };
    [get(header::HOST.as_str()), get("x-forwarded-host")]
        .into_iter()
        .flatten()
        .any(|host| host.eq_ignore_ascii_case(authority))
}

pub async fn same_origin_writes(
    State(cors_origin): State<Option<String>>,
    req: Request,
    next: Next,
) -> Response {
    // EVO-16 report-only phase: browsers can't add the client header to a CSP
    // report. The route only logs; PR B (enforce) removes it and this line.
    let csp_report = req.method() == Method::POST
        && req.uri().path() == crate::routes::csp_report::CSP_REPORT_PATH;
    if csp_report || is_allowed_write(req.method(), req.headers(), cors_origin.as_deref()) {
        next.run(req).await
    } else {
        AppError::Forbidden("cross-site request blocked".into()).into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    /// Headers plus the client header, as the web app sends them.
    fn headers(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut map = bare(pairs);
        map.insert(CLIENT_HEADER, HeaderValue::from_static("web"));
        map
    }

    fn bare(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        pairs
            .iter()
            .map(|(k, v)| (k.parse().unwrap(), HeaderValue::from_static(v)))
            .collect()
    }

    #[test]
    fn writes_without_the_client_header_are_refused() {
        let post = Method::POST;
        assert!(!is_allowed_write(&post, &bare(&[]), None));
        assert!(!is_allowed_write(
            &post,
            &bare(&[("sec-fetch-site", "same-origin")]),
            None
        ));
        let mut empty = bare(&[]);
        empty.insert(CLIENT_HEADER, HeaderValue::from_static(" "));
        assert!(!is_allowed_write(&post, &empty, None));
        // Reads never need it.
        assert!(is_allowed_write(&Method::GET, &bare(&[]), None));
    }

    #[test]
    fn allows_own_and_non_browser_writes_only() {
        let post = Method::POST;
        let allowed =
            |h: &[(&'static str, &'static str)]| is_allowed_write(&post, &headers(h), None);

        assert!(allowed(&[]));
        assert!(allowed(&[("sec-fetch-site", "same-origin")]));
        assert!(allowed(&[
            ("origin", "https://host.example:8080"),
            ("host", "host.example:8080")
        ]));
        assert!(!allowed(&[("sec-fetch-site", "cross-site")]));
        // Another service on the same machine, different port.
        assert!(!allowed(&[("sec-fetch-site", "same-site")]));
        assert!(!allowed(&[
            ("origin", "https://evil.example"),
            ("host", "host.example:8080")
        ]));
        assert!(!allowed(&[("origin", "null"), ("host", "host.example")]));
    }

    #[test]
    fn reads_and_the_configured_dev_origin_pass() {
        let cross = headers(&[("sec-fetch-site", "cross-site")]);
        assert!(is_allowed_write(&Method::GET, &cross, None));
        let dev = headers(&[
            ("sec-fetch-site", "cross-site"),
            ("origin", "http://localhost:5173"),
        ]);
        assert!(is_allowed_write(
            &Method::POST,
            &dev,
            Some("http://localhost:5173")
        ));
    }
}
