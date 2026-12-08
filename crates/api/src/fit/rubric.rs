//! The four-part rubric (fit engine spec, section 5). Each part is a share in
//! integer hundredths. Its points are the weight times the share, rounded once.
//! The score is the sum of the points, then the cap a stretch puts on it. Code
//! does all the arithmetic, and the model never sets a number. Lists are sorted
//! and deduplicated before use, so the order of the facts can't change a result.

use std::collections::BTreeMap;

use serde::Serialize;

use crate::{
    ai::{ExtractedJobFacts, Pay, PayPeriod},
    fit::{
        config::EngineConfig,
        gates::{signal_name, JobInputs},
        settings::Tier,
    },
    targets::classify,
};

/// One part of the score.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Part {
    pub id: &'static str,
    pub label: &'static str,
    /// The share of the weight, in hundredths (0 to 100).
    pub share: u32,
    pub points: u32,
    /// The part's weight in the settings: the most points it can give.
    pub max: u32,
    /// Why the share is what it is, built by code.
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Rubric {
    /// Stack, scope, growth, comp, in that order.
    pub parts: Vec<Part>,
    /// The sum of the parts' points, before the cap.
    pub raw_score: u32,
    /// The cap of a stretch, if the job is one.
    pub cap: Option<u32>,
    /// `raw_score`, capped and no higher than 100.
    pub score: u32,
    /// Sorted flags of the parts: what could not be read and was credited at a default.
    pub flags: Vec<String>,
}

/// Scores one job. `cap` is the stretch cap from the gates, or `None`.
pub fn score(
    config: &EngineConfig,
    job: &JobInputs<'_>,
    facts: Option<&ExtractedJobFacts>,
    cap: Option<u32>,
) -> Rubric {
    let posting = Posting::read(config, job, facts);
    let (stack_share, stack_reasons) = stack_share(&posting);
    let (scope_share, scope_reasons) = scope_share(config, job, facts);
    let (growth_share, growth_reasons) = growth_share(config, job, facts, &posting);
    let (comp_share, comp_reason, comp_unstated) = comp_share(config, facts);

    let weights = &config.weights;
    let parts = vec![
        part("stack", "Stack", weights.stack, stack_share, stack_reasons),
        part("scope", "Scope", weights.scope, scope_share, scope_reasons),
        part(
            "growth",
            "Growth",
            weights.growth,
            growth_share,
            growth_reasons,
        ),
        part("comp", "Comp", weights.comp, comp_share, vec![comp_reason]),
    ];
    let raw_score: u32 = parts.iter().map(|part| part.points).sum();
    let score = cap.map_or(raw_score, |cap| raw_score.min(cap)).min(100);

    let mut flags = Vec::new();
    if posting.items.is_empty() {
        flags.push(STACK_NO_ITEMS.to_string());
    }
    if comp_unstated {
        flags.push(COMP_UNSTATED.to_string());
    }
    flags.sort();
    Rubric {
        parts,
        raw_score,
        cap,
        score,
        flags,
    }
}

/// Flag names for the parts.
pub const STACK_NO_ITEMS: &str = "stack_no_items";
pub const COMP_UNSTATED: &str = "comp_unstated";

fn part(
    id: &'static str,
    label: &'static str,
    weight: u32,
    share: u32,
    reasons: Vec<String>,
) -> Part {
    let share = share.min(100);
    Part {
        id,
        label,
        share,
        points: (weight * share + 50) / 100,
        max: weight,
        reasons,
    }
}

/// The credit a listed skill earns. Strongest class first when a skill is in two lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Class {
    Strong,
    HandsOn,
    Learning,
    NotMine,
}

impl Class {
    /// Hundredths of a full credit.
    fn credit(self) -> u64 {
        match self {
            Self::Strong => 100,
            Self::HandsOn => 75,
            Self::Learning => 35,
            Self::NotMine => 0,
        }
    }
}

