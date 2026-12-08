//! The seven hard gates (fit engine spec, section 4), in the spec's order. Gates run
//! before scoring. Each rule that fires is a hit with its effect (drop, stretch
//! or flag), its rule id, a reason built by code and, where one exists, the
//! quote behind it. The primary rule is the first drop in table order, or else
//! the first stretch. Unknown never drops: a gate that can't read its input
//! passes, with a flag. Nothing here reads a clock, the database or a model.

use serde::Serialize;

use crate::{
    ai::{AuthKind, ExtractedJobFacts, Signal, WorkMode},
    discovery::years,
    fit::{
        config::EngineConfig,
        settings::{CoreTitles, Tier, UnknownMode},
    },
    targets::classify::{self, Families},
};

/// Rule ids, as they are stored and counted. The table's order is the order below.
pub const AUTH_NO_SPONSORSHIP: &str = "auth_no_sponsorship";
pub const AUTH_ACTIVE_CLEARANCE: &str = "auth_active_clearance";
pub const LOCATION_REMOTE_OFF: &str = "location_remote_off";
pub const LOCATION_OUTSIDE_AREA: &str = "location_outside_area";
pub const LEVEL_TITLE: &str = "level_title";
pub const LEVEL_YEARS: &str = "level_years";

/// Flags: a hit that passes the job and says what could not be confirmed.
pub const FLAG_LOCATION_UNCONFIRMED: &str = "location_unconfirmed";
pub const FLAG_LEVEL_YEARS_UNCHECKED: &str = "level_years_unchecked";
pub const FLAG_CITIZENSHIP: &str = "auth_citizenship_required";
pub const FLAG_WORK_AUTHORIZATION: &str = "auth_work_authorization_required";
pub const FLAG_CLEARANCE_OBTAINABLE: &str = "auth_clearance_obtainable";

/// The rule id of a dealbreaker in the targets file.
pub fn dealbreaker_rule(id: &str) -> String {
    format!("dealbreaker:{id}")
}

/// The job as the gates read it. `description` is the stored posting text, or
/// `None` when there is none, and the gates then read the title and header only.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JobInputs<'a> {
    pub title: &'a str,
    /// The header location of the source.
    pub location: Option<&'a str>,
    /// The source's `workplace_type`: `remote`, `hybrid` or `onsite`.
    pub workplace_type: Option<&'a str>,
    pub description: Option<&'a str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Effect {
    Drop,
    Stretch,
    Flag,
}

/// One rule that fired.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GateHit {
    pub rule: String,
    pub effect: Effect,
    /// The rule id, a colon, then the detail. The detail is built by code.
    pub reason: String,
    /// The posting's quote behind the hit, when a fact supplied one.
    pub quote: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Pass,
    Stretch,
    Drop,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GateOutcome {
    pub verdict: Verdict,
    /// The drop that decides a drop, else the stretch that decides a stretch.
    pub primary: Option<String>,
    /// Every rule that fired, drops and stretches first in table order, then flags.
    pub hits: Vec<GateHit>,
    /// The sorted rule ids of the flags.
    pub flags: Vec<String>,
    /// The work mode the gates used.
    pub work_mode: WorkMode,
    /// The cap a stretch puts on the score. Set only for a stretch.
    pub stretch_cap: Option<u32>,
}

/// Runs the seven gates on one job. `facts` is `None` when the job has no
/// verified facts, for example because it has no description.
pub fn evaluate(
    config: &EngineConfig,
    job: &JobInputs<'_>,
    facts: Option<&ExtractedJobFacts>,
) -> GateOutcome {
    let families = config.families();
    let (mode, mode_quote) = work_mode(job, facts);
    let mut hits = Vec::new();
    auth_gates(config, facts, &mut hits);
    location_gates(config, job, facts, mode, mode_quote.as_deref(), &mut hits);
    dealbreaker_gates(config, job, facts, &families, &mut hits);
    level_gates(config, job, facts, &mut hits);
    outcome(config, mode, hits)
}

/// The signal name the settings use for a fact's kind.
pub fn signal_name(signal: Signal) -> &'static str {
    match signal {
        Signal::BuildsAutomation => "builds_automation",
        Signal::RunsProduction => "runs_production",
        Signal::OnCall => "on_call",
        Signal::SetsTechnicalDirection => "sets_technical_direction",
        Signal::LeadsPeople => "leads_people",
        Signal::EndUserSupport => "end_user_support",
        Signal::HardwareDesign => "hardware_design",
        Signal::PhysicalWork => "physical_work",
        Signal::Mentorship => "mentorship",
        Signal::LearningBudget => "learning_budget",
        Signal::EarlyCareerWelcome => "early_career_welcome",
        Signal::TakeHome => "take_home",
    }
}

fn hit(rule: &str, effect: Effect, detail: &str, quote: Option<&str>) -> GateHit {
    GateHit {
        rule: rule.to_string(),
        effect,
        reason: format!("{rule}: {detail}"),
        quote: quote.map(str::to_string),
    }
}

fn words_joined(text: &str) -> String {
    classify::words(text).join(" ")
}

