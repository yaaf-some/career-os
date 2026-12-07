//! The fit engine (EVO-11). `settings` reads the `role_families` and `fit`
//! blocks of the targets file. `config` builds the canonical engine config and
//! its hash, `gates` runs the seven hard gates, and `rubric` scores the four
//! parts. `assess` joins them into one result. `run` is the shadow run: it
//! writes results for unassessed jobs and changes no status. `schedule` runs it
//! hourly, rescores results made under another config or engine (no model
//! calls), and replays a sample nightly. No route calls them yet. Nothing here
//! reads a clock: the time is a parameter.

pub mod config;
pub mod gates;
pub mod rubric;
pub mod run;
pub mod schedule;
pub mod settings;
pub mod shortlist;
pub mod store;

#[cfg(test)]
mod determinism;
#[cfg(test)]
mod fixtures;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::{
    ai::ExtractedJobFacts,
    fit::{
        config::EngineConfig,
        gates::{GateHit, JobInputs, Verdict},
        rubric::Part,
    },
};

/// The version of the rules and formulas. A change that can move any result (a
/// gate, a rule id, a formula, a default, or what a reason says) bumps it. The
/// pinned snapshot in `fixtures/snapshot.json` refuses a result change without a bump.
pub const ENGINE_VERSION: u32 = 1;

/// Why a job that is not dropped has no score.
pub const NO_DESCRIPTION: &str = "no_description";

/// The verdict of one assessment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FitVerdict {
    Pass,
    Stretch,
    Drop,
    /// Not dropped, and no description to score. `reason` says so.
    Unscored,
}

/// One assessment. A drop and an unscored job have no parts and no score.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FitResult {
    pub engine_version: u32,
    /// The `now` the caller passed in.
    pub assessed_at: DateTime<Utc>,
    pub verdict: FitVerdict,
    /// Why the job is unscored. `None` otherwise.
    pub reason: Option<String>,
    /// The rule that decides a drop, or a stretch. `None` for a pass.
    pub primary_rule: Option<String>,
    /// Every rule that fired: drops and stretches in table order, then flags.
    pub matched_rules: Vec<GateHit>,
    /// Sorted, without repeats: the gate flags and the part flags.
    pub flags: Vec<String>,
    /// Stack, scope, growth, comp, in that order. Empty when no score is given.
    pub parts: Vec<Part>,
    /// The sum of the parts' points, before the cap.
    pub raw_score: Option<u32>,
    /// The stretch cap. Set for a stretch only.
    pub cap: Option<u32>,
    /// `raw_score`, capped, and never above 100.
    pub score: Option<u32>,
}

/// Assesses one job. The gates run first. A drop stops there and gets no score.
/// A job with no description is unscored. Any other job gets the rubric, and a
/// stretch gets its cap. `facts` is `None` when the job has no verified facts.
pub fn assess(
    facts: Option<&ExtractedJobFacts>,
    config: &EngineConfig,
    candidate: &JobInputs<'_>,
    now: DateTime<Utc>,
) -> FitResult {
    let gate = gates::evaluate(config, candidate, facts);
    let described = candidate
        .description
        .is_some_and(|text| !text.trim().is_empty());
    let (verdict, reason, scored) = match gate.verdict {
        Verdict::Drop => (FitVerdict::Drop, None, None),
        _ if !described => (FitVerdict::Unscored, Some(NO_DESCRIPTION.to_string()), None),
        Verdict::Stretch => (
            FitVerdict::Stretch,
            None,
            Some(rubric::score(config, candidate, facts, gate.stretch_cap)),
        ),
        Verdict::Pass => (
            FitVerdict::Pass,
            None,
            Some(rubric::score(config, candidate, facts, None)),
        ),
    };
    let mut flags = gate.flags;
    let (parts, raw_score, cap, score) = match scored {
        Some(rubric) => {
            flags.extend(rubric.flags);
            (
                rubric.parts,
                Some(rubric.raw_score),
                rubric.cap,
                Some(rubric.score),
            )
        }
        None => (Vec::new(), None, None, None),
    };
    flags.sort();
    flags.dedup();
    FitResult {
        engine_version: ENGINE_VERSION,
        assessed_at: now,
        verdict,
        reason,
        primary_rule: gate.primary,
        matched_rules: gate.hits,
        flags,
        parts,
        raw_score,
        cap,
        score,
    }
}