/// One skill the posting names, with whether the model marked it a must-have.
struct Item {
    must: bool,
    class: Option<Class>,
}

/// What the posting asks for, read once and shared by the stack and growth parts.
struct Posting {
    items: Vec<Item>,
    learning: usize,
}

/// A key for matching: the words of a name, lower-case, joined by spaces.
fn key(text: &str) -> String {
    classify::words(text).join(" ")
}

/// The alias key to the canonical key. A skill is its own canonical key.
fn canonical_keys(config: &EngineConfig) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for (skill, aliases) in &config.skill_aliases {
        let canon = key(skill);
        if canon.is_empty() {
            continue;
        }
        map.insert(canon.clone(), canon.clone());
        for alias in aliases {
            let alias = key(alias);
            if !alias.is_empty() {
                map.insert(alias, canon.clone());
            }
        }
    }
    map
}

fn canonical(keys: &BTreeMap<String, String>, name: &str) -> Option<String> {
    let text = key(name);
    (!text.is_empty()).then(|| keys.get(&text).cloned().unwrap_or(text))
}

/// The class of each listed skill, by canonical key. The stronger list wins.
fn classes(config: &EngineConfig, keys: &BTreeMap<String, String>) -> BTreeMap<String, Class> {
    let lists = [
        (&config.skills.not_my_lane, Class::NotMine),
        (&config.skills.active_learning_wip, Class::Learning),
        (&config.skills.working_hands_on, Class::HandsOn),
        (&config.skills.strong_production, Class::Strong),
    ];
    let mut map = BTreeMap::new();
    for (names, class) in lists {
        for name in names {
            if let Some(canon) = canonical(keys, name) {
                map.insert(canon, class);
            }
        }
    }
    map
}

impl Posting {
    /// The model's verified skills, plus a code scan of the whole posting for
    /// the names in the skill lists and aliases. The scan adds only listed
    /// skills, so a skill the lists don't know comes from the model alone.
    fn read(config: &EngineConfig, job: &JobInputs<'_>, facts: Option<&ExtractedJobFacts>) -> Self {
        let keys = canonical_keys(config);
        let mut found: BTreeMap<String, bool> = BTreeMap::new();
        let mut take = |name: &str, must: bool| {
            if let Some(canon) = canonical(&keys, name) {
                let entry = found.entry(canon).or_insert(false);
                *entry |= must;
            }
        };
        if let Some(facts) = facts {
            for skill in &facts.must_have_skills {
                take(skill.value.as_str(), true);
            }
            for skill in &facts.nice_to_have_skills {
                take(skill.value.as_str(), false);
            }
        }
        if let Some(text) = job.description {
            let words = classify::words(text);
            for name in listed_names(config) {
                let phrase = classify::words(name);
                if !phrase.is_empty() && classify::has_any(&words, &[phrase]) {
                    take(name, false);
                }
            }
        }

        let classes = classes(config, &keys);
        let items: Vec<Item> = found
            .iter()
            .map(|(canon, &must)| Item {
                must,
                class: classes.get(canon).copied(),
            })
            .collect();
        let learning = items
            .iter()
            .filter(|item| item.class == Some(Class::Learning))
            .count();
        Self { items, learning }
    }
}

/// Every name the skill lists and aliases hold, for the scan.
fn listed_names(config: &EngineConfig) -> Vec<&str> {
    let lists = [
        &config.skills.strong_production,
        &config.skills.working_hands_on,
        &config.skills.active_learning_wip,
        &config.skills.not_my_lane,
    ];
    let mut names: Vec<&str> = lists
        .iter()
        .flat_map(|list| list.iter().map(String::as_str))
        .collect();
    for (skill, aliases) in &config.skill_aliases {
        names.push(skill);
        names.extend(aliases.iter().map(String::as_str));
    }
    names
}

