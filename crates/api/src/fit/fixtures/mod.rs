//! Invented fixtures for the fit engine (fit engine, PR 3b). Every name, place,
//! pay figure and quote is made up. `cases.json` holds the cases. Each case is a
//! patch on one base targets file and one base skills file, so the case shows
//! only what it changes. The expected result of each case is written from the
//! spec by hand, and the test below checks the engine against it.
//!
//! Cases are assessed at `fixed_now()`, a parameter, not a clock.

use chrono::{DateTime, TimeZone, Utc};
use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::{
    ai::ExtractedJobFacts,
    fit::{assess, config::EngineConfig, gates::JobInputs, FitResult, FitVerdict},
    profile::{SkillsConfig, TargetingConfig},
};

const CASES: &str = include_str!("cases.json");

/// The `now` every fixture is assessed at.
pub fn fixed_now() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 12, 5, 6, 0, 0)
        .single()
        .expect("a valid date")
}

/// The job as the source gives it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Job {
    pub title: String,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub workplace_type: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
}

/// What the case must give. Each part is checked exactly.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Expect {
    pub verdict: FitVerdict,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub primary_rule: Option<String>,
    /// Rule ids in the order the engine reports them.
    #[serde(default)]
    pub matched_rules: Vec<String>,
    #[serde(default)]
    pub flags: Vec<String>,
    #[serde(default)]
    pub score: Option<u32>,
}

/// One case, as it is written in `cases.json`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Case {
    pub name: String,
    /// What the case shows: a signed-off row, a rule id, or an edge (see `REQUIRED`).
    pub covers: Vec<String>,
    /// Patches the base targets file. An array in the patch replaces the base array.
    #[serde(default = "no_patch")]
    pub targeting: Value,
    /// Patches the base skills file.
    #[serde(default = "no_patch")]
    pub skills: Value,
    /// Starts from an empty targets file, with no skills file.
    #[serde(default)]
    pub empty_config: bool,
    /// No skills file at all.
    #[serde(default)]
    pub no_skills: bool,
    /// The verified facts, patched onto an empty set. Absent or `null` means no facts.
    #[serde(default)]
    pub facts: Option<Value>,
    pub job: Job,
    pub expect: Expect,
}

fn no_patch() -> Value {
    Value::Object(Map::new())
}

/// Everything the engine reads for one case, as JSON where the settings are.
#[derive(Debug, Clone, PartialEq)]
pub struct Inputs {
    pub targeting: Value,
    pub skills: Option<Value>,
    pub facts: Option<Value>,
    pub job: Job,
}

/// Every case, in file order.
pub fn cases() -> Vec<Case> {
    serde_json::from_str(CASES).expect("cases.json reads as the case list")
}

impl Case {
    /// The case's inputs, with the base files patched.
    pub fn inputs(&self) -> Inputs {
        let base = if self.empty_config {
            json!({})
        } else {
            base_targeting()
        };
        let targeting = merge(&base, &self.targeting);
        let skills =
            (!self.no_skills && !self.empty_config).then(|| merge(&base_skills(), &self.skills));
        let facts = self
            .facts
            .as_ref()
            .filter(|value| !value.is_null())
            .map(|value| merge(&facts_template(), value));
        Inputs {
            targeting,
            skills,
            facts,
            job: self.job.clone(),
        }
    }
}

impl Inputs {
    /// The engine config these inputs build.
    pub fn config(&self) -> EngineConfig {
        let targeting: TargetingConfig =
            serde_json::from_value(self.targeting.clone()).expect("a fixture's targeting reads");
        let skills: Option<SkillsConfig> = self
            .skills
            .clone()
            .map(|value| serde_json::from_value(value).expect("a fixture's skills read"));
        EngineConfig::build(&targeting, skills.as_ref())
    }

    /// The verified facts, if any.
    pub fn facts(&self) -> Option<ExtractedJobFacts> {
        self.facts
            .clone()
            .map(|value| serde_json::from_value(value).expect("a fixture's facts read"))
    }

    /// Assesses these inputs at `fixed_now()`.
    pub fn run(&self) -> FitResult {
        let config = self.config();
        let facts = self.facts();
        let candidate = JobInputs {
            title: &self.job.title,
            location: self.job.location.as_deref(),
            workplace_type: self.job.workplace_type.as_deref(),
            description: self.job.description.as_deref(),
        };
        assess(facts.as_ref(), &config, &candidate, fixed_now())
    }
}

/// Deep merge: objects merge key by key, anything else in the patch replaces the base.
pub fn merge(base: &Value, patch: &Value) -> Value {
    match (base, patch) {
        (Value::Object(base), Value::Object(patch)) => {
            let mut merged = base.clone();
            for (key, item) in patch {
                let value = match merged.get(key) {
                    Some(old) => merge(old, item),
                    None => item.clone(),
                };
                merged.insert(key.clone(), value);
            }
            Value::Object(merged)
        }
        (_, other) => other.clone(),
    }
}