/// The work mode: the quoted fact first, then the source's `workplace_type`,
/// then the word "remote" in the header location, else unknown.
fn work_mode(job: &JobInputs<'_>, facts: Option<&ExtractedJobFacts>) -> (WorkMode, Option<String>) {
    if let Some(stated) = facts
        .and_then(|facts| facts.work_mode.as_ref())
        .filter(|stated| stated.value != WorkMode::Unknown)
    {
        return (stated.value, Some(stated.quote.clone()));
    }
    let from_source = job
        .workplace_type
        .and_then(|kind| match words_joined(kind).as_str() {
            "remote" => Some(WorkMode::Remote),
            "hybrid" => Some(WorkMode::Hybrid),
            "onsite" | "on site" => Some(WorkMode::Onsite),
            _ => None,
        });
    if let Some(mode) = from_source {
        return (mode, None);
    }
    if job
        .location
        .is_some_and(|place| classify::words(place).iter().any(|word| word == "remote"))
    {
        return (WorkMode::Remote, None);
    }
    (WorkMode::Unknown, None)
}

fn mode_word(mode: WorkMode) -> &'static str {
    match mode {
        WorkMode::Remote => "remote",
        WorkMode::Hybrid => "hybrid",
        WorkMode::Onsite => "onsite",
        WorkMode::Unknown => "unknown",
    }
}

/// Rules 1 and 2, and the authorization flags (which never drop).
fn auth_gates(config: &EngineConfig, facts: Option<&ExtractedJobFacts>, hits: &mut Vec<GateHit>) {
    let Some(facts) = facts else { return };
    // The lowest quote of a kind, so the order of the facts can't pick the quote.
    let first = |kind: AuthKind| {
        facts
            .authorization
            .iter()
            .filter(|fact| fact.kind == kind)
            .min_by(|a, b| a.quote.cmp(&b.quote))
    };

    // 1. The candidate needs sponsorship and the posting refuses it.
    if config.needs_sponsorship {
        if let Some(fact) = first(AuthKind::NoSponsorship) {
            hits.push(hit(
                AUTH_NO_SPONSORSHIP,
                Effect::Drop,
                "the posting refuses sponsorship and the candidate needs it",
                Some(fact.quote.as_str()),
            ));
        }
    }

    // 2. An active clearance. The setting can turn the drop into a flag.
    if let Some(fact) = first(AuthKind::ClearanceActive) {
        let (effect, detail) = if config.authorization.drop_active_clearance {
            (Effect::Drop, "the posting requires an active clearance")
        } else {
            (
                Effect::Flag,
                "the posting requires an active clearance, and the setting flags it",
            )
        };
        hits.push(hit(
            AUTH_ACTIVE_CLEARANCE,
            effect,
            detail,
            Some(fact.quote.as_str()),
        ));
    }
    for (kind, rule) in [
        (AuthKind::CitizenshipRequired, FLAG_CITIZENSHIP),
        (AuthKind::WorkAuthorizationRequired, FLAG_WORK_AUTHORIZATION),
        (AuthKind::ClearanceObtainable, FLAG_CLEARANCE_OBTAINABLE),
    ] {
        if let Some(fact) = first(kind) {
            hits.push(hit(
                rule,
                Effect::Flag,
                "the posting states a requirement that is only flagged",
                Some(fact.quote.as_str()),
            ));
        }
    }
}

/// Rules 3 and 4. A job is never dropped for a place it doesn't state.
fn location_gates(
    config: &EngineConfig,
    job: &JobInputs<'_>,
    facts: Option<&ExtractedJobFacts>,
    mode: WorkMode,
    mode_quote: Option<&str>,
    hits: &mut Vec<GateHit>,
) {
    // 3. Remote, when remote jobs are off.
    if mode == WorkMode::Remote {
        if !config.location.remote_anywhere {
            hits.push(hit(
                LOCATION_REMOTE_OFF,
                Effect::Drop,
                "the job is remote, and remote jobs are off in the fit settings",
                mode_quote,
            ));
        }
        return;
    }

    // 4. Onsite or hybrid, with every stated place outside the area. The
    //    stated places are the quoted ones and the header's.
    let quoted = facts.map_or(&[][..], |facts| facts.locations.as_slice());
    let places: Vec<&str> = quoted
        .iter()
        .map(|place| place.value.as_str())
        .chain(job.location)
        .filter(|place| !classify::words(place).is_empty())
        .collect();
    let areas = classify::place_names(config.area.iter().map(String::as_str));
    let flag_unconfirmed =
        |detail: &str| hit(FLAG_LOCATION_UNCONFIRMED, Effect::Flag, detail, None);

    // With no area set, the location gate is off: it neither drops nor flags.
    if areas.is_empty() {
        return;
    }
    if places.is_empty() {
        hits.push(flag_unconfirmed("no place is stated"));
        return;
    }
    if places.iter().any(|place| classify::in_place(place, &areas)) {
        if mode == WorkMode::Unknown {
            hits.push(flag_unconfirmed(
                "the work mode is not stated, and a stated place is in the area",
            ));
        }
        return;
    }
    match (mode, config.location.unknown_mode) {
        (WorkMode::Unknown, UnknownMode::Flag) => hits.push(flag_unconfirmed(
            "the work mode is not stated, and every stated place is outside the area",
        )),
        _ => hits.push(hit(
            LOCATION_OUTSIDE_AREA,
            Effect::Drop,
            &format!(
                "{} work, and no stated place is in the area",
                mode_word(mode)
            ),
            // The lowest place and quote, so the order of the locations can't pick the quote.
            quoted
                .iter()
                .min_by(|a, b| {
                    (a.value.as_str(), a.quote.as_str()).cmp(&(b.value.as_str(), b.quote.as_str()))
                })
                .map(|place| place.quote.as_str()),
        )),
    }
}

