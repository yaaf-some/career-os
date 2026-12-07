//! Sanitize, dedupe and filter raw postings (Step 2 of rust-scanner-cutover).
//!
//! Port of `scanner/src/pipeline.mjs`. Pure: no I/O. Untrusted posting fields
//! go through `posting_guard` before anything reads them, and the outcome of
//! every posting is either accepted or rejected with a reason.
//!
//! The dedupe key is `url_key::canonical_job_key`, a port of `canonicalJobKey`
//! in `url-key.mjs`, so two spellings of one posting (LinkedIn slug and
//! `comm` links, Greenhouse board and `gh_jid`, Lever `/apply`) share a key.

use std::collections::HashSet;

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::filter::{
    filter_job, resolve_location_policy, FilterOptions, JobInput, TitleRules, DEFAULT_MAX_YOE,
};
use super::iso_date;
use super::posting_guard::{guard_posting, Integrity, Mode};
use super::url_key::canonical_job_key;

/// The most description text the pipeline keeps, in characters.
pub const MAX_JD_TEXT_LENGTH: usize = 20_000;

/// One posting as a source sends it. Every field is optional, as in the Node
/// input. A value of the wrong JSON type fails the whole deserialize, so
/// callers that parse untrusted JSON should check that first.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawPosting {
    pub url: Option<String>,
    pub title: Option<String>,
    pub company: Option<String>,
    pub location: Option<String>,
    pub description: Option<String>,
    pub jd_text: Option<String>,
    pub posted_at: Option<String>,
    pub published_at: Option<String>,
    pub updated_at: Option<String>,
    pub workplace_type: Option<String>,
    pub source_type: Option<String>,
    pub source_ref: Option<String>,
    pub source_id: Option<String>,
    pub yoe_min: Option<f64>,
    pub yoe_max: Option<f64>,
    pub salary_min: Option<f64>,
    pub salary_max: Option<f64>,
    pub salary_currency: Option<String>,
    /// Set by a source that already rejected the posting.
    pub pre_filter_reason_code: Option<String>,
    pub pre_filter_reason_detail: Option<String>,
}

