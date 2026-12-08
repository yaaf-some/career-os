//! The fit config (fit engine, PR 3a). `EngineConfig` holds every setting the
//! engine reads, built from the targets file and the skills file. It has one
//! spelling per meaning, so the same settings always give the same canonical
//! JSON and the same `config_hash`, whatever the order in the file. A setting
//! the engine reads changes the hash. Shares written as decimals are stored as
//! integer hundredths, so the JSON holds no floats.
//!
//! Left out of the hash: the shortlist (picks read it, the engine doesn't), the
//! discovery sources and search places (discovery reads them), and the labels
//! of the skills file's categories.

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::{
    fit::settings::{Dealbreaker, FitAuthorization, FitLocation, FitWeights, RoleFamily, Tier},
    profile::{
        rules::{SkillGroup, SkillsRules},
        SkillsConfig, TargetingConfig,
    },
    targets::classify::Families,
};

/// The discovery level rules the engine reuses. They are read even when
/// discovery is off, so a fit setting never depends on the discovery switch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LevelRules {
    pub excluded_levels: Vec<String>,
    pub max_level: u32,
    pub years_tolerance: u32,
}

/// Pay. `unstated_credit` is in hundredths (60 means 0.6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PayRules {
    pub floor: Option<i64>,
    pub currency: Option<String>,
    pub target: Option<i64>,
    pub unstated_credit: u32,
}

/// The skill lists of the skills file, flattened to names. Categories are
/// left out: they only group names and never change a credit.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct SkillLists {
    pub strong_production: Vec<String>,
    pub working_hands_on: Vec<String>,
    pub active_learning_wip: Vec<String>,
    pub not_my_lane: Vec<String>,
}

/// Every setting the fit engine reads. Build it with [`EngineConfig::build`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EngineConfig {
    pub stretch_cap: u32,
    pub weights: FitWeights,
    pub location: FitLocation,
    pub authorization: FitAuthorization,
    /// `candidate.needs_sponsorship` is `true`. Unset and `false` are the same here.
    pub needs_sponsorship: bool,
    /// The candidate's years in hundredths (3.5 years is 350). `None` turns the
    /// years rule off.
    pub candidate_years: Option<i64>,
    pub level: LevelRules,
    /// `location_policy.metro_hybrid_or_onsite`: the places that count for
    /// onsite and hybrid work.
    pub area: Vec<String>,
    /// In file order: the primary rule is the first one that matches.
    pub dealbreakers: Vec<Dealbreaker>,
    pub skill_aliases: BTreeMap<String, Vec<String>>,
    pub skills: SkillLists,
    pub growth_phrases: Vec<String>,
    pub pay: PayRules,
    /// The taxonomy. With none, the target roles stand in: primary as core,
    /// secondary as adjacent. Sorted, because only the tier of a match matters.
    pub role_families: Vec<RoleFamily>,
}