/// Stack. Each skill weighs 1 if the model marked it a must-have, else 0.5, and
/// earns its class's credit. Two neutral items at half credit keep a one-skill
/// posting from scoring 100%. With no skills the share is half, and flagged.
fn stack_share(posting: &Posting) -> (u32, Vec<String>) {
    let mut weighted = 0u64;
    let mut total = 0u64;
    let mut matched = 0usize;
    let mut must_missing = 0usize;
    for item in &posting.items {
        let weight = if item.must { 100 } else { 50 };
        let credit = item.class.map_or(0, Class::credit);
        total += weight;
        weighted += weight * credit;
        if credit > 0 {
            matched += 1;
        } else if item.must {
            must_missing += 1;
        }
    }
    // Weights and credits are in hundredths, so the neutral items add 10,000.
    let denominator = total + 200;
    let share = ((weighted + 10_000 + denominator / 2) / denominator) as u32;
    let reasons = if posting.items.is_empty() {
        vec!["no skills in the posting or the skill lists: half credit".into()]
    } else {
        vec![format!(
            "matched {matched} of {} posting skills; {must_missing} must-have not matched",
            posting.items.len()
        )]
    };
    (share, reasons)
}

fn has_signal(facts: Option<&ExtractedJobFacts>, name: &str) -> bool {
    facts.is_some_and(|facts| {
        facts
            .signals
            .iter()
            .any(|signal| signal_name(signal.kind) == name)
    })
}

/// Scope. The title's family sets the base, and the posting's signals adjust it.
fn scope_share(
    config: &EngineConfig,
    job: &JobInputs<'_>,
    facts: Option<&ExtractedJobFacts>,
) -> (u32, Vec<String>) {
    let mut reasons = Vec::new();
    let mut share = match config
        .families()
        .family_of(job.title)
        .and_then(|family| family.tier.map(|tier| (family, tier)))
    {
        Some((family, Tier::Core)) => {
            reasons.push(format!("title in the core family {}: 52", family.id));
            52
        }
        Some((family, Tier::Adjacent)) => {
            reasons.push(format!("title in the adjacent family {}: 32", family.id));
            32
        }
        None => {
            reasons.push("title in no role family: 0".into());
            0
        }
    };
    let changes = [
        (
            has_signal(facts, "builds_automation"),
            24,
            "builds automation",
        ),
        (
            has_signal(facts, "runs_production") || has_signal(facts, "on_call"),
            24,
            "runs production or on-call",
        ),
        (
            has_signal(facts, "sets_technical_direction"),
            -24,
            "sets technical direction",
        ),
        (has_signal(facts, "leads_people"), -24, "leads people"),
        (
            has_signal(facts, "end_user_support") && !has_signal(facts, "builds_automation"),
            -24,
            "end-user support without automation",
        ),
    ];
    for (applies, change, why) in changes {
        if applies {
            share += change;
            reasons.push(format!("{why}: {change:+}"));
        }
    }
    if facts.is_none() {
        reasons.push("no description, so no posting signals were read".into());
    }
    (share.clamp(0, 100) as u32, reasons)
}

/// Growth. A base of 40, then the posting's signals, its learning skills and
/// the growth phrases, each capped as the spec sets.
fn growth_share(
    config: &EngineConfig,
    job: &JobInputs<'_>,
    facts: Option<&ExtractedJobFacts>,
    posting: &Posting,
) -> (u32, Vec<String>) {
    let mut share = 40;
    let mut reasons = vec!["base 40".to_string()];
    for (signal, change, why) in [
        ("mentorship", 25, "mentorship"),
        ("early_career_welcome", 20, "early-career welcome"),
        ("learning_budget", 15, "learning budget"),
    ] {
        if has_signal(facts, signal) {
            share += change;
            reasons.push(format!("{why}: +{change}"));
        }
    }
    let learning_bonus = (posting.learning.min(2) * 10) as i32;
    if learning_bonus > 0 {
        share += learning_bonus;
        reasons.push(format!(
            "{} posting skill(s) on the learning list: +{learning_bonus}",
            posting.learning
        ));
    }
    let mut text = classify::words(job.title);
    if let Some(description) = job.description {
        text.extend(classify::words(description));
    }
    let phrases = classify::phrases(&config.growth_phrases);
    let matched = phrases
        .iter()
        .filter(|phrase| classify::has_any(&text, std::slice::from_ref(phrase)))
        .count()
        .min(2);
    if matched > 0 {
        share += (matched * 10) as i32;
        reasons.push(format!(
            "{matched} growth phrase(s) matched: +{}",
            matched * 10
        ));
    }
    (share.clamp(0, 100) as u32, reasons)
}

