//! Temporary CSP violation reports (CSP / Trusted Types, report-only phase only).
//!
//! Browsers post here while the strict policy is report-only, so violations on
//! the iPhone are visible without a cable to Safari Web Inspector. It changes
//! nothing: one capped log line per report, no database row. Browsers can't add
//! `X-CareerOS-Client` to a report, so `middleware/csrf.rs` exempts this one
//! path. PR B (enforce) removes the route and the exemption.

use axum::{body::Bytes, extract::DefaultBodyLimit, http::StatusCode, routing::post};
use serde_json::Value;

use crate::state::AppState;

pub const CSP_REPORT_PATH: &str = "/api/csp-report";

/// Largest report body read; bigger ones get `413`.
const MAX_BODY: usize = 16 * 1024;
/// Reports logged from one request (the Reporting API batches them).
const MAX_REPORTS: usize = 10;
const MAX_SAMPLE: usize = 80;

/// One violation, reduced to what is safe and useful to log.
#[derive(Debug, PartialEq, Eq)]
pub struct Violation {
    pub directive: String,
    pub blocked: String,
    pub path: String,
    pub sample: String,
    pub disposition: String,
}

#[utoipa::path(
    post,
    path = "/api/csp-report",
    request_body(content = String, content_type = "application/csp-report", description = "A CSP violation report"),
    responses((status = 204, description = "Report logged")),
    tag = "health"
)]
pub async fn csp_report(body: Bytes) -> StatusCode {
    for v in parse(&body) {
        tracing::warn!(
            target: "csp_report",
            directive = %v.directive,
            blocked = %v.blocked,
            path = %v.path,
            sample = %v.sample,
            disposition = %v.disposition,
            "csp-report"
        );
    }
    StatusCode::NO_CONTENT
}

/// Reads both the legacy `application/csp-report` shape
/// (`{"csp-report": {...}}`) and the Reporting API shape
/// (`[{"type": "csp-violation", "body": {...}}]`).
pub fn parse(body: &[u8]) -> Vec<Violation> {
    let Ok(json) = serde_json::from_slice::<Value>(body) else {
        return Vec::new();
    };
    let items: Vec<&Value> = match &json {
        Value::Array(reports) => reports
            .iter()
            .filter(|r| r["type"] == "csp-violation")
            .map(|r| &r["body"])
            .collect(),
        Value::Object(_) => vec![&json["csp-report"]],
        _ => Vec::new(),
    };
    items
        .into_iter()
        .filter(|item| item.is_object())
        .take(MAX_REPORTS)
        .map(|item| {
            let field = |names: &[&str]| {
                names
                    .iter()
                    .find_map(|name| item[*name].as_str())
                    .unwrap_or("")
                    .to_owned()
            };
            Violation {
                directive: clip(
                    &field(&[
                        "effectiveDirective",
                        "effective-directive",
                        "violated-directive",
                    ]),
                    64,
                ),
                blocked: blocked(&field(&["blockedURL", "blocked-uri"])),
                path: path_only(&field(&["documentURL", "document-uri"])),
                sample: clip(&field(&["sample", "script-sample"]), MAX_SAMPLE),
                disposition: clip(&field(&["disposition"]), 16),
            }
        })
        .collect()
}

/// The blocked URL's origin, or the keyword (`inline`, `eval`, ...). Never a
/// path or query, which could carry data.
fn blocked(raw: &str) -> String {
    match reqwest::Url::parse(raw) {
        Ok(url) if url.has_host() => url.origin().ascii_serialization(),
        Ok(url) => format!("{}:", url.scheme()),
        Err(_) => clip(raw, 32),
    }
}

/// The document's path without query or fragment (`security` §2.3).
fn path_only(raw: &str) -> String {
    match reqwest::Url::parse(raw) {
        Ok(url) => clip(url.path(), 128),
        Err(_) => String::new(),
    }
}

fn clip(raw: &str, max: usize) -> String {
    raw.chars().filter(|c| !c.is_control()).take(max).collect()
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new().route(
        CSP_REPORT_PATH,
        post(csp_report).layer(DefaultBodyLimit::max(MAX_BODY)),
    )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(csp_report))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_legacy_shape() {
        let body =
            br#"{"csp-report":{"document-uri":"https://career.example.com/jobs/1?token=secret#x",
            "violated-directive":"script-src-elem","effective-directive":"script-src-elem",
            "blocked-uri":"inline","script-sample":"alert(1)","disposition":"report"}}"#;
        assert_eq!(
            parse(body),
            vec![Violation {
                directive: "script-src-elem".into(),
                blocked: "inline".into(),
                path: "/jobs/1".into(),
                sample: "alert(1)".into(),
                disposition: "report".into(),
            }]
        );
    }

    #[test]
    fn reads_the_reporting_api_shape() {
        let body = br#"[{"type":"csp-violation","url":"https://career.example.com/",
            "body":{"documentURL":"https://career.example.com/today?q=1",
            "effectiveDirective":"img-src","blockedURL":"https://tracker.example.net/p.png?id=42",
            "sample":"","disposition":"report"}},
            {"type":"deprecation","body":{"id":"x"}}]"#;
        let got = parse(body);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].directive, "img-src");
        assert_eq!(got[0].blocked, "https://tracker.example.net");
        assert_eq!(got[0].path, "/today");
    }

    #[test]
    fn ignores_junk_and_caps_fields() {
        assert!(parse(b"not json").is_empty());
        assert!(parse(b"42").is_empty());
        assert!(parse(br#"{"other":1}"#).is_empty());
        let long = "x".repeat(500);
        let body = format!(r#"{{"csp-report":{{"script-sample":"{long}\n"}}}}"#);
        assert_eq!(parse(body.as_bytes())[0].sample.len(), MAX_SAMPLE);
        let many = format!(
            "[{}]",
            vec![r#"{"type":"csp-violation","body":{}}"#; 50].join(",")
        );
        assert_eq!(parse(many.as_bytes()).len(), MAX_REPORTS);
    }
}
