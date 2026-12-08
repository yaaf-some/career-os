//! Determinism and the pinned snapshot (fit engine, PR 3b; spec section 5 and
//! acceptance 1). The same facts and settings give the same bytes, in any order
//! the lists arrive in. The one order that counts is the file order of the
//! dealbreakers: it decides the primary rule (spec section 4). So the 100-shuffle
//! test keeps that order, and a separate test shuffles it and checks that only
//! the primary rule can move. The snapshot pins every case's result, and a
//! result that changes without an `ENGINE_VERSION` bump fails.

use std::{collections::BTreeMap, path::PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{
    canonical_json,
    config::sorted,
    fixtures::{cases, Inputs, Job},
    gates::Effect,
    settings::SIGNALS,
    FitResult, FitVerdict, ENGINE_VERSION,
};

const SHUFFLES: u64 = 100;
const SYNTHETIC: u64 = 300;

/// A xorshift generator with a fixed seed. It reads no entropy and no clock.
struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self((seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xD1B5_4A32_D192_ED03) | 1)
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    /// A number below `n`, which must be at least 1.
    fn below(&mut self, n: usize) -> usize {
        (self.next_u64() % n as u64) as usize
    }

    fn flip(&mut self) -> bool {
        self.below(2) == 1
    }

    fn pick<T: Clone>(&mut self, options: &[T]) -> T {
        options[self.below(options.len())].clone()
    }
}

/// Shuffles every array at every depth (Fisher-Yates). An array under a key in
/// `keep` keeps its order, but the items in it are still shuffled.
fn shuffle(value: &mut Value, rng: &mut Rng, keep: &[&str]) {
    match value {
        Value::Object(map) => {
            for (key, child) in map.iter_mut() {
                if keep.contains(&key.as_str()) {
                    if let Value::Array(items) = &mut *child {
                        for item in items.iter_mut() {
                            shuffle(item, rng, keep);
                        }
                        continue;
                    }
                }
                shuffle(child, rng, keep);
            }
        }
        Value::Array(items) => {
            for item in items.iter_mut() {
                shuffle(item, rng, keep);
            }
            for i in (1..items.len()).rev() {
                let j = rng.below(i + 1);
                items.swap(i, j);
            }
        }
        _ => {}
    }
}

/// The inputs with every list shuffled from `seed`, except the arrays under `keep`.
fn shuffled(inputs: &Inputs, seed: u64, keep: &[&str]) -> Inputs {
    let mut rng = Rng::new(seed);
    let mut out = inputs.clone();
    shuffle(&mut out.targeting, &mut rng, keep);
    if let Some(skills) = out.skills.as_mut() {
        shuffle(skills, &mut rng, keep);
    }
    if let Some(facts) = out.facts.as_mut() {
        shuffle(facts, &mut rng, keep);
    }
    out
}

/// The dealbreaker ids of the inputs, in file order.
fn dealbreaker_ids(inputs: &Inputs) -> Vec<String> {
    inputs.targeting["fit"]["dealbreakers"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|rule| rule["id"].as_str().map(str::to_string))
        .collect()
}

fn rule_ids(result: &FitResult) -> Vec<String> {
    result
        .matched_rules
        .iter()
        .map(|hit| hit.rule.clone())
        .collect()
}

/// The score rules. A drop and an unscored job have no score. Any other job has
/// a score that is the sum of its parts, capped, and never above 100.
fn check_score(result: &FitResult, context: &str) {
    if matches!(result.verdict, FitVerdict::Drop | FitVerdict::Unscored) {
        assert!(
            result.parts.is_empty() && result.score.is_none() && result.raw_score.is_none(),
            "{context}: a drop or an unscored job has no score"
        );
        return;
    }
    let raw: u32 = result.parts.iter().map(|part| part.points).sum();
    assert_eq!(result.raw_score, Some(raw), "{context}: the raw score");
    let score = result.score.expect("a scored job has a score");
    assert!(score <= 100, "{context}: score {score} is above 100");
    let cap = result.cap.unwrap_or(100).min(100);
    assert_eq!(
        score,
        raw.min(cap),
        "{context}: the cap applies after the sum"
    );
    assert_eq!(
        result.cap.is_some(),
        result.verdict == FitVerdict::Stretch,
        "{context}: only a stretch has a cap"
    );
    for part in &result.parts {
        assert!(
            part.share <= 100 && part.points <= part.max,
            "{context}: {} is out of range",
            part.id
        );
    }
}

/// A result as JSON with its keys sorted, for the snapshot.
fn pin(result: &FitResult) -> Value {
    sorted(serde_json::to_value(result).expect("a result is plain data"))
}

