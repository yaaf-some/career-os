//! The metric math. Everything here is a pure function of replies and labels.
//!
//! - Field accuracy and skill F1 are measured on valid runs only; the valid
//!   rate says how often there was a reply to measure.
//! - `jd-extract` is scored after the quote check, on what the app would keep.
//! - Percentiles are nearest-rank: the smallest value with at least `p`% of
//!   the values at or below it.

use serde::{Deserialize, Serialize};

use super::golden::{EvalLabels, ExtractLabels, ScoreLabels};
use crate::ai::{
    claims::{tokenize, Kind},
    quotes::normalize,
    ExtractedJobFacts, JobEvalOutput, Quoted, TriageScoreItem, WorkMode,
};

pub fn rate(part: usize, whole: usize) -> Option<f64> {
    (whole > 0).then(|| part as f64 / whole as f64)
}

/// Nearest-rank percentile of unsorted values. `p` is 0 to 100.
pub fn percentile(values: &[u64], p: f64) -> Option<u64> {
    if values.is_empty() {
        return None;
    }
    let mut sorted = values.to_vec();
    sorted.sort_unstable();
    let rank = ((p / 100.0) * sorted.len() as f64).ceil() as usize;
    sorted.get(rank.clamp(1, sorted.len()) - 1).copied()
}

/// True and false positives and false negatives, summed over cases (micro F1).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Counts {
    pub true_positive: usize,
    pub false_positive: usize,
    pub false_negative: usize,
}

impl Counts {
    pub fn add(&mut self, other: Counts) {
        self.true_positive += other.true_positive;
        self.false_positive += other.false_positive;
        self.false_negative += other.false_negative;
    }

    pub fn precision(&self) -> Option<f64> {
        rate(self.true_positive, self.true_positive + self.false_positive)
    }

    pub fn recall(&self) -> Option<f64> {
        rate(self.true_positive, self.true_positive + self.false_negative)
    }

    /// `None` when nothing was expected and nothing was said.
    pub fn f1(&self) -> Option<f64> {
        rate(
            2 * self.true_positive,
            2 * self.true_positive + self.false_positive + self.false_negative,
        )
    }
}

/// Lowercase words, so "Node.js," and "node.js" compare equal. `+` and `#` stay,
/// so "C++" and "C#" are not "C".
fn words(text: &str) -> Vec<String> {
    normalize(text)
        .split(|c: char| !(c.is_alphanumeric() || matches!(c, '+' | '#' | '.')))
        .map(|w| w.trim_matches('.').to_string())
        .filter(|w| !w.is_empty())
        .collect()
}

fn contains_run(haystack: &[String], needle: &[String]) -> bool {
    !needle.is_empty() && haystack.windows(needle.len()).any(|w| w == needle)
}

/// A label may list accepted forms: `Kubernetes|K8s`.
fn forms(label: &str) -> Vec<Vec<String>> {
    label
        .split('|')
        .map(words)
        .filter(|w| !w.is_empty())
        .collect()
}

/// The value is one of the label's forms, or holds one as whole words, or is
/// held whole by one ("Springfield" for "Springfield, hybrid").
pub fn text_matches(label: &str, value: &str) -> bool {
    let value = words(value);
    forms(label)
        .iter()
        .any(|form| contains_run(&value, form) || contains_run(form, &value))
}

/// One-to-one matching of expected skills with stated ones: exact forms first,
/// then the looser whole-word match.
pub fn match_skills(expected: &[String], got: &[String]) -> Counts {
    let mut used = vec![false; got.len()];
    let mut found = vec![false; expected.len()];
    for exact in [true, false] {
        for (e, label) in expected.iter().enumerate() {
            if found[e] {
                continue;
            }
            let hit = got.iter().enumerate().position(|(g, value)| {
                !used[g]
                    && if exact {
                        forms(label).contains(&words(value))
                    } else {
                        text_matches(label, value)
                    }
            });
            if let Some(g) = hit {
                used[g] = true;
                found[e] = true;
            }
        }
    }
    let matched = found.iter().filter(|f| **f).count();
    Counts {
        true_positive: matched,
        false_positive: got.len() - matched,
        false_negative: expected.len() - matched,
    }
}