/// Rule 5: the dealbreakers, in file order. A rule needs its title part (if it
/// has one) and its signal part (if it has one) to match.
fn dealbreaker_gates(
    config: &EngineConfig,
    job: &JobInputs<'_>,
    facts: Option<&ExtractedJobFacts>,
    families: &Families,
    hits: &mut Vec<GateHit>,
) {
    let title = classify::words(job.title);
    let core_title = families
        .family_of(job.title)
        .is_some_and(|family| family.tier == Some(Tier::Core));
    for rule in &config.dealbreakers {
        let title_any = classify::phrases(&rule.title_any);
        // A rule with neither a title nor a signal would match every job.
        if title_any.is_empty() && rule.signals.is_empty() {
            continue;
        }
        let title_unless = classify::phrases(&rule.title_unless);
        let title_ok = (title_any.is_empty() || classify::has_any(&title, &title_any))
            && !classify::has_any(&title, &title_unless);
        if !title_ok {
            continue;
        }
        let rule_id = dealbreaker_rule(&rule.id);
        if rule.signals.is_empty() {
            hits.push(hit(
                &rule_id,
                Effect::Drop,
                &format!("{}: the title matches", rule.label),
                None,
            ));
            continue;
        }
        let cues = classify::phrases(&rule.signal_cues);
        let matched = facts.and_then(|facts| {
            // The lowest kind and quote that match, so the order of the signals can't pick the quote.
            facts
                .signals
                .iter()
                .filter(|signal| {
                    rule.signals
                        .iter()
                        .any(|name| name.as_str() == signal_name(signal.kind))
                        && (cues.is_empty()
                            || classify::has_any(&classify::words(&signal.quote), &cues))
                })
                .min_by(|a, b| {
                    (signal_name(a.kind), a.quote.as_str())
                        .cmp(&(signal_name(b.kind), b.quote.as_str()))
                })
        });
        let Some(signal) = matched else { continue };
        let flagged = core_title && rule.core_titles == CoreTitles::Flag;
        let detail = if flagged {
            format!(
                "{}: the title and a {} signal match, on a core title (flagged)",
                rule.label,
                signal_name(signal.kind)
            )
        } else {
            format!(
                "{}: the title and a {} signal match",
                rule.label,
                signal_name(signal.kind)
            )
        };
        let effect = if flagged { Effect::Flag } else { Effect::Drop };
        hits.push(hit(&rule_id, effect, &detail, Some(signal.quote.as_str())));
    }
}

/// Rules 6 and 7: a stretch, never a drop.
fn level_gates(
    config: &EngineConfig,
    job: &JobInputs<'_>,
    facts: Option<&ExtractedJobFacts>,
    hits: &mut Vec<GateHit>,
) {
    // 6. The title names a level the candidate doesn't keep.
    let excluded = classify::phrases(&config.level.excluded_levels);
    if classify::has_any(&classify::words(job.title), &excluded) {
        hits.push(hit(
            LEVEL_TITLE,
            Effect::Stretch,
            "the title has an excluded level word",
            None,
        ));
    } else if classify::level_of(job.title).is_some_and(|level| level > config.level.max_level) {
        hits.push(hit(
            LEVEL_TITLE,
            Effect::Stretch,
            "the title names a level above the highest kept",
            None,
        ));
    }

    // 7. The years asked for are above the candidate's, plus the tolerance.
    let Some(candidate) = config.candidate_years else {
        hits.push(hit(
            FLAG_LEVEL_YEARS_UNCHECKED,
            Effect::Flag,
            "no years of experience are set, so the years rule is off",
            None,
        ));
        return;
    };
    let (asked, quote) = match job.description.and_then(years::stated) {
        Some(years) => (Some(years), None),
        None => model_years(facts),
    };
    let Some(asked) = asked else { return };
    let tolerance = config.level.years_tolerance;
    let limit = candidate + i64::from(tolerance) * 100;
    if i64::from(asked) * 100 > limit {
        hits.push(hit(
            LEVEL_YEARS,
            Effect::Stretch,
            &format!(
                "the posting asks for {asked} years; the candidate has {} plus {tolerance} tolerance",
                tenths(candidate)
            ),
            quote,
        ));
    }
}