#[test]
fn every_case_is_byte_identical_over_100_shuffles() {
    let mut moved = 0;
    for case in cases() {
        let inputs = case.inputs();
        let base = canonical_json(&inputs.run());
        for seed in 0..SHUFFLES {
            let shuffled = shuffled(&inputs, seed, &["dealbreakers"]);
            if shuffled != inputs {
                moved += 1;
            }
            assert_eq!(
                canonical_json(&shuffled.run()),
                base,
                "case {} shuffle {seed}",
                case.name
            );
        }
    }
    assert!(moved > 0, "the shuffles changed no input");
}

#[test]
fn dealbreaker_order_moves_only_the_primary_rule_and_to_the_first_listed_match() {
    let mut primary_moved = 0;
    for case in cases() {
        let inputs = case.inputs();
        let base = inputs.run();
        for seed in 0..SHUFFLES {
            let shuffled = shuffled(&inputs, seed, &[]);
            let result = shuffled.run();
            let context = format!("case {} shuffle {seed}", case.name);
            assert_eq!(result.verdict, base.verdict, "{context}");
            assert_eq!(result.reason, base.reason, "{context}");
            assert_eq!(result.flags, base.flags, "{context}");
            assert_eq!(result.parts, base.parts, "{context}");
            assert_eq!(result.score, base.score, "{context}");
            let mut matched = rule_ids(&result);
            let mut expected = rule_ids(&base);
            matched.sort();
            expected.sort();
            assert_eq!(matched, expected, "{context}: the same rules fire");

            let base_primary_is_dealbreaker = base
                .primary_rule
                .as_deref()
                .is_some_and(|rule| rule.starts_with("dealbreaker:"));
            if base_primary_is_dealbreaker {
                let dropped: Vec<&str> = result
                    .matched_rules
                    .iter()
                    .filter(|hit| hit.effect == Effect::Drop)
                    .map(|hit| hit.rule.as_str())
                    .collect();
                let first = dealbreaker_ids(&shuffled)
                    .into_iter()
                    .map(|id| format!("dealbreaker:{id}"))
                    .find(|rule| dropped.contains(&rule.as_str()));
                assert_eq!(result.primary_rule, first, "{context}");
                if result.primary_rule != base.primary_rule {
                    primary_moved += 1;
                }
            } else {
                assert_eq!(result.primary_rule, base.primary_rule, "{context}");
            }
        }
    }
    assert!(
        primary_moved > 0,
        "no shuffle moved a primary rule, so the dealbreaker case is not tested"
    );
}

#[test]
fn every_case_and_shuffle_keeps_the_score_in_range_and_the_sum_of_the_parts() {
    for case in cases() {
        let inputs = case.inputs();
        check_score(&inputs.run(), &case.name);
        for seed in 0..SHUFFLES {
            let shuffled = shuffled(&inputs, seed, &["dealbreakers"]);
            check_score(
                &shuffled.run(),
                &format!("case {} shuffle {seed}", case.name),
            );
        }
    }
}

fn subset(rng: &mut Rng, options: &[&str]) -> Vec<String> {
    options
        .iter()
        .filter(|_| rng.flip())
        .map(|option| option.to_string())
        .collect()
}

fn quoted_names(rng: &mut Rng, pool: &[&str]) -> Vec<Value> {
    pool.iter()
        .filter(|_| rng.flip())
        .map(|name| json!({ "value": name, "quote": format!("Quote for {name}") }))
        .collect()
}