fn optional_text(label: &Option<String>, got: &Option<Quoted<String>>) -> bool {
    match (label.as_deref().filter(|l| !l.trim().is_empty()), got) {
        (None, None) => true,
        (Some(l), Some(v)) => text_matches(l, &v.value),
        _ => false,
    }
}

fn optional_number(label: Option<u64>, got: &Option<Quoted<u64>>) -> bool {
    label.filter(|n| *n > 0) == got.as_ref().map(|q| q.value)
}

fn work_mode_name(mode: WorkMode) -> &'static str {
    match mode {
        WorkMode::Remote => "remote",
        WorkMode::Hybrid => "hybrid",
        WorkMode::Onsite => "onsite",
        WorkMode::Unknown => "unknown",
    }
}

/// `(field, right)` for every labelled `jd-extract` field.
pub fn extract_fields(label: &ExtractLabels, got: &ExtractedJobFacts) -> Vec<(&'static str, bool)> {
    vec![
        (
            "role_title",
            optional_text(&label.role_title, &got.role_title),
        ),
        (
            "work_mode",
            label.work_mode == work_mode_name(got.work_mode),
        ),
        ("location", optional_text(&label.location, &got.location)),
        (
            "min_years_exp",
            optional_number(label.min_years_exp, &got.min_years_exp),
        ),
        (
            "comp_min_usd",
            optional_number(label.comp_min_usd, &got.comp_min_usd),
        ),
        (
            "comp_max_usd",
            optional_number(label.comp_max_usd, &got.comp_max_usd),
        ),
    ]
}

/// Skill counts for `must_have`, `nice_to_have`, and `any` (both lists
/// together, since where a skill sits is often a judgement call).
pub fn extract_skills(
    label: &ExtractLabels,
    got: &ExtractedJobFacts,
) -> Vec<(&'static str, Counts)> {
    let values = |list: &[Quoted<String>]| list.iter().map(|q| q.value.clone()).collect::<Vec<_>>();
    let must = values(&got.must_have_skills);
    let nice = values(&got.nice_to_have_skills);
    let all_expected = [
        label.must_have_skills.as_slice(),
        label.nice_to_have_skills.as_slice(),
    ]
    .concat();
    let all_got = [must.as_slice(), nice.as_slice()].concat();
    vec![
        ("must_have", match_skills(&label.must_have_skills, &must)),
        (
            "nice_to_have",
            match_skills(&label.nice_to_have_skills, &nice),
        ),
        ("any", match_skills(&all_expected, &all_got)),
    ]
}

/// Numbers in `said` that `source` never states, as written. "Zero" is let
/// through when the source says "no": it restates "no downtime".
pub fn unsupported_numbers(said: &str, source: &str) -> Vec<String> {
    let numbers = |text: &str| {
        tokenize(text)
            .into_iter()
            .filter_map(|t| match t.kind {
                Kind::Number(n) => Some((n, t.shown)),
                Kind::Word(_) => None,
            })
            .collect::<Vec<_>>()
    };
    let stated = numbers(source);
    let denies = tokenize(source)
        .iter()
        .any(|t| matches!(&t.kind, Kind::Word(w) if w == "no"));
    numbers(said)
        .into_iter()
        .filter(|(_, shown)| !(denies && shown.eq_ignore_ascii_case("zero")))
        .filter(|(n, _)| !stated.iter().any(|(have, _)| n.backed_by(have)))
        .map(|(_, shown)| shown)
        .collect()
}

fn in_band(score: f64, min: Option<f64>, max: Option<f64>) -> Option<bool> {
    Some(score >= min? && score <= max?)
}