/// The result as canonical JSON: keys sorted at every depth, no whitespace.
pub fn canonical_json(result: &FitResult) -> String {
    let value = serde_json::to_value(result).expect("a result is plain data");
    serde_json::to_string(&config::sorted(value)).expect("a JSON value always serializes")
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;
    use serde_json::{json, Value};

    use super::*;
    use crate::profile::TargetingConfig;

    fn now() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 5, 6, 0, 0)
            .single()
            .expect("a valid date")
    }

    fn config(value: Value) -> EngineConfig {
        let targeting: TargetingConfig = serde_json::from_value(value).expect("a targeting file");
        EngineConfig::build(&targeting, None)
    }

    fn facts(value: Value) -> ExtractedJobFacts {
        let mut template = json!({
            "role_title": null, "seniority": null, "min_years_exp": null, "locations": [],
            "work_mode": null, "authorization": [], "must_have_skills": [],
            "nice_to_have_skills": [], "signals": [], "pay": null, "red_flags": [],
            "summary_bullets": []
        });
        for (key, item) in value.as_object().expect("an object") {
            template[key] = item.clone();
        }
        serde_json::from_value(template).expect("facts")
    }

    fn job<'a>(title: &'a str, description: Option<&'a str>) -> JobInputs<'a> {
        JobInputs {
            title,
            location: None,
            workplace_type: Some("remote"),
            description,
        }
    }

    #[test]
    fn a_drop_outranks_a_stretch_and_gets_no_score() {
        let config = config(json!({
            "fit": { "dealbreakers": [{
                "id": "field", "label": "Field work", "title_any": ["field technician"],
                "signals": ["physical_work"], "signal_cues": ["lift"]
            }] }
        }));
        let facts = facts(json!({
            "signals": [{ "kind": "physical_work", "quote": "Lift racks" }]
        }));
        let candidate = JobInputs {
            workplace_type: None,
            ..job("Senior Field Technician", Some("Lift racks"))
        };
        let result = assess(Some(&facts), &config, &candidate, now());
        assert_eq!(result.verdict, FitVerdict::Drop);
        assert_eq!(result.primary_rule.as_deref(), Some("dealbreaker:field"));
        let rules: Vec<&str> = result
            .matched_rules
            .iter()
            .map(|h| h.rule.as_str())
            .collect();
        // No candidate years are set in this config, so the years rule only flags.
        assert_eq!(
            rules,
            ["dealbreaker:field", "level_title", "level_years_unchecked"]
        );
        assert!(result.parts.is_empty());
        assert_eq!(
            (result.raw_score, result.cap, result.score),
            (None, None, None)
        );
    }

    #[test]
    fn a_job_without_a_description_is_unscored_and_keeps_its_stretch_rule() {
        let config = config(json!({}));
        let result = assess(None, &config, &job("DevOps Engineer", None), now());
        assert_eq!(result.verdict, FitVerdict::Unscored);
        assert_eq!(result.reason.as_deref(), Some(NO_DESCRIPTION));
        assert_eq!((result.raw_score, result.score), (None, None));
        let stretch = assess(None, &config, &job("Senior DevOps Engineer", None), now());
        assert_eq!(stretch.verdict, FitVerdict::Unscored);
        assert_eq!(stretch.reason.as_deref(), Some(NO_DESCRIPTION));
        assert_eq!(stretch.primary_rule.as_deref(), Some("level_title"));
        assert!(stretch.parts.is_empty());
        assert_eq!(stretch.score, None);
        // Blank text counts as no description.
        let blank = assess(
            None,
            &config,
            &job("Senior DevOps Engineer", Some("  ")),
            now(),
        );
        assert_eq!(blank.verdict, FitVerdict::Unscored);
    }

    #[test]
    fn a_stretch_is_capped_and_its_score_is_the_sum_of_the_parts_under_the_cap() {
        let config = config(json!({ "fit": { "stretch_cap": 40 } }));
        let result = assess(
            None,
            &config,
            &job("Senior DevOps Engineer", Some("Run Kubernetes clusters.")),
            now(),
        );
        assert_eq!(result.verdict, FitVerdict::Stretch);
        assert_eq!(result.cap, Some(40));
        let raw = result.parts.iter().map(|part| part.points).sum::<u32>();
        assert_eq!(result.raw_score, Some(raw));
        assert_eq!(result.score, Some(raw.min(40)));
        assert!(result.score.is_some_and(|score| score <= 40));
    }

    #[test]
    fn the_time_is_the_parameter_and_the_version_is_stamped() {
        let config = config(json!({}));
        let result = assess(None, &config, &job("DevOps Engineer", Some("Text.")), now());
        assert_eq!(result.assessed_at, now());
        assert_eq!(result.engine_version, ENGINE_VERSION);
        assert_eq!(
            result.parts.iter().map(|part| part.id).collect::<Vec<_>>(),
            ["stack", "scope", "growth", "comp"]
        );
    }
}