/// Random but valid settings and postings, from one seed. The weights total
/// 100, as the settings require. Nothing here is a real posting or setting.
fn synthetic(seed: u64) -> Inputs {
    let mut rng = Rng::new(seed ^ 0x5EED);
    let mut cuts = [rng.below(101), rng.below(101), rng.below(101)];
    cuts.sort_unstable();
    let years = rng.pick(&[Value::Null, json!(0.0), json!(3.0), json!(9.5)]);
    let minimum = rng.pick(&[Value::Null, json!(0), json!(90000), json!(150000)]);
    let targeting = json!({
        "candidate": { "years_of_experience": years, "needs_sponsorship": rng.flip() },
        "compensation": {
            "currency": rng.pick(&["USD", "EUR"]),
            "minimum": minimum
        },
        "location_policy": {
            "metro_hybrid_or_onsite": subset(&mut rng, &["Springfield", "Shelbyville"])
        },
        "role_families": [
            { "id": "devops", "tier": "core", "titles": ["devops engineer", "devops"] },
            { "id": "it_ops", "tier": "adjacent", "titles": ["systems administrator"] }
        ],
        "fit": {
            "stretch_cap": rng.below(101),
            "weights": {
                "stack": cuts[0],
                "scope": cuts[1] - cuts[0],
                "growth": cuts[2] - cuts[1],
                "comp": 100 - cuts[2]
            },
            "location": {
                "remote_anywhere": rng.flip(),
                "unknown_mode": rng.pick(&["flag", "drop_outside"])
            },
            "authorization": { "drop_active_clearance": rng.flip() },
            "dealbreakers": synthetic_dealbreakers(&mut rng),
            "skill_aliases": { "kubernetes": ["k8s"] },
            "growth_phrases": subset(&mut rng, &["learn from", "pair programming"]),
            "comp": {
                "unstated_credit": rng.pick(&[0.0, 0.6, 1.0]),
                "target": rng.pick(&[Value::Null, json!(120000), json!(200000)])
            }
        }
    });
    let skills = rng.flip().then(|| {
        json!({
            "strong_production": { "platform": ["Kubernetes", "Terraform"] },
            "working_hands_on": ["Go"],
            "active_learning_wip": ["Rust"],
            "not_my_lane": ["Mobile apps"]
        })
    });

    let titles = [
        "DevOps Engineer",
        "Senior DevOps Engineer",
        "Release Engineer II",
        "Systems Administrator",
        "Field Technician",
        "Accountant",
        "Platform Engineer III",
        "DevOps Engineer (Hardware Engineer)",
    ];
    let sentences = [
        "Run Kubernetes clusters.",
        "Lift racks of cabling.",
        "Pay: $100,000 to $150,000 a year.",
        "We want 5 years of experience.",
        "Fully remote in the US.",
        "Support end users.",
    ];
    let text: Vec<&str> = sentences.iter().filter(|_| rng.flip()).copied().collect();
    let job = Job {
        title: rng.pick(&titles).to_string(),
        location: rng
            .flip()
            .then(|| rng.pick(&["Ogdenville", "Springfield, XX"]).to_string()),
        workplace_type: rng
            .pick(&[None, Some("remote"), Some("hybrid"), Some("onsite")])
            .map(str::to_string),
        description: (!text.is_empty()).then(|| text.join(" ")),
    };

    let facts = rng.flip().then(|| {
        let signals: Vec<Value> = SIGNALS
            .iter()
            .filter(|_| rng.flip())
            .map(|kind| json!({ "kind": kind, "quote": format!("Quote for {kind}") }))
            .collect();
        let authorization: Vec<Value> = [
            "no_sponsorship",
            "citizenship_required",
            "work_authorization_required",
            "clearance_active",
            "clearance_obtainable",
        ]
        .iter()
        .filter(|_| rng.flip())
        .map(|kind| json!({ "kind": kind, "quote": format!("Quote for {kind}") }))
        .collect();
        let pay = if rng.flip() {
            json!({
                "min": rng.below(200_000),
                "max": rng.below(200_000),
                "currency": rng.pick(&["USD", "EUR"]),
                "period": rng.pick(&["year", "month", "hour", "unknown"]),
                "quote": "Pay quote"
            })
        } else {
            Value::Null
        };
        let work_mode = if rng.flip() {
            json!({
                "value": rng.pick(&["remote", "hybrid", "onsite", "unknown"]),
                "quote": "Work mode quote"
            })
        } else {
            Value::Null
        };
        let years = if rng.flip() {
            json!({ "value": rng.below(12), "quote": "Years quote" })
        } else {
            Value::Null
        };
        json!({
            "role_title": null,
            "seniority": null,
            "min_years_exp": years,
            "locations": quoted_names(&mut rng, &["Springfield", "Ogdenville", "Shelbyville", "North Haverford"]),
            "work_mode": work_mode,
            "authorization": authorization,
            "must_have_skills": quoted_names(&mut rng, &["Kubernetes", "Terraform", "Go", "Rust", "Python", "k8s"]),
            "nice_to_have_skills": quoted_names(&mut rng, &["Kubernetes", "Mobile apps", "Terraform"]),
            "signals": signals,
            "pay": pay,
            "red_flags": [],
            "summary_bullets": []
        })
    });

    Inputs {
        targeting,
        skills,
        facts,
        job,
    }
}

fn synthetic_dealbreakers(rng: &mut Rng) -> Value {
    let hardware = json!({
        "id": "hardware_physical",
        "label": "Hardware or physical role",
        "title_any": ["hardware engineer", "field technician"],
        "signals": ["hardware_design", "physical_work"],
        "signal_cues": ["pcb", "solder", "cabling", "lift"],
        "core_titles": "flag"
    });
    let travel = json!({
        "id": "regional_travel",
        "label": "Regional travel",
        "title_any": ["field technician"],
        "signals": ["physical_work"],
        "signal_cues": ["travel"]
    });
    let mut rules = Vec::new();
    if rng.flip() {
        rules.push(hardware);
    }
    if rng.flip() {
        rules.push(travel);
    }
    Value::Array(rules)
}

