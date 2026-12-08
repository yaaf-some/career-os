//! Security headers on every response (CSP / Trusted Types).
//!
//! The app is a static SPA with no third-party scripts, so the policy allows
//! only same-origin scripts and styles, no inline code, no `eval`, no plugins,
//! no framing, and no workers except the app's own push service worker
//! (`worker-src 'self'`, alerts). Trusted Types is required, and only the
//! `editor-paste` and `career-os-sw` (service worker URL) policies are
//! allowed, so any other string write to `innerHTML` and friends throws.
//! `nosniff` stops a JSON response from running as a script, which is what makes
//! `script-src 'self'` safe here without nonces.
//!
//! Rollout: PR A (this) sends the full policy as
//! `Content-Security-Policy-Report-Only` and enforces only the low-risk
//! directives. PR B moves the full policy to the enforced header and drops the
//! report endpoint.
//!
//! `/docs` (Swagger UI) gets its own looser policy: its stylesheet uses `data:`
//! images and inline styles, and its bundle creates a DOMPurify Trusted Types
//! policy. Scripts there still come only from `'self'`.

use axum::{
    extract::Request,
    http::{header, HeaderMap, HeaderName, HeaderValue},
    middleware::Next,
    response::Response,
};

use crate::routes::csp_report::CSP_REPORT_PATH;

/// The strict policy for the app, its assets and the API.
pub const APP_CSP: &str = concat!(
    "default-src 'self'; ",
    "script-src 'self' 'report-sample'; ",
    "style-src 'self' 'report-sample'; ",
    "img-src 'self'; ",
    "font-src 'self'; ",
    "connect-src 'self'; ",
    "manifest-src 'self'; ",
    "object-src 'none'; ",
    "base-uri 'none'; ",
    "frame-src 'none'; ",
    "frame-ancestors 'none'; ",
    "form-action 'self'; ",
    "worker-src 'self'; ",
    "require-trusted-types-for 'script'; ",
    "trusted-types editor-paste career-os-sw",
);

/// The policy for Swagger UI under `/docs`.
pub const DOCS_CSP: &str = "default-src 'self'; script-src 'self' 'report-sample'; \
style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; \
object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'none'; \
form-action 'self'; worker-src 'none'";

/// Enforced on every path while the full policy is report-only (PR A).
pub const MINIMAL_CSP: &str =
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

/// Appended to the report-only policy. `report-uri` for Safari, `report-to`
/// for Chromium (which then ignores `report-uri`).
pub const REPORT_DIRECTIVES: &str = "; report-uri /api/csp-report; report-to csp";

pub const PERMISSIONS_POLICY: &str = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";

/// True for `/docs` and anything under `/docs/`, not for `/docsx`.
pub fn is_docs_path(path: &str) -> bool {
    path == "/docs" || path.starts_with("/docs/")
}

/// The full policy for a path, without the reporting directives.
pub fn policy_for(path: &str) -> &'static str {
    if is_docs_path(path) {
        DOCS_CSP
    } else {
        APP_CSP
    }
}

const REPORT_ONLY: HeaderName = HeaderName::from_static("content-security-policy-report-only");
const REPORTING_ENDPOINTS: HeaderName = HeaderName::from_static("reporting-endpoints");
const PERMISSIONS: HeaderName = HeaderName::from_static("permissions-policy");
const COOP: HeaderName = HeaderName::from_static("cross-origin-opener-policy");
const CORP: HeaderName = HeaderName::from_static("cross-origin-resource-policy");

/// Sets the headers on `headers` for a response to `path`.
pub fn apply(path: &str, headers: &mut HeaderMap) {
    let report_only = format!("{}{REPORT_DIRECTIVES}", policy_for(path));
    let pairs: [(HeaderName, HeaderValue); 9] = [
        (
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(MINIMAL_CSP),
        ),
        (
            REPORT_ONLY,
            HeaderValue::from_str(&report_only).expect("policy is ASCII"),
        ),
        (
            REPORTING_ENDPOINTS,
            HeaderValue::from_str(&format!("csp=\"{CSP_REPORT_PATH}\"")).expect("path is ASCII"),
        ),
        (
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ),
        (header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY")),
        (
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        ),
        (COOP, HeaderValue::from_static("same-origin-allow-popups")),
        (CORP, HeaderValue::from_static("same-origin")),
        (PERMISSIONS, HeaderValue::from_static(PERMISSIONS_POLICY)),
    ];
    for (name, value) in pairs {
        headers.insert(name, value);
    }
}

/// Outermost layer, so refusals from auth/CSRF and the SPA fallback carry the
/// headers too.
pub async fn security_headers(req: Request, next: Next) -> Response {
    let path = req.uri().path().to_owned();
    let mut res = next.run(req).await;
    apply(&path, res.headers_mut());
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn docs_policy_only_for_docs_paths() {
        assert_eq!(policy_for("/docs"), DOCS_CSP);
        assert_eq!(policy_for("/docs/"), DOCS_CSP);
        assert_eq!(policy_for("/docs/swagger-ui.css"), DOCS_CSP);
        assert_eq!(policy_for("/docsx"), APP_CSP);
        assert_eq!(policy_for("/"), APP_CSP);
        assert_eq!(policy_for("/api/docs"), APP_CSP);
    }

    #[test]
    fn app_policy_is_strict() {
        for directive in [
            "script-src 'self' 'report-sample'",
            "object-src 'none'",
            "base-uri 'none'",
            "frame-ancestors 'none'",
            "worker-src 'self'",
            "require-trusted-types-for 'script'",
            "trusted-types editor-paste career-os-sw",
        ] {
            assert!(APP_CSP.contains(directive), "missing {directive}");
        }
        assert!(!APP_CSP.contains("unsafe-inline"));
        assert!(!APP_CSP.contains("unsafe-eval"));
        assert!(!APP_CSP.contains("data:"));
        // Swagger UI never needs a worker.
        assert!(DOCS_CSP.contains("worker-src 'none'"));
        assert!(!DOCS_CSP.contains("unsafe-eval"));
        assert!(!DOCS_CSP.contains("script-src 'self' 'unsafe-inline'"));
        assert_eq!(
            APP_CSP,
            "default-src 'self'; script-src 'self' 'report-sample'; style-src 'self' 'report-sample'; img-src 'self'; font-src 'self'; connect-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'self'; worker-src 'self'; require-trusted-types-for 'script'; trusted-types editor-paste career-os-sw"
        );
    }
}