/// A yearly figure and the top of its range, from a pay statement. `None` when
/// the period is unknown or no figure is stated.
fn yearly(pay: &Pay) -> Option<(u128, u128)> {
    let factor = match pay.period {
        PayPeriod::Year => 1,
        PayPeriod::Month => 12,
        PayPeriod::Hour => 2080,
        PayPeriod::Unknown => return None,
    };
    match (pay.min, pay.max) {
        (Some(low), Some(high)) => Some((
            (u128::from(low) + u128::from(high)) * factor / 2,
            u128::from(high) * factor,
        )),
        (Some(one), None) | (None, Some(one)) => {
            let value = u128::from(one) * factor;
            Some((value, value))
        }
        (None, None) => None,
    }
}

/// Comp. With no floor, no pay, no usable figure or period, or another currency,
/// the credit is `unstated_credit` and the part is flagged. Otherwise: the top
/// below the floor is 0, a value below the floor is 40, and a value from the
/// floor to the target rises in a straight line from 60 to 100.
fn comp_share(config: &EngineConfig, facts: Option<&ExtractedJobFacts>) -> (u32, String, bool) {
    let unstated = |why: &str| {
        (
            config.pay.unstated_credit,
            format!("{why}: the unstated credit applies"),
            true,
        )
    };
    let Some(floor) = config.pay.floor else {
        return unstated("no pay floor is set");
    };
    let Some(pay) = facts.and_then(|facts| facts.pay.as_ref()) else {
        return unstated("no pay is stated");
    };
    if let Some(wanted) = &config.pay.currency {
        match &pay.currency {
            Some(code) if code.eq_ignore_ascii_case(wanted) => {}
            Some(_) => return unstated("the pay is in another currency"),
            None => return unstated("the currency is not stated"),
        }
    }
    let Some((value, top)) = yearly(pay) else {
        return unstated("the pay period or figure is not usable");
    };
    let floor = u128::try_from(floor.max(0)).unwrap_or(0);
    if top < floor {
        return (
            0,
            "the top of the stated pay is below the floor: 0".into(),
            false,
        );
    }
    if value < floor {
        return (
            40,
            "the pay is below the floor, but its top is not: 40".into(),
            false,
        );
    }
    let target = config
        .pay
        .target
        .and_then(|target| u128::try_from(target).ok())
        .filter(|target| *target > 0);
    let share = match target {
        Some(target) if value < target => {
            // value is at least the floor and below the target, so the denominator is positive.
            let span = target - floor;
            60 + (40 * (value - floor) + span / 2) / span
        }
        _ => 100,
    };
    let share = u32::try_from(share.min(100)).unwrap_or(100);
    (
        share,
        format!(
            "yearly pay {value} against a floor of {floor} and a target of {}: {share}",
            target.map_or_else(|| "none".to_string(), |target| target.to_string())
        ),
        false,
    )
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::{
        ai::{KindQuoted, Pay, PayPeriod, Quoted, Signal},
        profile::TargetingConfig,
    };

    fn config(value: Value) -> EngineConfig {
        let targeting: TargetingConfig = serde_json::from_value(value).unwrap();
        EngineConfig::build(&targeting, None)
    }

    fn with_skills(value: Value, skills: Value) -> EngineConfig {
        let targeting: TargetingConfig = serde_json::from_value(value).unwrap();
        let skills: crate::profile::SkillsConfig = serde_json::from_value(skills).unwrap();
        EngineConfig::build(&targeting, Some(&skills))
    }

    /// Defaults, a pay floor, and a taxonomy with one core family.
    fn base() -> EngineConfig {
        config(json!({
            "compensation": { "minimum": 100000, "currency": "USD" },
            "role_families": [
                { "id": "devops", "tier": "core", "titles": ["devops"] },
                { "id": "delivery", "tier": "adjacent", "titles": ["release engineer"] }
            ]
        }))
    }

    fn job<'a>(title: &'a str, description: Option<&'a str>) -> JobInputs<'a> {
        JobInputs {
            title,
            location: None,
            workplace_type: None,
            description,
        }
    }

    fn facts() -> ExtractedJobFacts {
        ExtractedJobFacts {
            role_title: None,
            seniority: None,
            min_years_exp: None,
            locations: vec![],
            work_mode: None,
            authorization: vec![],
            must_have_skills: vec![],
            nice_to_have_skills: vec![],
            signals: vec![],
            pay: None,
            red_flags: vec![],
            summary_bullets: vec![],
        }
    }

    fn quoted(value: &str) -> Quoted<String> {
        Quoted {
            value: value.into(),
            quote: value.into(),
        }
    }

    fn signal(kind: Signal) -> KindQuoted<Signal> {
        KindQuoted {
            kind,
            quote: "posting text".into(),
        }
    }

    fn share(rubric: &Rubric, id: &str) -> u32 {
        rubric
            .parts
            .iter()
            .find(|part| part.id == id)
            .unwrap()
            .share
    }

    fn points(rubric: &Rubric, id: &str) -> u32 {
        rubric
            .parts
            .iter()
            .find(|part| part.id == id)
            .unwrap()
            .points
    }

    fn skills() -> Value {
        json!({
            "strong_production": { "platform": ["Kubernetes", "Terraform"] },
            "working_hands_on": ["Go"],
            "active_learning_wip": ["Rust"],
            "not_my_lane": ["Mobile apps"]
        })
    }

    #[test]
    fn stack_gives_one_strong_must_have_two_thirds_and_no_skills_half() {
        let cfg = with_skills(json!({}), skills());
        let mut one = facts();
        one.must_have_skills = vec![quoted("Kubernetes")];
        let rubric = score(
            &cfg,
            &job("Engineer", Some("We run Kubernetes.")),
            Some(&one),
            None,
        );
        assert_eq!(share(&rubric, "stack"), 67, "(1 + 1) / (1 + 2)");
        assert_eq!(points(&rubric, "stack"), 23, "35 x 0.67, rounded once");

        let empty = score(&cfg, &job("Engineer", None), None, None);
        assert_eq!(share(&empty, "stack"), 50);
        assert!(empty.flags.contains(&STACK_NO_ITEMS.to_string()));
        assert_eq!(
            empty.parts[0].reasons,
            ["no skills in the posting or the skill lists: half credit"]
        );
    }

    #[test]
    fn a_skill_alias_and_the_scan_find_the_same_skill_once() {
        let cfg = with_skills(
            json!({ "fit": { "skill_aliases": { "Kubernetes": ["k8s"] } } }),
            skills(),
        );
        // The model names it by its alias; the posting names it again. One item, a must-have.
        let mut body = facts();
        body.must_have_skills = vec![quoted("k8s")];
        let posting = "Run k8s clusters and Kubernetes upgrades.";
        let rubric = score(&cfg, &job("Engineer", Some(posting)), Some(&body), None);
        assert!(
            rubric.parts[0].reasons[0].contains("matched 1 of 1"),
            "{:?}",
            rubric.parts[0].reasons
        );
        assert_eq!(share(&rubric, "stack"), 67);
    }

    #[test]
    fn the_scan_adds_listed_skills_at_half_weight_and_unknown_skills_come_from_the_model_only() {
        let cfg = with_skills(json!({}), skills());
        let posting = "Terraform every day. Also Haskell and Go.";
        let mut body = facts();
        body.nice_to_have_skills = vec![quoted("Haskell")];
        let rubric = score(&cfg, &job("Engineer", Some(posting)), Some(&body), None);
        // Terraform (strong, 0.5 weight) and Go (hands-on, 0.5), Haskell (unknown, 0.5): all half weight.
        // Sum of w*c = 0.5*1 + 0.5*0.75 + 0 = 0.875; (0.875 + 1) / (1.5 + 2) = 0.5357 -> 54
        assert_eq!(share(&rubric, "stack"), 54);
        // Mobile apps is in the lists but not in the posting, so the scan skips it.
        assert!(rubric.parts[0].reasons[0].contains("matched 2 of 3"));
    }

    #[test]
    fn a_listed_skill_in_two_lists_takes_the_stronger_credit() {
        let cfg = with_skills(
            json!({}),
            json!({ "strong_production": ["Go"], "not_my_lane": ["Go"] }),
        );
        let rubric = score(&cfg, &job("Engineer", Some("Go services.")), None, None);
        // One item at half weight with full credit: (0.5 + 1) / (0.5 + 2) = 0.6 -> 60.
        assert_eq!(share(&rubric, "stack"), 60);
    }

    #[test]
    fn scope_takes_the_family_and_the_signals_and_clamps_at_zero_and_100() {
        let cfg = base();
        let mut body = facts();
        body.signals = vec![signal(Signal::BuildsAutomation), signal(Signal::OnCall)];
        let core = score(&cfg, &job("DevOps Engineer", Some("b")), Some(&body), None);
        assert_eq!(share(&core, "scope"), 52 + 24 + 24);
        assert_eq!(
            points(&core, "scope"),
            25,
            "100 x 25%, the cap of the weight"
        );

        let mut weighed = facts();
        weighed.signals = vec![
            signal(Signal::SetsTechnicalDirection),
            signal(Signal::LeadsPeople),
            signal(Signal::EndUserSupport),
        ];
        let adjacent = score(
            &cfg,
            &job("Release Engineer", Some("b")),
            Some(&weighed),
            None,
        );
        // 32 - 24 - 24 - 24 would be negative, so the share clamps at zero.
        assert_eq!(share(&adjacent, "scope"), 0);
        assert_eq!(points(&adjacent, "scope"), 0);

        let none = score(&cfg, &job("Accountant", Some("b")), Some(&facts()), None);
        assert_eq!(share(&none, "scope"), 0);
    }

    #[test]
    fn end_user_support_counts_only_without_automation() {
        let cfg = base();
        let mut both = facts();
        both.signals = vec![
            signal(Signal::EndUserSupport),
            signal(Signal::BuildsAutomation),
        ];
        let rubric = score(&cfg, &job("Accountant", Some("b")), Some(&both), None);
        assert_eq!(share(&rubric, "scope"), 24);
    }

    #[test]
    fn the_taxonomy_replaces_the_target_roles_and_roles_stand_in_when_it_is_empty() {
        let roles = config(json!({
            "roles": { "primary": ["devops engineer"], "secondary": ["release engineer"] },
            "compensation": { "minimum": 1 }
        }));
        let primary = score(&roles, &job("DevOps Engineer", Some("b")), None, None);
        assert_eq!(share(&primary, "scope"), 52);
        let adjacent = score(&roles, &job("Release Engineer", Some("b")), None, None);
        assert_eq!(share(&adjacent, "scope"), 32);
    }

    #[test]
    fn growth_adds_its_parts_and_caps_the_learning_and_phrase_bonuses() {
        let cfg = with_skills(
            json!({ "fit": { "growth_phrases": ["learn from", "pair programming", "mentor"] } }),
            skills(),
        );
        let mut body = facts();
        body.signals = vec![
            signal(Signal::Mentorship),
            signal(Signal::EarlyCareerWelcome),
            signal(Signal::LearningBudget),
        ];
        body.must_have_skills = vec![quoted("Rust")];
        let posting = "You will learn from senior staff. Pair programming weekly. Mentor program.";
        let rubric = score(&cfg, &job("Engineer", Some(posting)), Some(&body), None);
        // 40 + 25 + 20 + 15 + 10 (one learning skill) + 20 (three phrases, capped at two) = 130 -> 100.
        assert_eq!(share(&rubric, "growth"), 100);
        assert_eq!(points(&rubric, "growth"), 20);

        let bare = score(&cfg, &job("Engineer", None), None, None);
        assert_eq!(share(&bare, "growth"), 40);
        assert_eq!(points(&bare, "growth"), 8);
    }

    fn comp_with(pay: Pay, target: Option<i64>) -> (EngineConfig, ExtractedJobFacts) {
        let mut cfg = base();
        cfg.pay.target = target;
        let mut body = facts();
        body.pay = Some(pay);
        (cfg, body)
    }

    fn yearly_pay(min: Option<u64>, max: Option<u64>) -> Pay {
        Pay {
            min,
            max,
            currency: Some("USD".into()),
            period: PayPeriod::Year,
            quote: "pay".into(),
        }
    }

    #[test]
    fn comp_follows_the_floor_and_the_target_with_no_rounding_error() {
        let job = job("Engineer", None);
        let share_of = |pay: Pay, target: Option<i64>| {
            let (cfg, body) = comp_with(pay, target);
            share(&score(&cfg, &job, Some(&body), None), "comp")
        };
        // The top of the range below the floor: 0.
        assert_eq!(share_of(yearly_pay(Some(80_000), Some(90_000)), None), 0);
        // The middle below the floor, the top above it: 0.40.
        assert_eq!(share_of(yearly_pay(Some(85_000), Some(110_000)), None), 40);
        // At the floor, with no target: full credit.
        assert_eq!(share_of(yearly_pay(Some(100_000), None), None), 100);
        // A range whose middle is the floor, with a target of 150,000: 60 plus 0.
        assert_eq!(
            share_of(yearly_pay(Some(100_000), Some(100_000)), Some(150_000)),
            60
        );
        // Halfway from the floor to the target: 60 + 20 = 80.
        assert_eq!(share_of(yearly_pay(Some(125_000), None), Some(150_000)), 80);
        // At or above the target: full.
        assert_eq!(
            share_of(yearly_pay(Some(150_000), None), Some(150_000)),
            100
        );
        // A third of the way: 60 + 40 x 1/3 = 73.33, rounded to 73.
        assert_eq!(share_of(yearly_pay(Some(116_666), None), Some(150_000)), 73);
    }

    #[test]
    fn hourly_and_monthly_pay_become_yearly_and_range_middles_count() {
        let job = job("Engineer", None);
        let hourly = Pay {
            min: Some(50),
            max: Some(60),
            currency: Some("USD".into()),
            period: PayPeriod::Hour,
            quote: "$50 to $60 an hour".into(),
        };
        // (50 + 60) x 2080 / 2 = 114,400, which is above the floor of 100,000.
        let (cfg, body) = comp_with(hourly, Some(114_400));
        let rubric = score(&cfg, &job, Some(&body), None);
        assert_eq!(share(&rubric, "comp"), 100);
        let monthly = Pay {
            min: Some(8_000),
            max: None,
            currency: Some("USD".into()),
            period: PayPeriod::Month,
            quote: "8,000 a month".into(),
        };
        let (cfg, body) = comp_with(monthly, None);
        // 8,000 a month is 96,000 a year: the top is below the floor, so 0.
        assert_eq!(share(&score(&cfg, &job, Some(&body), None), "comp"), 0);
    }

    #[test]
    fn unstated_pay_another_currency_and_no_floor_take_the_unstated_credit_and_a_flag() {
        let job = job("Engineer", Some("b"));
        let mut cfg = base();
        cfg.pay.unstated_credit = 60;
        let none = score(&cfg, &job, Some(&facts()), None);
        assert_eq!(share(&none, "comp"), 60);
        assert_eq!(points(&none, "comp"), 12);
        assert!(none.flags.contains(&COMP_UNSTATED.to_string()));

        let mut euro = yearly_pay(Some(200_000), None);
        euro.currency = Some("EUR".into());
        let (cfg, body) = comp_with(euro, None);
        let foreign = score(&cfg, &job, Some(&body), None);
        assert_eq!(share(&foreign, "comp"), 60);
        assert!(foreign.parts[3].reasons[0].contains("another currency"));

        let mut floorless = base();
        floorless.pay.floor = None;
        let no_floor = score(&floorless, &job, Some(&facts()), None);
        assert_eq!(share(&no_floor, "comp"), 60);

        let (cfg, body) = comp_with(
            Pay {
                period: PayPeriod::Unknown,
                ..yearly_pay(Some(200_000), None)
            },
            None,
        );
        assert_eq!(share(&score(&cfg, &job, Some(&body), None), "comp"), 60);
    }

    #[test]
    fn the_score_is_the_sum_of_the_parts_and_the_cap_only_lowers_it() {
        let cfg = base();
        let mut body = facts();
        body.signals = vec![
            signal(Signal::BuildsAutomation),
            signal(Signal::RunsProduction),
        ];
        let job = job("DevOps Engineer", Some("We build automation."));
        let uncapped = score(&cfg, &job, Some(&body), None);
        let sum: u32 = uncapped.parts.iter().map(|part| part.points).sum();
        assert_eq!(uncapped.raw_score, sum);
        assert_eq!(uncapped.score, sum);
        assert!(uncapped.score <= 100);

        let capped = score(&cfg, &job, Some(&body), Some(50));
        assert_eq!(capped.raw_score, sum, "the sum is kept before the cap");
        assert_eq!(capped.cap, Some(50));
        assert_eq!(capped.score, sum.min(50));
        let high_cap = score(&cfg, &job, Some(&body), Some(100));
        assert_eq!(high_cap.score, sum);
    }

    #[test]
    fn the_result_does_not_depend_on_the_order_of_the_facts() {
        let cfg = with_skills(json!({}), skills());
        let posting = "Kubernetes and Terraform. Go too. Rust is a learning goal.";
        let mut one = facts();
        one.must_have_skills = vec![quoted("Kubernetes"), quoted("Go"), quoted("Terraform")];
        one.signals = vec![signal(Signal::Mentorship), signal(Signal::BuildsAutomation)];
        let mut two = one.clone();
        two.must_have_skills.reverse();
        two.signals.reverse();
        let a = score(
            &cfg,
            &job("DevOps Engineer", Some(posting)),
            Some(&one),
            Some(50),
        );
        let b = score(
            &cfg,
            &job("DevOps Engineer", Some(posting)),
            Some(&two),
            Some(50),
        );
        assert_eq!(a, b);
    }

    #[test]
    fn every_part_says_why_and_the_parts_are_in_order() {
        let rubric = score(&base(), &job("DevOps Engineer", None), None, None);
        let ids: Vec<&str> = rubric.parts.iter().map(|part| part.id).collect();
        assert_eq!(ids, ["stack", "scope", "growth", "comp"]);
        assert!(rubric.parts.iter().all(|part| !part.reasons.is_empty()));
        let max: Vec<u32> = rubric.parts.iter().map(|part| part.max).collect();
        assert_eq!(max, [35, 25, 20, 20]);
        assert_eq!(rubric.parts.iter().map(|part| part.max).sum::<u32>(), 100);
    }
}