#[test]
fn random_settings_and_postings_keep_the_score_in_range_and_order_free() {
    for seed in 0..SYNTHETIC {
        let inputs = synthetic(seed);
        let result = inputs.run();
        let context = format!("synthetic {seed}");
        check_score(&result, &context);
        let base = canonical_json(&result);
        for shuffle_seed in 0..10 {
            let shuffled = shuffled(&inputs, shuffle_seed, &["dealbreakers"]);
            assert_eq!(
                canonical_json(&shuffled.run()),
                base,
                "{context} shuffle {shuffle_seed}"
            );
        }
    }
}

/// The snapshot: every case's result, pinned at the engine version it was made at.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Snapshot {
    engine_version: u32,
    results: BTreeMap<String, Value>,
}

fn current() -> Snapshot {
    Snapshot {
        engine_version: ENGINE_VERSION,
        results: cases()
            .iter()
            .map(|case| (case.name.clone(), pin(&case.inputs().run())))
            .collect(),
    }
}

fn snapshot_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src/fit/fixtures/snapshot.json")
}

/// Compares the pinned snapshot with the results the code gives now. A changed
/// result needs a bumped `ENGINE_VERSION`, and a regenerated snapshot is written
/// only when `update` is set and the change is allowed.
fn compare(stored: &Snapshot, now: &Snapshot, update: bool) -> Result<Option<Snapshot>, String> {
    if stored.engine_version > now.engine_version {
        return Err(format!(
            "the snapshot pins engine {}, newer than this code ({})",
            stored.engine_version, now.engine_version
        ));
    }
    let bumped = stored.engine_version < now.engine_version;
    let changed: Vec<&str> = stored
        .results
        .iter()
        .filter(|(name, value)| now.results.get(name.as_str()) != Some(*value))
        .map(|(name, _)| name.as_str())
        .collect();
    let added: Vec<&str> = now
        .results
        .keys()
        .filter(|name| !stored.results.contains_key(name.as_str()))
        .map(String::as_str)
        .collect();
    if !changed.is_empty() && !bumped {
        return Err(format!(
            "results changed without an ENGINE_VERSION bump: {}. Bump ENGINE_VERSION in fit/mod.rs, then run UPDATE_FIXTURES=1 cargo test -p career-os-api results_match_the_pinned_snapshot",
            changed.join(", ")
        ));
    }
    if changed.is_empty() && added.is_empty() && !bumped {
        return Ok(None);
    }
    if update {
        return Ok(Some(now.clone()));
    }
    Err(format!(
        "the snapshot needs regenerating (pinned engine {}, code engine {}; changed {:?}; new {:?}). Run UPDATE_FIXTURES=1 cargo test -p career-os-api results_match_the_pinned_snapshot",
        stored.engine_version, now.engine_version, changed, added
    ))
}

#[test]
fn results_match_the_pinned_snapshot() {
    let path = snapshot_path();
    let text = std::fs::read_to_string(&path).expect("the snapshot is in the repo");
    let stored: Snapshot = serde_json::from_str(&text).expect("the snapshot parses");
    let update = std::env::var("UPDATE_FIXTURES").as_deref() == Ok("1");
    match compare(&stored, &current(), update) {
        Ok(None) => {}
        Ok(Some(fresh)) => {
            let mut out = serde_json::to_string_pretty(&fresh).expect("the snapshot serializes");
            out.push('\n');
            std::fs::write(&path, out).expect("the snapshot is writable");
        }
        Err(problem) => panic!("{problem}"),
    }
}

#[test]
fn the_snapshot_check_refuses_a_change_without_a_bump() {
    let now = current();
    assert_eq!(compare(&now, &now, false), Ok(None));

    // A changed result pinned at the same version: refused, even when updating.
    let mut edited = now.clone();
    let first = now.results.keys().next().cloned().expect("a case");
    edited.results.insert(first.clone(), json!({ "score": 99 }));
    let refused = compare(&edited, &now, true).expect_err("a change without a bump");
    assert!(
        refused.contains("without an ENGINE_VERSION bump"),
        "{refused}"
    );

    // The same change pinned at an older version: a regeneration is needed, and updating writes it.
    let older = Snapshot {
        engine_version: ENGINE_VERSION - 1,
        results: edited.results.clone(),
    };
    assert!(compare(&older, &now, false).is_err());
    assert_eq!(compare(&older, &now, true), Ok(Some(now.clone())));

    // A new case is pinned without a bump. Until it is, the check fails.
    let mut without_new = now.clone();
    without_new.results.remove(&first);
    assert!(compare(&without_new, &now, false).is_err());
    assert_eq!(compare(&without_new, &now, true), Ok(Some(now.clone())));

    // A pinned case the code no longer gives is a change.
    let mut with_gone = now.clone();
    with_gone.results.insert("gone_case".into(), json!({}));
    let gone = compare(&with_gone, &now, false).expect_err("a removed case");
    assert!(gone.contains("gone_case"), "{gone}");
}