/// The model's years, used only when the posting text states none. Its quote
/// must itself state the same number, so a preferred line never counts.
fn model_years(facts: Option<&ExtractedJobFacts>) -> (Option<u32>, Option<&str>) {
    let Some(stated) = facts.and_then(|facts| facts.min_years_exp.as_ref()) else {
        return (None, None);
    };
    let Ok(years) = u32::try_from(stated.value) else {
        return (None, None);
    };
    if years::stated(&stated.quote) == Some(years) {
        (Some(years), Some(stated.quote.as_str()))
    } else {
        (None, None)
    }
}

/// Hundredths as `N.NN`, for a reason.
fn tenths(hundredths: i64) -> String {
    format!("{}.{:02}", hundredths / 100, (hundredths % 100).abs())
}

fn outcome(config: &EngineConfig, mode: WorkMode, hits: Vec<GateHit>) -> GateOutcome {
    let drop = hits.iter().any(|hit| hit.effect == Effect::Drop);
    let stretch = hits.iter().any(|hit| hit.effect == Effect::Stretch);
    let verdict = if drop {
        Verdict::Drop
    } else if stretch {
        Verdict::Stretch
    } else {
        Verdict::Pass
    };
    let primary = hits
        .iter()
        .find(|hit| hit.effect == Effect::Drop)
        .or_else(|| hits.iter().find(|hit| hit.effect == Effect::Stretch))
        .map(|hit| hit.rule.clone());
    let mut flags: Vec<String> = hits
        .iter()
        .filter(|hit| hit.effect == Effect::Flag)
        .map(|hit| hit.rule.clone())
        .collect();
    flags.sort();
    flags.dedup();
    GateOutcome {
        verdict,
        primary,
        stretch_cap: (verdict == Verdict::Stretch).then_some(config.stretch_cap),
        hits,
        flags,
        work_mode: mode,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::{
        ai::{KindQuoted, Pay, PayPeriod, Quoted},
        fit::settings::SIGNALS,
        profile::TargetingConfig,
    };

    fn config(value: Value) -> EngineConfig {
        let targeting: TargetingConfig = serde_json::from_value(value).unwrap();
        EngineConfig::build(&targeting, None)
    }

    /// A candidate with 3 years, an area of two invented towns, and the defaults.
    fn base() -> EngineConfig {
        config(json!({
            "candidate": { "years_of_experience": 3.0, "needs_sponsorship": false },
            "location_policy": { "metro_hybrid_or_onsite": ["Springfield", "Shelbyville"] },
        }))
    }

    fn job<'a>(
        title: &'a str,
        location: Option<&'a str>,
        workplace: Option<&'a str>,
        description: Option<&'a str>,
    ) -> JobInputs<'a> {
        JobInputs {
            title,
            location,
            workplace_type: workplace,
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

    fn quoted_location(value: &str) -> Quoted<String> {
        Quoted {
            value: value.into(),
            quote: format!("Based in {value}"),
        }
    }

    fn authorization(kind: AuthKind, quote: &str) -> KindQuoted<AuthKind> {
        KindQuoted {
            kind,
            quote: quote.into(),
        }
    }

    fn signal(kind: Signal, quote: &str) -> KindQuoted<Signal> {
        KindQuoted {
            kind,
            quote: quote.into(),
        }
    }

    /// A DevOps Engineer posting whose body is `body`.
    fn devops_with(body: &str) -> JobInputs<'_> {
        job("DevOps Engineer", None, None, Some(body))
    }

    /// The hit for one rule. Panics when the rule didn't fire.
    fn hit_for<'a>(outcome: &'a GateOutcome, rule: &str) -> &'a GateHit {
        outcome
            .hits
            .iter()
            .find(|hit| hit.rule == rule)
            .unwrap_or_else(|| panic!("{rule} did not fire: {:?}", outcome.hits))
    }

    fn has_flag(outcome: &GateOutcome, rule: &str) -> bool {
        outcome.flags.iter().any(|flag| flag == rule)
    }

    fn rules(outcome: &GateOutcome) -> Vec<(&str, Effect)> {
        outcome
            .hits
            .iter()
            .map(|hit| (hit.rule.as_str(), hit.effect))
            .collect()
    }

    #[test]
    fn a_job_with_nothing_stated_passes_under_the_defaults() {
        let outcome = evaluate(&base(), &job("DevOps Engineer", None, None, None), None);
        assert_eq!(outcome.verdict, Verdict::Pass);
        assert_eq!(outcome.primary, None);
        // Unknown mode with no place stated: passes, flagged. Nothing else fires.
        assert_eq!(outcome.flags, [FLAG_LOCATION_UNCONFIRMED]);
        assert_eq!(outcome.hits.len(), 1);
        assert_eq!(outcome.work_mode, WorkMode::Unknown);
        assert_eq!(outcome.stretch_cap, None);
    }

    #[test]
    fn every_signal_name_is_a_setting_name() {
        for kind in [
            Signal::BuildsAutomation,
            Signal::RunsProduction,
            Signal::OnCall,
            Signal::SetsTechnicalDirection,
            Signal::LeadsPeople,
            Signal::EndUserSupport,
            Signal::HardwareDesign,
            Signal::PhysicalWork,
            Signal::Mentorship,
            Signal::LearningBudget,
            Signal::EarlyCareerWelcome,
            Signal::TakeHome,
        ] {
            assert!(SIGNALS.contains(&signal_name(kind)), "{kind:?}");
        }
    }

    #[test]
    fn rule_1_drops_a_refusal_only_for_a_candidate_who_needs_sponsorship() {
        let mut refusing = facts();
        refusing.authorization = vec![authorization(
            AuthKind::NoSponsorship,
            "we cannot sponsor visas",
        )];
        let text = job("DevOps Engineer", None, None, Some("body"));
        let mut needs = base();
        needs.needs_sponsorship = true;
        let drop = evaluate(&needs, &text, Some(&refusing));
        assert_eq!(drop.verdict, Verdict::Drop);
        assert_eq!(drop.primary.as_deref(), Some(AUTH_NO_SPONSORSHIP));
        assert_eq!(
            hit_for(&drop, AUTH_NO_SPONSORSHIP).quote.as_deref(),
            Some("we cannot sponsor visas")
        );
        assert!(hit_for(&drop, AUTH_NO_SPONSORSHIP)
            .reason
            .starts_with("auth_no_sponsorship: "));
        // The same posting passes for a candidate who doesn't need sponsorship.
        let pass = evaluate(&base(), &text, Some(&refusing));
        assert_eq!(pass.verdict, Verdict::Pass);
        assert!(pass.hits.iter().all(|hit| hit.effect == Effect::Flag));
    }

    #[test]
    fn rule_2_drops_an_active_clearance_unless_the_setting_flags_it() {
        let mut cleared = facts();
        cleared.authorization = vec![authorization(
            AuthKind::ClearanceActive,
            "an active clearance is required",
        )];
        let text = job("DevOps Engineer", None, None, Some("body"));
        let drop = evaluate(&base(), &text, Some(&cleared));
        assert_eq!(drop.primary.as_deref(), Some(AUTH_ACTIVE_CLEARANCE));
        assert_eq!(drop.verdict, Verdict::Drop);

        let flag_only = config(json!({
            "fit": { "authorization": { "drop_active_clearance": false } }
        }));
        let flagged = evaluate(&flag_only, &text, Some(&cleared));
        assert_eq!(flagged.verdict, Verdict::Pass);
        assert!(has_flag(&flagged, AUTH_ACTIVE_CLEARANCE));
    }

    #[test]
    fn citizenship_obtainable_clearance_and_work_authorization_only_flag() {
        let mut lines = facts();
        lines.authorization = vec![
            authorization(AuthKind::CitizenshipRequired, "must be a citizen"),
            authorization(
                AuthKind::WorkAuthorizationRequired,
                "work authorization needed",
            ),
            authorization(AuthKind::ClearanceObtainable, "able to obtain a clearance"),
        ];
        let outcome = evaluate(
            &base(),
            &job("DevOps Engineer", None, None, Some("body")),
            Some(&lines),
        );
        assert_eq!(outcome.verdict, Verdict::Pass);
        for rule in [
            FLAG_CITIZENSHIP,
            FLAG_CLEARANCE_OBTAINABLE,
            FLAG_WORK_AUTHORIZATION,
        ] {
            assert!(has_flag(&outcome, rule), "{rule}");
        }
    }

    #[test]
    fn rule_3_drops_remote_only_when_remote_anywhere_is_off() {
        let remote = job("DevOps Engineer", Some("Remote (US)"), None, Some("body"));
        assert_eq!(evaluate(&base(), &remote, None).verdict, Verdict::Pass);
        let off = config(json!({ "fit": { "location": { "remote_anywhere": false } } }));
        let outcome = evaluate(&off, &remote, None);
        assert_eq!(outcome.work_mode, WorkMode::Remote);
        assert_eq!(outcome.primary.as_deref(), Some(LOCATION_REMOTE_OFF));
        assert_eq!(outcome.verdict, Verdict::Drop);
        // A remote mode from the posting's own fact wins over the header.
        let mut stated = facts();
        stated.work_mode = Some(Quoted {
            value: WorkMode::Remote,
            quote: "fully remote".into(),
        });
        let quoted = evaluate(
            &off,
            &job("DevOps Engineer", None, Some("onsite"), Some("b")),
            Some(&stated),
        );
        assert_eq!(quoted.primary.as_deref(), Some(LOCATION_REMOTE_OFF));
        assert_eq!(
            hit_for(&quoted, LOCATION_REMOTE_OFF).quote.as_deref(),
            Some("fully remote")
        );
    }

    #[test]
    fn rule_4_drops_onsite_or_hybrid_work_with_no_stated_place_in_the_area() {
        let onsite = job(
            "DevOps Engineer",
            Some("Ogdenville"),
            Some("onsite"),
            Some("b"),
        );
        let outcome = evaluate(&base(), &onsite, None);
        assert_eq!(outcome.verdict, Verdict::Drop);
        assert_eq!(outcome.primary.as_deref(), Some(LOCATION_OUTSIDE_AREA));
        assert!(outcome.hits[0].reason.contains("onsite work"));
        // A whole-word match: a metro name doesn't cover a town it contains.
        let near = job(
            "DevOps Engineer",
            Some("Springfieldish"),
            Some("hybrid"),
            Some("b"),
        );
        assert_eq!(evaluate(&base(), &near, None).verdict, Verdict::Drop);
        // In the area, it passes.
        let inside = job(
            "DevOps Engineer",
            Some("Springfield, XX"),
            Some("hybrid"),
            Some("b"),
        );
        assert_eq!(evaluate(&base(), &inside, None).verdict, Verdict::Pass);
    }

    #[test]
    fn several_stated_places_pass_when_any_one_is_in_the_area() {
        let mut places = facts();
        places.locations = vec![
            quoted_location("Ogdenville"),
            quoted_location("Shelbyville, XX"),
        ];
        let outcome = evaluate(
            &base(),
            &job(
                "DevOps Engineer",
                Some("Capital City"),
                Some("onsite"),
                Some("b"),
            ),
            Some(&places),
        );
        assert_eq!(outcome.verdict, Verdict::Pass);
        assert!(outcome.hits.is_empty());
        // None of the three is in the area: the drop quotes the lowest place, so the
        // order of the list can't change the quote.
        let mut outside = facts();
        outside.locations = vec![
            quoted_location("Ogdenville"),
            quoted_location("Capital City"),
        ];
        let dropped = evaluate(
            &base(),
            &job(
                "DevOps Engineer",
                Some("North Haverbrook"),
                Some("onsite"),
                Some("b"),
            ),
            Some(&outside),
        );
        assert_eq!(dropped.primary.as_deref(), Some(LOCATION_OUTSIDE_AREA));
        assert_eq!(
            hit_for(&dropped, LOCATION_OUTSIDE_AREA).quote.as_deref(),
            Some("Based in Capital City")
        );
        outside.locations.reverse();
        let reversed = evaluate(
            &base(),
            &job(
                "DevOps Engineer",
                Some("North Haverbrook"),
                Some("onsite"),
                Some("b"),
            ),
            Some(&outside),
        );
        assert_eq!(reversed, dropped);
    }

    #[test]
    fn unknown_mode_flags_by_default_and_drops_when_the_setting_says_so() {
        let outside = job("DevOps Engineer", Some("Ogdenville"), None, Some("b"));
        let flagged = evaluate(&base(), &outside, None);
        assert_eq!(flagged.verdict, Verdict::Pass);
        assert!(has_flag(&flagged, FLAG_LOCATION_UNCONFIRMED));
        assert_eq!(flagged.work_mode, WorkMode::Unknown);

        let strict = config(json!({
            "location_policy": { "metro_hybrid_or_onsite": ["Springfield"] },
            "fit": { "location": { "unknown_mode": "drop_outside" } }
        }));
        let dropped = evaluate(&strict, &outside, None);
        assert_eq!(dropped.verdict, Verdict::Drop);
        assert_eq!(dropped.primary.as_deref(), Some(LOCATION_OUTSIDE_AREA));
        // An unknown mode with a place in the area still passes, flagged.
        let inside = job("DevOps Engineer", Some("Springfield"), None, Some("b"));
        let inside_outcome = evaluate(&strict, &inside, None);
        assert_eq!(inside_outcome.verdict, Verdict::Pass);
        assert!(has_flag(&inside_outcome, FLAG_LOCATION_UNCONFIRMED));
    }

    #[test]
    fn no_stated_place_passes_with_a_flag_and_no_area_drops_nothing() {
        let no_place = job("DevOps Engineer", None, Some("onsite"), Some("b"));
        let outcome = evaluate(&base(), &no_place, None);
        assert_eq!(outcome.verdict, Verdict::Pass);
        assert!(has_flag(&outcome, FLAG_LOCATION_UNCONFIRMED));

        let no_area = config(json!({}));
        let far = job(
            "DevOps Engineer",
            Some("Ogdenville"),
            Some("onsite"),
            Some("b"),
        );
        let open = evaluate(&no_area, &far, None);
        assert_eq!(open.verdict, Verdict::Pass);
        assert!(
            open.hits
                .iter()
                .all(|hit| !hit.rule.starts_with("location")),
            "no area set: the location gate is off: {:?}",
            open.hits
        );
    }

    #[test]
    fn rule_5_matches_the_title_and_a_quoted_signal() {
        let hardware = config(json!({
            "fit": { "dealbreakers": [{
                "id": "hardware_physical", "label": "Hardware role",
                "title_any": ["hardware engineer", "field technician"],
                "title_unless": ["software"],
                "signals": ["hardware_design", "physical_work"],
                "signal_cues": ["pcb", "solder", "lift"]
            }] }
        }));
        let mut body = facts();
        body.signals = vec![signal(Signal::HardwareDesign, "design PCB layouts")];
        let title = job("Hardware Engineer", None, None, Some("b"));
        let drop = evaluate(&hardware, &title, Some(&body));
        assert_eq!(
            drop.primary.as_deref(),
            Some("dealbreaker:hardware_physical")
        );
        assert_eq!(drop.verdict, Verdict::Drop);
        assert_eq!(
            hit_for(&drop, "dealbreaker:hardware_physical")
                .quote
                .as_deref(),
            Some("design PCB layouts")
        );

        // No cue word in the quote: the signal part fails.
        let mut no_cue = facts();
        no_cue.signals = vec![signal(Signal::HardwareDesign, "design dashboards")];
        assert_eq!(
            evaluate(&hardware, &title, Some(&no_cue)).verdict,
            Verdict::Pass
        );
        // The title part fails: a software role stays.
        let software = job("Software Hardware Engineer", None, None, Some("b"));
        assert_eq!(
            evaluate(&hardware, &software, Some(&body)).verdict,
            Verdict::Pass
        );
        // No description, so no signal: the rule can't fire.
        assert_eq!(evaluate(&hardware, &title, None).verdict, Verdict::Pass);
    }

    #[test]
    fn a_core_title_with_a_signal_match_is_flagged_not_dropped() {
        let cfg = config(json!({
            "role_families": [{ "id": "hardware_ops", "tier": "core", "titles": ["hardware"] }],
            "fit": { "dealbreakers": [{
                "id": "hw", "label": "Hardware",
                "title_any": ["hardware engineer"],
                "signals": ["hardware_design"],
                "core_titles": "flag"
            }] }
        }));
        let mut body = facts();
        body.signals = vec![signal(Signal::HardwareDesign, "soldering boards")];
        let outcome = evaluate(
            &cfg,
            &job("Hardware Engineer", None, None, Some("b")),
            Some(&body),
        );
        assert_eq!(outcome.verdict, Verdict::Pass);
        assert!(has_flag(&outcome, "dealbreaker:hw"));
        // Not a core title (adjacent to nothing here): the same rule drops.
        let other = config(json!({
            "fit": { "dealbreakers": [{
                "id": "hw", "label": "Hardware",
                "title_any": ["hardware engineer"],
                "signals": ["hardware_design"],
                "core_titles": "flag"
            }] }
        }));
        assert_eq!(
            evaluate(
                &other,
                &job("Hardware Engineer", None, None, Some("b")),
                Some(&body)
            )
            .verdict,
            Verdict::Drop
        );
    }

    #[test]
    fn a_title_only_rule_drops_and_an_unless_word_keeps_the_job() {
        let cfg = config(json!({
            "fit": { "dealbreakers": [{
                "id": "field", "label": "Field work",
                "title_any": ["field technician"], "title_unless": ["remote"]
            }] }
        }));
        let drop = evaluate(&cfg, &job("Field Technician", None, None, None), None);
        assert_eq!(drop.primary.as_deref(), Some("dealbreaker:field"));
        assert_eq!(
            evaluate(
                &cfg,
                &job("Remote Field Technician", None, None, None),
                None
            )
            .verdict,
            Verdict::Pass
        );
    }

    #[test]
    fn dealbreakers_keep_file_order_for_the_primary_rule() {
        let cfg = config(json!({
            "fit": { "dealbreakers": [
                { "id": "second", "label": "B", "title_any": ["engineer"] },
                { "id": "first", "label": "A", "title_any": ["engineer"] }
            ] }
        }));
        let outcome = evaluate(&cfg, &job("DevOps Engineer", None, None, None), None);
        assert_eq!(outcome.primary.as_deref(), Some("dealbreaker:second"));
        let kept = outcome
            .hits
            .iter()
            .filter(|hit| hit.rule.starts_with("dealbreaker:"))
            .count();
        assert_eq!(kept, 2, "every match is kept");
    }

    #[test]
    fn rule_6_stretches_an_excluded_or_too_high_level_and_caps_the_score() {
        let cfg = config(json!({ "fit": { "stretch_cap": 40 } }));
        for title in [
            "Senior DevOps Engineer",
            "Platform Engineer III",
            "Manager, SRE",
        ] {
            let outcome = evaluate(&cfg, &job(title, None, None, None), None);
            assert_eq!(outcome.verdict, Verdict::Stretch, "{title}");
            assert_eq!(outcome.primary.as_deref(), Some(LEVEL_TITLE), "{title}");
            assert_eq!(outcome.stretch_cap, Some(40), "{title}");
        }
        for title in ["DevOps Engineer II", "Junior SRE", "DevOps Engineer II/III"] {
            assert_eq!(
                evaluate(&cfg, &job(title, None, None, None), None).verdict,
                Verdict::Pass,
                "{title}"
            );
        }
    }

    #[test]
    fn rule_7_stretches_stated_years_above_the_candidate_plus_tolerance() {
        // The candidate has 3 years, and the tolerance is 1: 4 is the most kept.
        let asks_six = evaluate(
            &base(),
            &devops_with("Requires 6+ years of experience."),
            None,
        );
        assert_eq!(asks_six.verdict, Verdict::Stretch);
        assert_eq!(asks_six.primary.as_deref(), Some(LEVEL_YEARS));
        assert_eq!(asks_six.stretch_cap, Some(50));
        assert_eq!(
            evaluate(
                &base(),
                &devops_with("Requires 4+ years of experience."),
                None
            )
            .verdict,
            Verdict::Pass
        );
        // No candidate years: the rule is off and flagged.
        let no_years = config(json!({}));
        let unchecked = evaluate(
            &no_years,
            &devops_with("Requires 9+ years of experience."),
            None,
        );
        assert_eq!(unchecked.verdict, Verdict::Pass);
        assert!(has_flag(&unchecked, FLAG_LEVEL_YEARS_UNCHECKED));
    }

    #[test]
    fn the_model_years_count_only_when_the_posting_states_none_and_its_quote_states_them() {
        let mut model = facts();
        model.min_years_exp = Some(Quoted {
            value: 7,
            quote: "7+ years of experience".into(),
        });
        let silent = job("DevOps Engineer", None, None, Some("No years mentioned."));
        let outcome = evaluate(&base(), &silent, Some(&model));
        assert_eq!(outcome.primary.as_deref(), Some(LEVEL_YEARS));
        assert_eq!(
            hit_for(&outcome, LEVEL_YEARS).quote.as_deref(),
            Some("7+ years of experience")
        );

        // A quote that doesn't state the number is not used.
        model.min_years_exp = Some(Quoted {
            value: 7,
            quote: "a good team".into(),
        });
        assert_eq!(
            evaluate(&base(), &silent, Some(&model)).verdict,
            Verdict::Pass
        );
        // The posting's own figure wins over the model's.
        model.min_years_exp = Some(Quoted {
            value: 9,
            quote: "9+ years of experience".into(),
        });
        let stated = job(
            "DevOps Engineer",
            None,
            None,
            Some("Requires 2+ years of experience."),
        );
        assert_eq!(
            evaluate(&base(), &stated, Some(&model)).verdict,
            Verdict::Pass
        );
    }

    #[test]
    fn a_drop_outranks_a_stretch_and_the_primary_is_the_drop() {
        let mut cleared = facts();
        cleared.authorization = vec![authorization(
            AuthKind::ClearanceActive,
            "clearance required",
        )];
        let outcome = evaluate(
            &base(),
            &job(
                "Senior DevOps Engineer",
                Some("Ogdenville"),
                Some("onsite"),
                Some("Requires 9+ years of experience."),
            ),
            Some(&cleared),
        );
        assert_eq!(outcome.verdict, Verdict::Drop);
        assert_eq!(outcome.primary.as_deref(), Some(AUTH_ACTIVE_CLEARANCE));
        assert_eq!(outcome.stretch_cap, None, "a drop has no cap");
        assert_eq!(
            rules(&outcome),
            [
                (AUTH_ACTIVE_CLEARANCE, Effect::Drop),
                (LOCATION_OUTSIDE_AREA, Effect::Drop),
                (LEVEL_TITLE, Effect::Stretch),
                (LEVEL_YEARS, Effect::Stretch),
            ]
        );
    }

    #[test]
    fn the_hits_follow_the_table_order() {
        let cfg = config(json!({
            "candidate": { "years_of_experience": 1.0, "needs_sponsorship": true },
            "location_policy": { "metro_hybrid_or_onsite": ["Springfield"] },
            "fit": { "dealbreakers": [{ "id": "x", "label": "X", "title_any": ["devops"] }] }
        }));
        let mut body = facts();
        body.authorization = vec![authorization(AuthKind::NoSponsorship, "no visas")];
        body.work_mode = Some(Quoted {
            value: WorkMode::Onsite,
            quote: "onsite".into(),
        });
        let outcome = evaluate(
            &cfg,
            &job(
                "Senior DevOps Engineer",
                Some("Shelbyville"),
                None,
                Some("Requires 8 years of experience."),
            ),
            Some(&body),
        );
        let order: Vec<&str> = outcome.hits.iter().map(|hit| hit.rule.as_str()).collect();
        assert_eq!(
            order,
            [
                AUTH_NO_SPONSORSHIP,
                LOCATION_OUTSIDE_AREA,
                "dealbreaker:x",
                LEVEL_TITLE,
                LEVEL_YEARS
            ]
        );
        assert_eq!(outcome.primary.as_deref(), Some(AUTH_NO_SPONSORSHIP));
        assert_eq!(outcome.work_mode, WorkMode::Onsite);
    }

    #[test]
    fn pay_and_seniority_never_gate() {
        // The model's seniority label and pay are not gate inputs.
        let mut body = facts();
        body.pay = Some(Pay {
            min: Some(10),
            max: Some(20),
            currency: Some("USD".into()),
            period: PayPeriod::Hour,
            quote: "$10 to $20 an hour".into(),
        });
        let outcome = evaluate(
            &base(),
            &job("DevOps Engineer", None, None, Some("b")),
            Some(&body),
        );
        assert_eq!(outcome.verdict, Verdict::Pass);
    }
}