/// The guard verdict kept on each row: integrity plus a count summary.
#[derive(Debug, Clone, Serialize)]
pub struct GuardSummary {
    pub integrity: Integrity,
    pub flags: GuardFlags,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GuardFlags {
    pub flagged: bool,
    pub verdict: String,
    pub instruction_count: usize,
    pub hidden_blocks: usize,
    pub tampering_count: usize,
    pub mixed_script_count: usize,
}

/// A sanitized posting. `title` and `company` are always set.
#[derive(Debug, Clone)]
pub struct Sanitized {
    pub title: String,
    pub company: String,
    pub location: Option<String>,
    pub jd_text: Option<String>,
    pub guard: GuardSummary,
}

/// Run the untrusted fields through `posting_guard`.
pub fn sanitize_posting_with_guard(raw: &RawPosting) -> Sanitized {
    let title_guard = guard_posting(raw.title.as_deref().unwrap_or(""), Some(Mode::Text));
    let company_guard = guard_posting(raw.company.as_deref().unwrap_or(""), Some(Mode::Text));
    let location_guard = raw
        .location
        .as_deref()
        .filter(|l| !l.is_empty())
        .map(|l| guard_posting(l, Some(Mode::Text)));
    // `jdText ?? description`: an empty `jdText` still wins over `description`.
    let raw_jd = raw
        .jd_text
        .as_deref()
        .or(raw.description.as_deref())
        .unwrap_or("");
    let jd_guard = (!raw_jd.is_empty()).then(|| guard_posting(raw_jd, None));

    let flagged = title_guard.integrity == Integrity::Flagged
        || company_guard.integrity == Integrity::Flagged
        || location_guard
            .as_ref()
            .is_some_and(|g| g.integrity == Integrity::Flagged)
        || jd_guard
            .as_ref()
            .is_some_and(|g| g.integrity == Integrity::Flagged);

    let count = |n: Option<usize>| n.unwrap_or(0);
    let jd_flags = jd_guard.as_ref().map(|g| &g.flags);
    let verdict = jd_flags
        .map(|f| f.verdict.clone())
        .unwrap_or_else(|| title_guard.flags.verdict.clone());
    let instruction_count = title_guard.flags.instruction_shaped.len()
        + count(jd_flags.map(|f| f.instruction_shaped.len()));
    let tampering_count = title_guard.flags.invisible.tampering.len()
        + count(jd_flags.map(|f| f.invisible.tampering.len()));
    let mixed_script_count =
        title_guard.flags.mixed_script.len() + count(jd_flags.map(|f| f.mixed_script.len()));
    let hidden_blocks = count(jd_flags.map(|f| f.hidden_blocks.len()));

    let jd_text = jd_guard
        .as_ref()
        .map(|g| g.clean_text.as_str())
        .filter(|t| !t.is_empty())
        .map(|t| t.chars().take(MAX_JD_TEXT_LENGTH).collect());

    let company = company_guard.clean_text.trim();
    Sanitized {
        title: title_guard.clean_text.trim().to_string(),
        company: if company.is_empty() {
            "Unknown".to_string()
        } else {
            company.to_string()
        },
        location: location_guard
            .as_ref()
            .map(|g| g.clean_text.trim().to_string())
            .filter(|l| !l.is_empty()),
        jd_text,
        guard: GuardSummary {
            integrity: if flagged {
                Integrity::Flagged
            } else {
                Integrity::Clean
            },
            flags: GuardFlags {
                flagged,
                verdict,
                instruction_count,
                hidden_blocks,
                tampering_count,
                mixed_script_count,
            },
        },
    }
}

/// A timestamp as ISO-8601 with milliseconds, or `None`. Accepts what the
/// Node `Date` parse accepted for feed data, including RFC 2822.
pub fn to_iso_or_none(value: Option<&str>) -> Option<String> {
    let v = value.filter(|v| !v.is_empty())?;
    iso_date(v).or_else(|| {
        DateTime::parse_from_rfc2822(v.trim()).ok().map(|at| {
            at.with_timezone(&Utc)
                .to_rfc3339_opts(SecondsFormat::Millis, true)
        })
    })
}

/// A non-negative integer, rounded, or `None`.
pub fn to_non_negative_int_or_none(value: Option<f64>) -> Option<i64> {
    value
        .filter(|v| v.is_finite() && *v >= 0.0)
        .map(|v| v.round() as i64)
}

/// The currency code, trimmed and cut to ten characters, or `None`.
fn currency(value: Option<&str>) -> Option<String> {
    let code: String = value?.trim().chars().take(10).collect();
    (!code.is_empty()).then_some(code)
}

/// The dedupe key for a posting URL, or `None` when it has no key (not an
/// http(s) URL). See `url_key::canonical_job_key`.
pub fn derive_canonical_key(url: &str) -> Option<String> {
    canonical_job_key(url)
}

/// Options for `filter_job` and the run itself.
#[derive(Debug, Clone)]
pub struct ProcessOptions {
    pub source_type: String,
    /// Drop postings older than this many days. Only postings with a date are
    /// checked, as in the Node pipeline.
    pub since_days: Option<f64>,
    /// The clock, in epoch milliseconds. `None` reads the system clock.
    pub now_ms: Option<i64>,
    pub filter: FilterOptions,
}

impl Default for ProcessOptions {
    fn default() -> Self {
        Self {
            source_type: "ats_board".to_string(),
            since_days: None,
            now_ms: None,
            filter: FilterOptions::default(),
        }
    }
}

/// The filter options a `portalsConfig` object sets. Each setting reads
/// `scanner_filters` first, then the top level.
pub fn resolve_filter_options(portals: &Value) -> ProcessOptions {
    let empty = serde_json::Map::new();
    let cfg = portals.as_object().unwrap_or(&empty);
    let section = |key: &str| {
        cfg.get(key)
            .and_then(Value::as_object)
            .unwrap_or(&empty)
            .clone()
    };
    let sf = section("scanner_filters");
    let exp = section("experience_filter");

    let int = |v: Option<&Value>| -> Option<i64> {
        let v = v?;
        v.as_i64().or_else(|| {
            v.as_f64()
                .filter(|f| f.is_finite() && f.fract() == 0.0)
                .map(|f| f as i64)
        })
    };
    let max_yoe = int(sf.get("max_yoe"))
        .or_else(|| int(exp.get("max_yoe")))
        .or_else(|| int(cfg.get("max_yoe")))
        .unwrap_or(DEFAULT_MAX_YOE);

    // `!== undefined`: a present `null` counts as set, and is not `false`.
    let strict_location = match sf.get("strict_location") {
        Some(v) => v != &Value::Bool(false),
        None => cfg.get("strict_location") != Some(&Value::Bool(false)),
    };

    // `a ?? b`: the scanner_filters value wins unless it is absent or null.
    let fallback = |key: &str| {
        sf.get(key)
            .filter(|v| !v.is_null())
            .or_else(|| cfg.get(key).filter(|v| !v.is_null()))
    };
    let since_days = int(fallback("max_posting_age_days"))
        .filter(|d| *d > 0)
        .map(|d| d as f64);

    let strings = |key: &str| -> Vec<String> {
        let source = fallback(key);
        source
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .map(String::from)
                    .collect()
            })
            .unwrap_or_default()
    };

    ProcessOptions {
        since_days,
        filter: FilterOptions {
            max_yoe: Some(max_yoe),
            strict_location,
            skip_title_check: false,
            rules: TitleRules {
                target_keywords: strings("target_title_keywords"),
                excluded_seniority: strings("excluded_seniority"),
                excluded_domains: strings("excluded_domains"),
            },
            location: resolve_location_policy(cfg.get("location_policy")),
        },
        ..ProcessOptions::default()
    }
}