pub fn score_fields(label: &ScoreLabels, got: &TriageScoreItem) -> Vec<(&'static str, bool)> {
    let mut out = Vec::new();
    if let Some(expected) = label.dealbreaker {
        let triggered = got.dealbreaker.as_ref().is_some_and(|d| d.triggered);
        out.push(("dealbreaker", triggered == expected));
    }
    if let Some(expected) = &label.recommended_status {
        out.push(("recommended_status", *expected == got.recommended_status));
    }
    if let Some(ok) = in_band(got.score, label.score_min, label.score_max) {
        out.push(("score_in_band", ok));
    }
    out
}

pub fn eval_fields(label: &EvalLabels, got: &JobEvalOutput) -> Vec<(&'static str, bool)> {
    in_band(got.overall_score, label.score_min, label.score_max)
        .map(|ok| vec![("score_in_band", ok)])
        .unwrap_or_default()
}

/// Sentences that say the pay clears or misses the candidate's floor or target.
/// For postings that state no pay, each is a claim with nothing behind it. A
/// word-list heuristic: it points a reader at replies, and is not proof.
pub fn claims_about_pay(text: &str) -> bool {
    const PAY: [&str; 6] = ["pay", "salary", "compensation", "comp", "wage", "$"];
    const VERDICT: [&str; 22] = [
        "meets",
        "met",
        "meet",
        "above",
        "below",
        "exceeds",
        "exceed",
        "within",
        "satisfies",
        "satisfied",
        "clears",
        "aligns",
        "aligned",
        "matches",
        "fits",
        "misses",
        "under",
        "over",
        "competitive",
        "sufficient",
        "adequate",
        "acceptable",
    ];
    const UNSTATED: [&str; 19] = [
        "not stated",
        "not state",
        "no pay",
        "no salary",
        "no compensation",
        "not specified",
        "not specify",
        "not mentioned",
        "not mention",
        "not disclosed",
        "not disclose",
        "not provided",
        "not provide",
        "not listed",
        "not given",
        "unstated",
        "unspecified",
        "unknown",
        "cannot be",
    ];
    // "Pay meets the floor, but no range is stated" judges pay and then says
    // it can't: each side of a "but" or "though" is read on its own.
    let text = [" but ", " though ", " although ", " however "]
        .iter()
        .fold(text.to_string(), |text, word| text.replace(word, ". "));
    text.split(['.', ';', '!', '?', '\n']).any(|sentence| {
        let lower = normalize(sentence);
        let tokens: Vec<&str> = lower
            .split(|c: char| !(c.is_alphanumeric() || c == '$'))
            .filter(|t| !t.is_empty())
            .collect();
        let about_pay = tokens.iter().any(|t| PAY.contains(t) || t.starts_with('$'));
        about_pay
            && tokens.iter().any(|t| VERDICT.contains(t))
            && !UNSTATED.iter().any(|u| lower.contains(u))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::DealbreakerFlag;

    fn strings(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn percentiles_are_nearest_rank_for_even_and_odd_counts() {
        let even = [40, 10, 30, 20];
        assert_eq!(percentile(&even, 50.0), Some(20));
        assert_eq!(percentile(&even, 95.0), Some(40));
        let odd = [5, 1, 4, 2, 3];
        assert_eq!(percentile(&odd, 50.0), Some(3));
        assert_eq!(percentile(&odd, 95.0), Some(5));
        let twenty: Vec<u64> = (1..=20).collect();
        assert_eq!(percentile(&twenty, 95.0), Some(19));
        assert_eq!(percentile(&[7], 50.0), Some(7));
        assert_eq!(percentile(&[], 50.0), None);
    }

    #[test]
    fn f1_from_fixed_counts() {
        let mut c = Counts {
            true_positive: 3,
            false_positive: 1,
            false_negative: 2,
        };
        assert_eq!(c.precision(), Some(0.75));
        assert_eq!(c.recall(), Some(0.6));
        assert!((c.f1().unwrap() - 6.0 / 9.0).abs() < 1e-12);
        c.add(Counts {
            true_positive: 1,
            false_positive: 0,
            false_negative: 0,
        });
        assert!((c.f1().unwrap() - 8.0 / 11.0).abs() < 1e-12);
        assert_eq!(Counts::default().f1(), None);
        assert_eq!(rate(1, 4), Some(0.25));
        assert_eq!(rate(0, 0), None);
    }

    #[test]
    fn skills_match_one_to_one_with_aliases_and_whole_words() {
        let expected = strings(&["Kubernetes|K8s", "Rust", "C++", "PostgreSQL"]);
        let got = strings(&["k8s", "Rust programming", "C", "Java"]);
        assert_eq!(
            match_skills(&expected, &got),
            Counts {
                true_positive: 2,
                false_positive: 2,
                false_negative: 2
            }
        );
        // "Java" is not "JavaScript", and one statement counts once.
        assert!(!text_matches("Java", "JavaScript"));
        let twice = match_skills(&strings(&["Go", "Go"]), &strings(&["Go"]));
        assert_eq!((twice.true_positive, twice.false_negative), (1, 1));
        // The exact form wins over a looser one that comes first.
        let exact = match_skills(
            &strings(&["Kafka Streams", "Kafka"]),
            &strings(&["Kafka", "Kafka Streams"]),
        );
        assert_eq!(exact.true_positive, 2);
        assert!(text_matches("Node.js", "node.js,"));
        assert!(text_matches("Springfield", "Springfield, hybrid"));
    }

    #[test]
    fn score_fields_cover_only_what_is_labelled() {
        let item = TriageScoreItem {
            job_id: "s01".into(),
            score: 35.0,
            breakdown: None,
            dealbreaker: Some(DealbreakerFlag {
                triggered: true,
                reason: None,
            }),
            recommended_status: "skipped".into(),
            rationale: String::new(),
            archetype: None,
        };
        let label = ScoreLabels {
            dealbreaker: Some(true),
            recommended_status: Some("pending_triage".into()),
            score_min: Some(0.0),
            score_max: Some(35.0),
        };
        assert_eq!(
            score_fields(&label, &item),
            [
                ("dealbreaker", true),
                ("recommended_status", false),
                ("score_in_band", true)
            ]
        );
        assert!(score_fields(&ScoreLabels::default(), &item).is_empty());
    }

    #[test]
    fn numbers_a_source_does_not_state_are_listed() {
        let source = "Moved 12 clusters in six weeks, with no downtime.";
        assert!(unsupported_numbers("12 clusters over 6 weeks.", source).is_empty());
        assert!(unsupported_numbers("12 clusters with zero downtime.", source).is_empty());
        assert_eq!(unsupported_numbers("0 incidents.", source), ["0"]);
        assert_eq!(
            unsupported_numbers("Zero incidents.", "Moved 12 clusters."),
            ["Zero"]
        );
        assert_eq!(
            unsupported_numbers("Moved 12 clusters and cut costs 30%.", source),
            ["30%"]
        );
    }

    #[test]
    fn pay_claims_need_pay_and_a_verdict_in_one_sentence() {
        for claim in [
            "The salary meets the candidate's floor.",
            "Strong match; pay is above the target.",
            "Compensation is competitive for this level.",
            "Remote and within the $140,000 pay floor.",
            // Missed on 2026-11-30: the second half hid the first.
            "The compensation floor of $140k aligns with the candidate's minimum target, but the \
             posting does not state a pay range.",
        ] {
            assert!(claims_about_pay(claim), "{claim}");
        }
        for fine in [
            "Pay is not stated, so the floor cannot be checked.",
            "The posting does not mention salary; location fits.",
            "Meets the location needs. Pay is unknown.",
            "No compensation is listed.",
            "The skills are within reach of the candidate.",
        ] {
            assert!(!claims_about_pay(fine), "{fine}");
        }
    }
}