impl EngineConfig {
    /// Builds the canonical config from the targets file and the skills file.
    /// A missing `fit` block means the defaults, and no skills file means no
    /// skill lists. Nothing here reads a clock, a database or a file.
    pub fn build(targeting: &TargetingConfig, skills: Option<&SkillsConfig>) -> Self {
        let fit = targeting.fit.clone().unwrap_or_default();
        let filter = targeting
            .discovery
            .as_ref()
            .map(|block| block.filter.clone())
            .unwrap_or_default();
        let rules = skills
            .map(|config| SkillsRules::from_config(config, &mut Vec::new()))
            .unwrap_or_default();
        let names = |groups: &[SkillGroup]| {
            tidy(
                groups
                    .iter()
                    .flat_map(|group| group.skills.iter().map(String::as_str)),
            )
        };
        let skills = SkillLists {
            strong_production: names(&rules.strong_production),
            working_hands_on: names(&rules.working_hands_on),
            active_learning_wip: tidy(rules.active_learning_wip.iter().map(String::as_str)),
            not_my_lane: tidy(rules.not_my_lane.iter().map(String::as_str)),
        };
        let skill_aliases = fit
            .skill_aliases
            .iter()
            .filter(|(skill, _)| !skill.trim().is_empty())
            .map(|(skill, aliases)| {
                (
                    skill.trim().to_string(),
                    tidy(aliases.iter().map(String::as_str)),
                )
            })
            .collect();

        let taxonomy = if targeting.role_families.is_empty() {
            [
                ("primary", Tier::Core, &targeting.roles.primary),
                ("secondary", Tier::Adjacent, &targeting.roles.secondary),
            ]
            .into_iter()
            .map(|(id, tier, titles)| RoleFamily {
                id: id.to_string(),
                tier,
                titles: titles.clone(),
            })
            .filter(|family| !family.titles.is_empty())
            .collect()
        } else {
            targeting.role_families.clone()
        };
        let mut role_families: Vec<RoleFamily> = taxonomy
            .into_iter()
            .map(|family| RoleFamily {
                id: family.id.trim().to_string(),
                tier: family.tier,
                titles: tidy(family.titles.iter().map(String::as_str)),
            })
            .collect();
        role_families.sort_by_key(|family| {
            (
                family.id.clone(),
                family.tier == Tier::Adjacent,
                family.titles.clone(),
            )
        });

        let compensation = &targeting.compensation;
        Self {
            stretch_cap: fit.stretch_cap,
            weights: fit.weights.clone(),
            location: fit.location.clone(),
            authorization: fit.authorization.clone(),
            needs_sponsorship: targeting.candidate.needs_sponsorship == Some(true),
            candidate_years: targeting
                .candidate
                .years_of_experience
                .map(|years| (years * 100.0).round() as i64),
            level: LevelRules {
                excluded_levels: tidy(filter.excluded_levels.iter().map(String::as_str)),
                max_level: filter.max_level,
                years_tolerance: filter.years_tolerance,
            },
            area: tidy(
                targeting
                    .location_policy
                    .metro_hybrid_or_onsite
                    .iter()
                    .map(String::as_str),
            ),
            dealbreakers: fit.dealbreakers.iter().map(canonical_rule).collect(),
            skill_aliases,
            skills,
            growth_phrases: tidy(fit.growth_phrases.iter().map(String::as_str)),
            pay: PayRules {
                floor: compensation.minimum,
                currency: compensation
                    .currency
                    .as_deref()
                    .map(|code| code.trim().to_ascii_uppercase())
                    .filter(|code| !code.is_empty()),
                target: fit.comp.target,
                unstated_credit: credit_hundredths(fit.comp.unstated_credit),
            },
            role_families,
        }
    }

    /// The role families as the classifier matches them.
    pub fn families(&self) -> Families {
        Families::from_taxonomy(&self.role_families)
    }

    /// The canonical JSON: sorted object keys, no whitespace, no floats.
    pub fn canonical_json(&self) -> String {
        let value = serde_json::to_value(self).expect("the config is plain data");
        serde_json::to_string(&sorted(value)).expect("a JSON value always serializes")
    }

    /// SHA-256 over [`Self::canonical_json`], in lower-case hex.
    pub fn config_hash(&self) -> String {
        let mut hash = Sha256::new();
        hash.update(self.canonical_json().as_bytes());
        hash.finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }
}

/// Trimmed, non-empty, sorted and without repeats: for lists whose order can't
/// change a result.
fn tidy<'a>(items: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let set: BTreeSet<String> = items
        .into_iter()
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(str::to_string)
        .collect();
    set.into_iter().collect()
}

/// A dealbreaker with its lists tidied. Its own order stays, because the file
/// order decides which rule is the primary one.
fn canonical_rule(rule: &Dealbreaker) -> Dealbreaker {
    Dealbreaker {
        id: rule.id.trim().to_string(),
        label: rule.label.trim().to_string(),
        title_any: tidy(rule.title_any.iter().map(String::as_str)),
        title_unless: tidy(rule.title_unless.iter().map(String::as_str)),
        signals: tidy(rule.signals.iter().map(String::as_str)),
        signal_cues: tidy(rule.signal_cues.iter().map(String::as_str)),
        core_titles: rule.core_titles,
    }
}

/// A decimal share as integer hundredths, clamped to 0 to 100.
fn credit_hundredths(share: f64) -> u32 {
    (share * 100.0).round().clamp(0.0, 100.0) as u32
}