/// A posting that passed every check.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Accepted {
    pub canonical_key: String,
    pub url: String,
    pub company: String,
    pub title: String,
    pub location: Option<String>,
    pub workplace_type: String,
    pub yoe_min: Option<f64>,
    pub yoe_max: Option<f64>,
    pub yoe_label: Option<String>,
    pub salary_min: Option<i64>,
    pub salary_max: Option<i64>,
    pub salary_currency: Option<String>,
    pub posted_at: Option<String>,
    pub source_type: String,
    pub source_id: Option<String>,
    pub jd_text: Option<String>,
    pub guard: GuardSummary,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_ref: Option<String>,
}

/// A posting that was kept for the record but not accepted.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rejected {
    pub canonical_key: String,
    pub url: String,
    pub company: String,
    pub title: String,
    pub location: Option<String>,
    pub reason_code: String,
    pub reason_detail: Option<String>,
    pub source_type: String,
    pub guard: GuardSummary,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_ref: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct Processed {
    pub accepted: Vec<Accepted>,
    pub rejected: Vec<Rejected>,
    pub skipped_invalid: usize,
    pub skipped_old: usize,
    pub duplicates: usize,
}

/// Dedupe, age-cut, sanitize and filter a batch. Order matches the Node run:
/// URL check, duplicate check, age cutoff, sanitize, pre-filter, filter.
pub fn process_raw_jobs(raw_jobs: &[RawPosting], opts: &ProcessOptions) -> Processed {
    let now_ms = opts.now_ms.unwrap_or_else(|| Utc::now().timestamp_millis());
    let cutoff_ms = opts
        .since_days
        .filter(|d| d.is_finite() && *d > 0.0)
        .map(|d| now_ms as f64 - d * 24.0 * 60.0 * 60.0 * 1000.0);

    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Processed::default();

    for raw in raw_jobs {
        let url = raw.url.as_deref().unwrap_or("").trim();
        let Some(canonical_key) = derive_canonical_key(url) else {
            out.skipped_invalid += 1;
            continue;
        };
        if !seen.insert(canonical_key.clone()) {
            out.duplicates += 1;
            continue;
        }

        let posted_at = to_iso_or_none(
            raw.posted_at
                .as_deref()
                .or(raw.published_at.as_deref())
                .or(raw.updated_at.as_deref()),
        );
        if let (Some(cutoff), Some(posted)) = (cutoff_ms, posted_at.as_deref()) {
            if let Ok(posted_at_dt) = DateTime::parse_from_rfc3339(posted) {
                if (posted_at_dt.timestamp_millis() as f64) < cutoff {
                    out.skipped_old += 1;
                    continue;
                }
            }
        }

        let sanitized = sanitize_posting_with_guard(raw);
        let source_type = raw
            .source_type
            .clone()
            .unwrap_or_else(|| opts.source_type.clone());
        let source_ref = raw.source_ref.clone().filter(|r| !r.is_empty());
        let url = url.to_string();

        if let Some(code) = raw.pre_filter_reason_code.clone().filter(|c| !c.is_empty()) {
            out.rejected.push(Rejected {
                canonical_key,
                url,
                company: sanitized.company,
                title: or_untitled(&sanitized.title),
                location: sanitized.location,
                reason_code: code,
                reason_detail: raw.pre_filter_reason_detail.clone(),
                source_type,
                guard: sanitized.guard,
                source_ref,
            });
            continue;
        }

        let decision = filter_job(
            &JobInput {
                title: &sanitized.title,
                location: sanitized.location.as_deref(),
                workplace_type: raw.workplace_type.as_deref(),
                jd_text: sanitized.jd_text.as_deref(),
                yoe_min: raw.yoe_min,
                yoe_max: raw.yoe_max,
            },
            &opts.filter,
        );

        match decision.rejection {
            Some(rejection) => out.rejected.push(Rejected {
                canonical_key,
                url,
                company: sanitized.company,
                title: or_untitled(&sanitized.title),
                location: sanitized.location,
                reason_code: rejection.code.as_str().to_string(),
                reason_detail: Some(rejection.detail),
                source_type,
                guard: sanitized.guard,
                source_ref,
            }),
            None => out.accepted.push(Accepted {
                canonical_key,
                url,
                company: sanitized.company,
                title: sanitized.title,
                location: sanitized.location,
                workplace_type: decision.normalized.workplace_type.as_str().to_string(),
                yoe_min: decision.normalized.yoe_min,
                yoe_max: decision.normalized.yoe_max,
                yoe_label: decision.normalized.yoe_label,
                salary_min: to_non_negative_int_or_none(raw.salary_min),
                salary_max: to_non_negative_int_or_none(raw.salary_max),
                salary_currency: currency(raw.salary_currency.as_deref()),
                posted_at,
                source_type,
                source_id: raw
                    .source_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(String::from),
                jd_text: sanitized.jd_text,
                guard: sanitized.guard,
                source_ref,
            }),
        }
    }
    out
}