/// The base targets file: a candidate with 3 years, a set area of two invented
/// towns, a pay floor, a core and an adjacent family, and one dealbreaker.
fn base_targeting() -> Value {
    json!({
        "candidate": { "years_of_experience": 3.0, "needs_sponsorship": false },
        "compensation": { "currency": "USD", "minimum": 100000 },
        "location_policy": { "metro_hybrid_or_onsite": ["Springfield", "Shelbyville"] },
        "role_families": [
            { "id": "devops", "tier": "core", "titles": ["devops engineer", "devops"] },
            { "id": "it_ops", "tier": "adjacent", "titles": ["systems administrator"] },
            { "id": "delivery", "tier": "adjacent", "titles": ["release engineer"] }
        ],
        "fit": {
            "stretch_cap": 50,
            "weights": { "stack": 35, "scope": 25, "growth": 20, "comp": 20 },
            "location": { "remote_anywhere": true, "unknown_mode": "flag" },
            "authorization": { "drop_active_clearance": true },
            "dealbreakers": [{
                "id": "hardware_physical",
                "label": "Hardware or physical role",
                "title_any": ["hardware engineer", "field technician", "cable installer"],
                "title_unless": ["software"],
                "signals": ["hardware_design", "physical_work"],
                "signal_cues": ["pcb", "schematic", "solder", "cabling", "lift"],
                "core_titles": "flag"
            }],
            "skill_aliases": { "kubernetes": ["k8s"] },
            "growth_phrases": ["learn from", "pair programming"],
            "comp": { "unstated_credit": 0.6, "target": 150000 }
        }
    })
}

/// The base skills file: one strong, one hands-on, one learning and one not-my-lane skill.
fn base_skills() -> Value {
    json!({
        "strong_production": { "platform": ["Kubernetes", "Terraform"] },
        "working_hands_on": ["Go"],
        "active_learning_wip": ["Rust"],
        "not_my_lane": ["Mobile apps"]
    })
}

/// Every fact list empty, so a case states only what it means.
fn facts_template() -> Value {
    json!({
        "role_title": null,
        "seniority": null,
        "min_years_exp": null,
        "locations": [],
        "work_mode": null,
        "authorization": [],
        "must_have_skills": [],
        "nice_to_have_skills": [],
        "signals": [],
        "pay": null,
        "red_flags": [],
        "summary_bullets": []
    })
}

/// The coverage the case file must show: each row of the signed-off rules table
/// (spec section 4), each gate rule of the table, and each edge the brief names.
pub const REQUIRED: &[&str] = &[
    "signed_off:software_at_defense",
    "signed_off:hardware_physical",
    "signed_off:take_home",
    "signed_off:corporate_it",
    "signed_off:level_ii",
    "signed_off:senior_or_iii_or_years",
    "signed_off:remote_or_area",
    "rule:auth_no_sponsorship",
    "rule:auth_active_clearance",
    "rule:location_remote_off",
    "rule:location_outside_area",
    "rule:dealbreaker",
    "rule:level_title",
    "rule:level_years",
    "unknown_mode",
    "multi_location",
    "no_pay",
    "hourly_pay",
    "other_currency",
    "no_skills",
    "empty_config",
    "no_description",
];

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    /// The rule ids a result reports, in order.
    fn rule_ids(result: &FitResult) -> Vec<String> {
        result
            .matched_rules
            .iter()
            .map(|hit| hit.rule.clone())
            .collect()
    }

    #[test]
    fn every_case_gives_its_expected_result() {
        for case in cases() {
            let result = case.inputs().run();
            let expect = &case.expect;
            assert_eq!(result.verdict, expect.verdict, "verdict of {}", case.name);
            assert_eq!(result.reason, expect.reason, "reason of {}", case.name);
            assert_eq!(
                result.primary_rule, expect.primary_rule,
                "primary of {}",
                case.name
            );
            assert_eq!(
                rule_ids(&result),
                expect.matched_rules,
                "matched rules of {}",
                case.name
            );
            assert_eq!(result.flags, expect.flags, "flags of {}", case.name);
            assert_eq!(result.score, expect.score, "score of {}", case.name);
            // A drop and an unscored job carry no score and no parts.
            if matches!(result.verdict, FitVerdict::Drop | FitVerdict::Unscored) {
                assert!(result.parts.is_empty(), "{}", case.name);
                assert_eq!(result.score, None, "{}", case.name);
                assert_eq!(result.raw_score, None, "{}", case.name);
            }
        }
    }

    #[test]
    fn the_cases_cover_every_signed_off_row_and_each_edge() {
        let cases = cases();
        let names: BTreeSet<&str> = cases.iter().map(|case| case.name.as_str()).collect();
        assert_eq!(names.len(), cases.len(), "case names are unique");
        let covered: BTreeSet<&str> = cases
            .iter()
            .flat_map(|case| case.covers.iter().map(String::as_str))
            .collect();
        let missing: Vec<&str> = REQUIRED
            .iter()
            .copied()
            .filter(|tag| !covered.contains(tag))
            .collect();
        assert!(missing.is_empty(), "no case covers: {missing:?}");
    }

    #[test]
    fn the_base_files_read_and_the_empty_config_has_no_settings() {
        let base = cases()
            .into_iter()
            .find(|case| case.name == "pass_onsite_in_area")
            .expect("the base case");
        let inputs = base.inputs();
        assert!(inputs.config().area.len() == 2 && inputs.skills.is_some());
        let empty = Case {
            empty_config: true,
            ..base
        }
        .inputs();
        assert!(empty.skills.is_none());
        assert!(empty.config().dealbreakers.is_empty() && empty.config().area.is_empty());
    }
}