/// Object keys sorted at every depth. The serializer keeps the order it is given.
pub(crate) fn sorted(value: Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut pairs: Vec<(String, Value)> = map.into_iter().collect();
            pairs.sort_by(|a, b| a.0.cmp(&b.0));
            Value::Object(
                pairs
                    .into_iter()
                    .map(|(key, item)| (key, sorted(item)))
                    .collect::<Map<String, Value>>(),
            )
        }
        Value::Array(items) => Value::Array(items.into_iter().map(sorted).collect()),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn targeting(value: Value) -> TargetingConfig {
        serde_json::from_value(value).unwrap()
    }

    fn skills(value: Value) -> SkillsConfig {
        serde_json::from_value(value).unwrap()
    }

    /// Every number in the JSON, walked, to check that none is a float.
    fn has_float(value: &Value) -> bool {
        match value {
            Value::Number(number) => number.is_f64(),
            Value::Array(items) => items.iter().any(has_float),
            Value::Object(map) => map.values().any(has_float),
            _ => false,
        }
    }

    fn rich() -> TargetingConfig {
        targeting(json!({
            "candidate": { "years_of_experience": 3.5, "needs_sponsorship": true },
            "compensation": { "currency": "usd", "minimum": 100000 },
            "location_policy": { "metro_hybrid_or_onsite": ["Springfield, XX", "Shelbyville"] },
            "discovery": { "filter": { "max_level": 2, "years_tolerance": 1 } },
            "roles": { "primary": ["devops engineer"], "secondary": ["systems engineer"] },
            "fit": {
                "stretch_cap": 45,
                "weights": { "stack": 30, "scope": 30, "growth": 20, "comp": 20 },
                "dealbreakers": [
                    { "id": "hw", "label": "Hardware", "title_any": ["hardware engineer", "field technician"],
                      "signals": ["hardware_design"], "signal_cues": ["pcb", "solder"] },
                    { "id": "travel", "label": "Travel", "signals": ["physical_work"] }
                ],
                "skill_aliases": { "kubernetes": ["k8s", "kube"] },
                "growth_phrases": ["learn from", "pair programming"],
                "comp": { "unstated_credit": 0.6, "target": 150000 },
                "shortlist": { "daily_cap": 3 }
            }
        }))
    }

    fn rich_skills() -> SkillsConfig {
        skills(json!({
            "strong_production": { "platform": ["Kubernetes", "Terraform"] },
            "working_hands_on": ["Go"],
            "active_learning_wip": ["Rust"],
            "not_my_lane": ["Mobile apps"]
        }))
    }

    #[test]
    fn the_same_settings_in_any_order_give_the_same_hash() {
        let a = EngineConfig::build(&rich(), Some(&rich_skills()));
        let shuffled = targeting(json!({
            "candidate": { "years_of_experience": 3.5, "needs_sponsorship": true },
            "compensation": { "currency": "USD", "minimum": 100000 },
            "location_policy": { "metro_hybrid_or_onsite": ["Shelbyville", "Springfield, XX"] },
            "discovery": { "filter": { "max_level": 2, "years_tolerance": 1 } },
            "roles": { "primary": ["devops engineer"], "secondary": ["systems engineer"] },
            "fit": {
                "stretch_cap": 45,
                "weights": { "comp": 20, "growth": 20, "scope": 30, "stack": 30 },
                "dealbreakers": [
                    { "id": "hw", "label": "Hardware", "title_any": ["field technician", "hardware engineer"],
                      "signals": ["hardware_design"], "signal_cues": ["solder", "pcb"] },
                    { "id": "travel", "label": "Travel", "signals": ["physical_work"] }
                ],
                "skill_aliases": { "kubernetes": ["kube", "k8s", "k8s"] },
                "growth_phrases": ["pair programming", "learn from"],
                "comp": { "unstated_credit": 0.6, "target": 150000 }
            }
        }));
        let shuffled_skills = skills(json!({
            "not_my_lane": ["Mobile apps"],
            "active_learning_wip": ["Rust"],
            "working_hands_on": ["Go"],
            "strong_production": { "platform": ["Terraform", "Kubernetes"] }
        }));
        let b = EngineConfig::build(&shuffled, Some(&shuffled_skills));
        assert_eq!(a.canonical_json(), b.canonical_json());
        assert_eq!(a.config_hash(), b.config_hash());
        assert_eq!(a.config_hash().len(), 64);
    }

    #[test]
    fn a_setting_the_engine_reads_changes_the_hash_and_the_shortlist_does_not() {
        let base = EngineConfig::build(&rich(), Some(&rich_skills())).config_hash();
        let mut heavier = rich();
        heavier.fit.as_mut().unwrap().weights.stack = 40;
        heavier.fit.as_mut().unwrap().weights.comp = 10;
        assert_ne!(
            EngineConfig::build(&heavier, Some(&rich_skills())).config_hash(),
            base
        );
        let mut picks = rich();
        picks.fit.as_mut().unwrap().shortlist.daily_cap = 99;
        assert_eq!(
            EngineConfig::build(&picks, Some(&rich_skills())).config_hash(),
            base
        );
        // The file order of dealbreakers is part of the setting: it decides the primary rule.
        let mut reordered = rich();
        reordered.fit.as_mut().unwrap().dealbreakers.reverse();
        assert_ne!(
            EngineConfig::build(&reordered, Some(&rich_skills())).config_hash(),
            base
        );
        assert_ne!(
            EngineConfig::build(&rich(), None).config_hash(),
            base,
            "the skill lists are part of the config"
        );
    }

    #[test]
    fn the_canonical_json_holds_no_floats_and_sorted_keys() {
        let config = EngineConfig::build(&rich(), Some(&rich_skills()));
        let json = config.canonical_json();
        let value: Value = serde_json::from_str(&json).unwrap();
        assert!(!has_float(&value), "{json}");
        assert_eq!(config.pay.unstated_credit, 60);
        assert_eq!(config.candidate_years, Some(350));
        assert!(json.starts_with("{\"area\":"), "{json}");
    }

    #[test]
    fn the_defaults_stand_in_for_missing_blocks() {
        let empty = EngineConfig::build(&targeting(json!({})), None);
        assert_eq!(empty.stretch_cap, 50);
        assert_eq!(empty.weights, FitWeights::default());
        assert!(empty.dealbreakers.is_empty() && empty.area.is_empty());
        assert!(!empty.needs_sponsorship && empty.candidate_years.is_none());
        assert_eq!(empty.level.excluded_levels.len(), 7);
        assert_eq!((empty.level.max_level, empty.level.years_tolerance), (2, 1));
        assert_eq!(empty.pay.unstated_credit, 60);
        assert_eq!(empty.skills, SkillLists::default());
        assert!(empty.role_families.is_empty());
        // A `fit: {}` block is the same as no block.
        let blank = EngineConfig::build(&targeting(json!({ "fit": {} })), None);
        assert_eq!(blank, empty);
    }

    #[test]
    fn the_taxonomy_replaces_the_target_roles_and_the_roles_stand_in_without_it() {
        let with_taxonomy = targeting(json!({
            "role_families": [{ "id": "sre", "tier": "core", "titles": ["sre"] }],
            "roles": { "primary": ["platform engineer"] }
        }));
        let config = EngineConfig::build(&with_taxonomy, None);
        assert_eq!(config.role_families.len(), 1);
        assert_eq!(config.role_families[0].id, "sre");
        assert!(config.families().family_of("Platform Engineer").is_none());

        let roles_only = targeting(json!({
            "roles": { "primary": ["platform engineer"], "secondary": ["release engineer"] }
        }));
        let fallback = EngineConfig::build(&roles_only, None);
        let tiers: Vec<_> = fallback
            .role_families
            .iter()
            .map(|family| (family.id.as_str(), family.tier))
            .collect();
        assert_eq!(
            tiers,
            [("primary", Tier::Core), ("secondary", Tier::Adjacent)]
        );
        assert_eq!(
            fallback
                .families()
                .family_of("Release Engineer")
                .and_then(|family| family.tier),
            Some(Tier::Adjacent)
        );
    }

    #[test]
    fn the_skill_lists_flatten_groups_and_keep_aliases_for_matching() {
        let config = EngineConfig::build(&rich(), Some(&rich_skills()));
        assert_eq!(config.skills.strong_production, ["Kubernetes", "Terraform"]);
        assert_eq!(config.skills.working_hands_on, ["Go"]);
        assert_eq!(config.skills.not_my_lane, ["Mobile apps"]);
        assert_eq!(
            config.skill_aliases["kubernetes"],
            ["k8s", "kube"],
            "aliases are tidied, not dropped"
        );
    }
}