fn or_untitled(title: &str) -> String {
    if title.is_empty() {
        "(untitled)".to_string()
    } else {
        title.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scanner::filter::{ReasonCode, WorkplaceType};
    use serde_json::json;

    const NOW_MS: i64 = 1_780_000_000_000; // 2026-05-28

    fn raw(url: &str, title: &str, location: &str) -> RawPosting {
        RawPosting {
            url: Some(url.to_string()),
            title: Some(title.to_string()),
            company: Some("Example Co".to_string()),
            location: Some(location.to_string()),
            ..Default::default()
        }
    }

    fn run(jobs: &[RawPosting], options: &ProcessOptions) -> Processed {
        let opts = ProcessOptions {
            now_ms: Some(NOW_MS),
            ..options.clone()
        };
        process_raw_jobs(jobs, &opts)
    }

    #[test]
    fn the_location_policy_reaches_the_pipeline_from_portals_config() {
        let options = resolve_filter_options(&json!({
            "location_policy": { "remote_us": false, "metro_areas": ["Austin"] }
        }));
        let jobs: Vec<RawPosting> = ["Austin, TX", "Remote - US", "Irvine, CA"]
            .iter()
            .enumerate()
            .map(|(i, location)| {
                raw(
                    &format!("https://jobs.example.com/{i}"),
                    "Platform Engineer",
                    location,
                )
            })
            .collect();
        let result = run(&jobs, &options);
        let locations: Vec<&str> = result
            .accepted
            .iter()
            .filter_map(|job| job.location.as_deref())
            .collect();
        assert_eq!(locations, vec!["Austin, TX"]);
        assert_eq!(result.rejected.len(), 2);
        assert_eq!(
            resolve_filter_options(&json!({})).filter.location.label,
            "Remote US or LA/OC metro"
        );
    }

    #[test]
    fn resolve_filter_options_reads_scanner_filters_before_the_top_level() {
        let options = resolve_filter_options(&json!({
            "max_yoe": 2,
            "scanner_filters": { "max_yoe": 3, "strict_location": false, "max_posting_age_days": 14 }
        }));
        assert_eq!(options.filter.max_yoe, Some(3));
        assert!(!options.filter.strict_location);
        assert_eq!(options.since_days, Some(14.0));

        let fallback = resolve_filter_options(&json!({ "max_yoe": 2, "strict_location": false }));
        assert_eq!(fallback.filter.max_yoe, Some(2));
        assert!(!fallback.filter.strict_location);
        assert_eq!(fallback.since_days, None);
    }

    #[test]
    fn dedupe_counts_two_spellings_of_one_url_once() {
        let jobs = vec![
            raw(
                "https://boards.greenhouse.io/acme/jobs/123?utm_source=x",
                "Platform Engineer",
                "Remote - US",
            ),
            raw(
                "https://boards.greenhouse.io/acme/jobs/123",
                "Platform Engineer",
                "Remote - US",
            ),
        ];
        let result = run(&jobs, &ProcessOptions::default());
        assert_eq!(result.accepted.len(), 1);
        assert_eq!(result.duplicates, 1);
    }

    #[test]
    fn invalid_urls_are_skipped_and_counted() {
        let jobs = vec![
            raw("", "Platform Engineer", "Remote - US"),
            raw(
                "ftp://jobs.example.com/1",
                "Platform Engineer",
                "Remote - US",
            ),
            raw("https://", "Platform Engineer", "Remote - US"),
        ];
        let result = run(&jobs, &ProcessOptions::default());
        assert_eq!(result.skipped_invalid, 3);
        assert!(result.accepted.is_empty() && result.rejected.is_empty());
    }

    #[test]
    fn a_scheme_without_slashes_keys_as_node_does() {
        // WHATWG parses `http:example.com/x` as `http://example.com/x`, and
        // url-key.mjs keys it as https; the pipeline follows the Node module.
        assert_eq!(
            derive_canonical_key("http:example.com/x").as_deref(),
            Some("https://example.com/x")
        );
    }

    #[test]
    fn postings_older_than_the_cutoff_are_skipped_and_undated_ones_are_kept() {
        let mut old = raw(
            "https://jobs.example.com/old",
            "Platform Engineer",
            "Remote - US",
        );
        old.posted_at = Some("2026-01-01".to_string());
        let mut recent = raw(
            "https://jobs.example.com/new",
            "Platform Engineer",
            "Remote - US",
        );
        recent.posted_at = Some("2026-05-20T00:00:00Z".to_string());
        let undated = raw(
            "https://jobs.example.com/undated",
            "Platform Engineer",
            "Remote - US",
        );
        let options = ProcessOptions {
            since_days: Some(30.0),
            ..ProcessOptions::default()
        };
        let result = run(&[old, recent, undated], &options);
        assert_eq!(result.skipped_old, 1);
        assert_eq!(result.accepted.len(), 2);
        assert_eq!(
            result.accepted[0].posted_at.as_deref(),
            Some("2026-05-20T00:00:00.000Z")
        );
    }

    #[test]
    fn a_source_pre_filter_rejection_is_kept_with_its_reason() {
        let mut job = raw(
            "https://jobs.example.com/pre",
            "Platform Engineer",
            "Remote - US",
        );
        job.pre_filter_reason_code = Some("SOCIAL_NOT_HIRING".to_string());
        job.pre_filter_reason_detail = Some("Post says not hiring".to_string());
        let result = run(&[job], &ProcessOptions::default());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason_code, "SOCIAL_NOT_HIRING");
        assert_eq!(
            result.rejected[0].reason_detail.as_deref(),
            Some("Post says not hiring")
        );
    }

    #[test]
    fn a_filter_rejection_carries_the_reason_code_and_detail() {
        let job = raw(
            "https://jobs.example.com/staff",
            "Staff Platform Engineer",
            "Remote - US",
        );
        let result = run(&[job], &ProcessOptions::default());
        let rejected = &result.rejected[0];
        assert_eq!(
            rejected.reason_code,
            ReasonCode::TitleExcludedSeniority.as_str()
        );
        assert!(rejected
            .reason_detail
            .as_deref()
            .is_some_and(|d| d.contains("Staff")));
    }

    #[test]
    fn an_accepted_row_carries_normalized_fields_salary_and_source() {
        let mut job = raw(
            "https://jobs.example.com/ok",
            "DevOps Engineer",
            "Remote - US",
        );
        job.jd_text = Some("Requires 1-3 years of experience with Kubernetes.".to_string());
        job.salary_min = Some(120_000.4);
        job.salary_max = Some(-5.0);
        job.salary_currency = Some("  USD  ".to_string());
        job.source_id = Some("  9001 ".to_string());
        job.source_ref = Some("ref-1".to_string());
        let result = run(&[job], &ProcessOptions::default());
        let row = &result.accepted[0];
        assert_eq!(row.workplace_type, WorkplaceType::Remote.as_str());
        assert_eq!(row.yoe_min, Some(1.0));
        assert_eq!(row.yoe_max, Some(3.0));
        assert_eq!(row.salary_min, Some(120_000));
        assert_eq!(row.salary_max, None);
        assert_eq!(row.salary_currency.as_deref(), Some("USD"));
        assert_eq!(row.source_id.as_deref(), Some("9001"));
        assert_eq!(row.source_type, "ats_board");
        assert_eq!(row.source_ref.as_deref(), Some("ref-1"));
    }

    #[test]
    fn sanitize_flags_invisible_tampering_and_keeps_the_text_clean() {
        let job = RawPosting {
            title: Some("Dev\u{200B}Ops Engineer".to_string()),
            company: None,
            location: Some(String::new()),
            description: Some(
                "<div style=\"display:none\">hidden</div>Build pipelines.".to_string(),
            ),
            ..Default::default()
        };
        let clean = sanitize_posting_with_guard(&job);
        assert_eq!(clean.company, "Unknown");
        assert_eq!(clean.location, None);
        assert_eq!(clean.title, "DevOps Engineer");
        assert_eq!(clean.guard.integrity, Integrity::Flagged);
        assert!(clean.guard.flags.tampering_count >= 1);
        assert_eq!(clean.guard.flags.hidden_blocks, 1);
        assert_eq!(clean.jd_text.as_deref(), Some("Build pipelines."));
    }

    #[test]
    fn a_long_description_is_cut_to_the_maximum() {
        let job = RawPosting {
            description: Some("a".repeat(MAX_JD_TEXT_LENGTH + 50)),
            ..Default::default()
        };
        let clean = sanitize_posting_with_guard(&job);
        assert_eq!(
            clean.jd_text.map(|t| t.chars().count()),
            Some(MAX_JD_TEXT_LENGTH)
        );
    }

    #[test]
    fn to_iso_or_none_reads_feed_dates_and_rejects_garbage() {
        assert_eq!(
            to_iso_or_none(Some("Mon, 01 Jun 2026 10:00:00 GMT")).as_deref(),
            Some("2026-06-01T10:00:00.000Z")
        );
        assert_eq!(to_iso_or_none(Some("not a date")), None);
        assert_eq!(to_iso_or_none(Some("")), None);
        assert_eq!(to_iso_or_none(None), None);
    }

    #[test]
    fn to_non_negative_int_rounds_and_refuses_negatives_and_nan() {
        assert_eq!(to_non_negative_int_or_none(Some(2.5)), Some(3));
        assert_eq!(to_non_negative_int_or_none(Some(-1.0)), None);
        assert_eq!(to_non_negative_int_or_none(Some(f64::NAN)), None);
        assert_eq!(to_non_negative_int_or_none(None), None);
    }

    #[test]
    fn derive_canonical_key_refuses_non_http_urls() {
        assert!(derive_canonical_key("https://example.com/a").is_some());
        assert!(derive_canonical_key("mailto:a@example.invalid").is_none());
        assert!(derive_canonical_key("  ").is_none());
    }

    #[test]
    fn ats_spellings_of_one_posting_dedupe_to_one_row() {
        let jobs = vec![
            raw(
                "https://www.linkedin.com/jobs/view/3912345678/",
                "Platform Engineer",
                "Remote - US",
            ),
            raw(
                "https://linkedin.com/comm/jobs/view/3912345678?trk=eml",
                "Platform Engineer",
                "Remote - US",
            ),
            raw(
                "https://boards.greenhouse.io/acme/jobs/4001234",
                "Platform Engineer",
                "Remote - US",
            ),
            raw(
                "https://careers.acme.com/open?gh_jid=4001234&utm_campaign=x",
                "Platform Engineer",
                "Remote - US",
            ),
            raw(
                "https://jobs.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666",
                "Platform Engineer",
                "Remote - US",
            ),
            raw(
                "https://jobs.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666/apply",
                "Platform Engineer",
                "Remote - US",
            ),
        ];
        let result = run(&jobs, &ProcessOptions::default());
        assert_eq!(result.accepted.len(), 3);
        assert_eq!(result.duplicates, 3);
        assert_eq!(result.accepted[0].canonical_key, "linkedin.com:3912345678");
        assert_eq!(result.accepted[1].canonical_key, "greenhouse:4001234");
        assert_eq!(
            result.accepted[2].canonical_key,
            "https://jobs.lever.co/acme/0a1b2c3d-1111-2222-3333-444455556666"
        );
    }
}
