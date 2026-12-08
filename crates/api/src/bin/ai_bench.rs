//! `ai-bench`: the fit-bench (fit engine, PR 4).
//!
//! `ai-bench [--fit-config <path>] [--repeat N]` runs the fit engine over the
//! synthetic CI cases below, `N` reads per case, and prints a report of counts
//! and numbers. Each read takes the next canned reply of the case, so a case
//! with two replies shows what a different read does to the verdict and score.
//!
//! The report holds case ids, field names and numbers only. It never prints a
//! posting, a quote, a fact value or the contents or path of `--fit-config`.
//! The config file is the owner's targets file, read-only; only its SHA-256
//! prefix is shown. Every case here is invented. Reading the owner's golden set
//! is not part of this binary.
//!
//! Exit status is 1 when any replay check fails, because replay must be exact.

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    process::ExitCode,
};

use career_os_api::{
    ai::ExtractedJobFacts,
    fit::{assess, canonical_json, config::EngineConfig, gates::JobInputs, FitVerdict},
    profile::{yaml::parse_yaml_to_json, SkillsConfig, TargetingConfig},
};
use chrono::{DateTime, TimeZone, Utc};
use serde::Deserialize;
use serde_json::{json, Map, Value};

const DEFAULT_REPEAT: usize = 5;
const MAX_REPEAT: usize = 1000;
const MAX_CONFIG_BYTES: usize = 256 * 1024;

/// The synthetic CI cases. Every name, place, pay figure and quote is invented.
/// `band` is a guessed score range for the built-in config, reported and never
/// asserted. `expect` is the hand-written verdict.
const CASES: &str = r##"[
  {
    "id": "ci01_remote_devops_pass",
    "job": { "title": "DevOps Engineer", "workplace_type": "remote",
      "description": "Run Kubernetes clusters. Terraform for infrastructure. Build deploy automation. Fully remote in the US." },
    "replies": [{
      "work_mode": { "value": "remote", "quote": "Fully remote in the US" },
      "must_have_skills": [{ "value": "Kubernetes", "quote": "Run Kubernetes clusters" }],
      "nice_to_have_skills": [{ "value": "Terraform", "quote": "Terraform for infrastructure" }],
      "signals": [{ "kind": "builds_automation", "quote": "Build deploy automation" }]
    }],
    "expect": "pass", "band": [55, 75]
  },
  {
    "id": "ci02_onsite_in_area_pass",
    "job": { "title": "DevOps Engineer", "workplace_type": "onsite",
      "description": "Run Kubernetes clusters. Terraform for infrastructure. Build deploy automation. Pay: $120,000 to $140,000 a year. Onsite in Springfield." },
    "replies": [{
      "locations": [{ "value": "Springfield", "quote": "Onsite in Springfield" }],
      "work_mode": { "value": "onsite", "quote": "Onsite in Springfield" },
      "must_have_skills": [{ "value": "Kubernetes", "quote": "Run Kubernetes clusters" }],
      "nice_to_have_skills": [{ "value": "Terraform", "quote": "Terraform for infrastructure" }],
      "signals": [{ "kind": "builds_automation", "quote": "Build deploy automation" }],
      "pay": { "min": 120000, "max": 140000, "currency": "USD", "period": "year", "quote": "Pay: $120,000 to $140,000 a year" }
    }],
    "expect": "pass", "band": [60, 80]
  },
  {
    "id": "ci03_onsite_outside_area_drop",
    "job": { "title": "DevOps Engineer", "workplace_type": "onsite",
      "description": "Run Kubernetes clusters. Onsite in Ogdenville." },
    "replies": [{
      "locations": [{ "value": "Ogdenville", "quote": "Onsite in Ogdenville" }],
      "work_mode": { "value": "onsite", "quote": "Onsite in Ogdenville" },
      "must_have_skills": [{ "value": "Kubernetes", "quote": "Run Kubernetes clusters" }]
    }],
    "expect": "drop"
  },
  {
    "id": "ci04_hardware_drop",
    "job": { "title": "Hardware Engineer", "workplace_type": "onsite",
      "description": "Solder boards and rework PCB layouts. Onsite in Springfield." },
    "replies": [{
      "locations": [{ "value": "Springfield", "quote": "Onsite in Springfield" }],
      "work_mode": { "value": "onsite", "quote": "Onsite in Springfield" },
      "signals": [{ "kind": "hardware_design", "quote": "Solder boards and rework PCB layouts" }]
    }],
    "expect": "drop"
  },
  {
    "id": "ci05_senior_stretch",
    "job": { "title": "Senior DevOps Engineer", "workplace_type": "remote",
      "description": "Run Kubernetes clusters. Lead the platform team. Fully remote in the US." },
    "replies": [{
      "work_mode": { "value": "remote", "quote": "Fully remote in the US" },
      "must_have_skills": [{ "value": "Kubernetes", "quote": "Run Kubernetes clusters" }],
      "signals": [{ "kind": "leads_people", "quote": "Lead the platform team" }]
    }],
    "expect": "stretch", "band": [30, 50]
  },
  {
    "id": "ci06_no_description_unscored",
    "job": { "title": "DevOps Engineer", "workplace_type": "remote", "description": null },
    "replies": [{}],
    "expect": "unscored"
  },
  {
    "id": "ci07_two_replies_score_spread",
    "job": { "title": "DevOps Engineer", "workplace_type": "remote",
      "description": "Run Kubernetes clusters. Build deploy automation. Fully remote in the US." },
    "replies": [
      {
        "work_mode": { "value": "remote", "quote": "Fully remote in the US" },
        "must_have_skills": [{ "value": "Kubernetes", "quote": "Run Kubernetes clusters" }],
        "signals": [{ "kind": "builds_automation", "quote": "Build deploy automation" }]
      },
      { "work_mode": { "value": "remote", "quote": "Fully remote in the US" } }
    ],
    "expect": "pass", "band": [40, 80]
  },
  {
    "id": "ci08_two_replies_verdict_flip",
    "job": { "title": "Hardware Engineer", "workplace_type": "onsite",
      "description": "Solder boards and rework PCB layouts. Onsite in Springfield." },
    "replies": [
      {
        "locations": [{ "value": "Springfield", "quote": "Onsite in Springfield" }],
        "work_mode": { "value": "onsite", "quote": "Onsite in Springfield" },
        "signals": [{ "kind": "hardware_design", "quote": "Solder boards and rework PCB layouts" }]
      },
      {
        "locations": [{ "value": "Springfield", "quote": "Onsite in Springfield" }],
        "work_mode": { "value": "onsite", "quote": "Onsite in Springfield" }
      }
    ],
    "expect": "drop"
  },
  {
    "id": "ci09_low_pay_pass",
    "job": { "title": "DevOps Engineer", "workplace_type": "remote",
      "description": "Run Kubernetes clusters. Fully remote in the US. Pay: $60,000 to $70,000 a year." },
    "replies": [{
      "work_mode": { "value": "remote", "quote": "Fully remote in the US" },
      "must_have_skills": [{ "value": "Kubernetes", "quote": "Run Kubernetes clusters" }],
      "pay": { "min": 60000, "max": 70000, "currency": "USD", "period": "year", "quote": "Pay: $60,000 to $70,000 a year" }
    }],
    "expect": "pass", "band": [0, 60]
  }
]"##;

/// The built-in targets file: one core and one adjacent family, an area of two
/// invented towns, a pay floor, and one hardware dealbreaker.
fn base_targeting() -> Value {
    json!({
        "candidate": { "years_of_experience": 3.0, "needs_sponsorship": false },
        "compensation": { "currency": "USD", "minimum": 100000 },
        "location_policy": { "metro_hybrid_or_onsite": ["Springfield", "Shelbyville"] },
        "role_families": [
            { "id": "devops", "tier": "core", "titles": ["devops engineer", "devops"] },
            { "id": "it_ops", "tier": "adjacent", "titles": ["systems administrator"] }
        ],
        "fit": {
            "stretch_cap": 50,
            "weights": { "stack": 35, "scope": 25, "growth": 20, "comp": 20 },
            "location": { "remote_anywhere": true, "unknown_mode": "flag" },
            "dealbreakers": [{
                "id": "hardware_physical",
                "label": "Hardware or physical role",
                "title_any": ["hardware engineer", "field technician"],
                "title_unless": ["software"],
                "signals": ["hardware_design", "physical_work"],
                "signal_cues": ["pcb", "solder", "lift"],
                "core_titles": "flag"
            }],
            "skill_aliases": { "kubernetes": ["k8s"] },
            "growth_phrases": ["learn from", "pair programming"],
            "comp": { "unstated_credit": 0.6, "target": 150000 }
        }
    })
}

/// The built-in skills file. Used with every targets file, so the skill lists
/// are the same for the built-in and the `--fit-config` runs.
fn base_skills() -> Value {
    json!({
        "strong_production": { "platform": ["Kubernetes", "Terraform"] },
        "working_hands_on": ["Go"],
        "active_learning_wip": ["Rust"],
        "not_my_lane": ["Mobile apps"]
    })
}

fn facts_template() -> Value {
    json!({
        "role_title": null, "seniority": null, "min_years_exp": null, "locations": [],
        "work_mode": null, "authorization": [], "must_have_skills": [],
        "nice_to_have_skills": [], "signals": [], "pay": null, "red_flags": [],
        "summary_bullets": []
    })
}

fn fixed_now() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 12, 5, 6, 0, 0)
        .single()
        .expect("a valid date")
}

#[derive(Debug, Clone, Deserialize)]
struct Job {
    title: String,
    #[serde(default)]
    location: Option<String>,
    #[serde(default)]
    workplace_type: Option<String>,
    #[serde(default)]
    description: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct Case {
    id: String,
    job: Job,
    replies: Vec<Value>,
    expect: FitVerdict,
    #[serde(default)]
    band: Option<[u32; 2]>,
}

fn synthetic_cases() -> Result<Vec<Case>, String> {
    serde_json::from_str(CASES).map_err(|_| "the built-in cases do not read".to_string())
}

/// Deep merge: objects merge key by key, anything else in the patch replaces the base.
fn merge(base: &Value, patch: &Value) -> Value {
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

/// Reverses every array at every depth: the same facts in another list order.
fn reverse_lists(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().rev().map(reverse_lists).collect()),
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(key, item)| (key.clone(), reverse_lists(item)))
                .collect::<Map<_, _>>(),
        ),
        other => other.clone(),
    }
}

/// The engine config for the built-in files, or for `--fit-config`. The file
/// replaces the targets file only. Errors never echo the file's contents.
fn load_config(fit_config: Option<&Path>) -> Result<EngineConfig, String> {
    let targeting: TargetingConfig = match fit_config {
        None => serde_json::from_value(base_targeting()).expect("the built-in targets read"),
        Some(path) => {
            let bytes = std::fs::read(path).map_err(|_| {
                "--fit-config: the file cannot be read (its contents are not printed)".to_string()
            })?;
            if bytes.len() > MAX_CONFIG_BYTES {
                return Err("--fit-config: the file is larger than 256 KB".into());
            }
            let text = String::from_utf8(bytes).map_err(|_| {
                "--fit-config: the file is not UTF-8 text (its contents are not printed)"
                    .to_string()
            })?;
            let value: Value = match serde_json::from_str(&text) {
                Ok(value) => value,
                Err(_) => parse_yaml_to_json(&text).map_err(|_| {
                    "--fit-config: the file does not parse as JSON or YAML (contents not printed)"
                        .to_string()
                })?,
            };
            serde_json::from_value(value).map_err(|_| {
                "--fit-config: the file does not read as a targets file (contents not printed)"
                    .to_string()
            })?
        }
    };
    let skills: SkillsConfig =
        serde_json::from_value(base_skills()).expect("the built-in skills read");
    Ok(EngineConfig::build(&targeting, Some(&skills)))
}

/// One read of one case.
#[derive(Debug, Clone)]
struct Read {
    verdict: FitVerdict,
    score: Option<u32>,
    /// The facts as the read saw them, for the field-difference check.
    facts: Value,
    /// Assessing the same facts again gives the same bytes.
    replay_same: bool,
    /// The same facts with every list reversed give the same bytes.
    replay_shuffled: bool,
}

#[derive(Debug, Clone)]
struct CaseRuns {
    id: String,
    expect: FitVerdict,
    band: Option<[u32; 2]>,
    reads: Vec<Read>,
}

fn run_case(config: &EngineConfig, case: &Case, repeat: usize) -> Result<CaseRuns, String> {
    if case.replies.is_empty() {
        return Err(format!("case {}: no replies", case.id));
    }
    let now = fixed_now();
    let mut reads = Vec::with_capacity(repeat);
    for index in 0..repeat {
        let reply = &case.replies[index % case.replies.len()];
        let facts_value = merge(&facts_template(), reply);
        let facts: ExtractedJobFacts = serde_json::from_value(facts_value.clone())
            .map_err(|_| format!("case {}: a reply does not read as facts", case.id))?;
        let job = JobInputs {
            title: &case.job.title,
            location: case.job.location.as_deref(),
            workplace_type: case.job.workplace_type.as_deref(),
            description: case.job.description.as_deref(),
        };
        let first = assess(Some(&facts), config, &job, now);
        let first_json = canonical_json(&first);
        let again = canonical_json(&assess(Some(&facts), config, &job, now));
        let reversed: ExtractedJobFacts = serde_json::from_value(reverse_lists(&facts_value))
            .map_err(|_| format!("case {}: reversed facts do not read", case.id))?;
        let shuffled = canonical_json(&assess(Some(&reversed), config, &job, now));
        reads.push(Read {
            verdict: first.verdict,
            score: first.score,
            facts: facts_value,
            replay_same: again == first_json,
            replay_shuffled: shuffled == first_json,
        });
    }
    Ok(CaseRuns {
        id: case.id.clone(),
        expect: case.expect,
        band: case.band,
        reads,
    })
}

/// The numbers the report prints.
#[derive(Debug, Default, Clone, PartialEq)]
struct Summary {
    cases: usize,
    reads: usize,
    reruns_identical: usize,
    shuffled_identical: usize,
    /// Reads where a replay check failed. Replay must be exact, so any is a bug.
    replay_mismatches: usize,
    verdict_one_case: usize,
    verdict_changed: Vec<String>,
    score_one_case: usize,
    /// Spread (max minus min score) of each case that has a score.
    spreads: Vec<u32>,
    /// Case count per top-level fact field whose value changed between reads.
    fields: BTreeMap<String, usize>,
    tp: usize,
    fp: usize,
    fn_: usize,
    tn: usize,
    agree: usize,
    band_hits: usize,
    band_reads: usize,
    stretch_reads: usize,
    stretch_over_cap: usize,
}

/// Nearest-rank percentile over a sorted list.
fn nearest_rank(sorted: &[u32], percent: usize) -> Option<u32> {
    if sorted.is_empty() {
        return None;
    }
    let rank = (percent * sorted.len())
        .div_ceil(100)
        .clamp(1, sorted.len());
    sorted.get(rank - 1).copied()
}

fn summarize(runs: &[CaseRuns], stretch_cap: u32) -> Summary {
    let mut summary = Summary {
        cases: runs.len(),
        ..Summary::default()
    };
    for case in runs {
        let expect_drop = case.expect == FitVerdict::Drop;
        summary.reads += case.reads.len();
        let one_verdict = case
            .reads
            .first()
            .is_none_or(|first| case.reads.iter().all(|read| read.verdict == first.verdict));
        if one_verdict {
            summary.verdict_one_case += 1;
        } else {
            summary.verdict_changed.push(case.id.clone());
        }
        let mut scores: Vec<Option<u32>> = case.reads.iter().map(|read| read.score).collect();
        scores.sort();
        scores.dedup();
        if scores.len() <= 1 {
            summary.score_one_case += 1;
        }
        let read_scores: Vec<u32> = case.reads.iter().filter_map(|read| read.score).collect();
        if let (Some(min), Some(max)) = (read_scores.iter().min(), read_scores.iter().max()) {
            summary.spreads.push(max - min);
        }
        if let Some(first) = case.reads.first() {
            for key in first.facts.as_object().into_iter().flat_map(Map::keys) {
                let differs = case
                    .reads
                    .iter()
                    .any(|read| read.facts.get(key) != first.facts.get(key));
                if differs {
                    *summary.fields.entry(key.clone()).or_default() += 1;
                }
            }
        }
        for read in &case.reads {
            if read.replay_same {
                summary.reruns_identical += 1;
            }
            if read.replay_shuffled {
                summary.shuffled_identical += 1;
            }
            if !(read.replay_same && read.replay_shuffled) {
                summary.replay_mismatches += 1;
            }
            let predicted_drop = read.verdict == FitVerdict::Drop;
            match (expect_drop, predicted_drop) {
                (true, true) => summary.tp += 1,
                (false, true) => summary.fp += 1,
                (true, false) => summary.fn_ += 1,
                (false, false) => summary.tn += 1,
            }
            if read.verdict == case.expect {
                summary.agree += 1;
            }
            if let (Some(band), Some(score)) = (case.band, read.score) {
                summary.band_reads += 1;
                if (band[0]..=band[1]).contains(&score) {
                    summary.band_hits += 1;
                }
            }
            if read.verdict == FitVerdict::Stretch {
                summary.stretch_reads += 1;
                if read.score.is_some_and(|score| score > stretch_cap) {
                    summary.stretch_over_cap += 1;
                }
            }
        }
    }
    summary.spreads.sort_unstable();
    summary
}

fn render(config_label: &str, summary: &Summary, repeat: usize) -> String {
    let mut out = String::new();
    let mut line = |text: String| {
        out.push_str(&text);
        out.push('\n');
    };
    line(format!(
        "ai-bench fit: {} synthetic cases x {} reads",
        summary.cases, repeat
    ));
    line(format!("config: {config_label}"));
    line(format!(
        "engine version: {}",
        career_os_api::fit::ENGINE_VERSION
    ));
    line(String::new());
    line("replay".into());
    line(format!(
        "  reruns identical:            {}/{}",
        summary.reruns_identical, summary.reads
    ));
    line(format!(
        "  shuffled lists identical:    {}/{}",
        summary.shuffled_identical, summary.reads
    ));
    line(format!(
        "  replay mismatches:           {}",
        summary.replay_mismatches
    ));
    line("verdict stability".into());
    line(format!(
        "  cases with one verdict:      {}/{}",
        summary.verdict_one_case, summary.cases
    ));
    line(format!(
        "  verdict changed in:          {}",
        if summary.verdict_changed.is_empty() {
            "none".to_string()
        } else {
            summary.verdict_changed.join(", ")
        }
    ));
    line("score stability".into());
    line(format!(
        "  cases with one score:        {}/{}",
        summary.score_one_case, summary.cases
    ));
    let max = summary.spreads.last().copied();
    let p90 = nearest_rank(&summary.spreads, 90);
    line(format!(
        "  spread, largest / p90:       {} / {} (over {} scored cases)",
        max.map_or("n/a".to_string(), |v| v.to_string()),
        p90.map_or("n/a".to_string(), |v| v.to_string()),
        summary.spreads.len()
    ));
    line("fields that differed (case count)".into());
    if summary.fields.is_empty() {
        line("  none".into());
    }
    for (field, count) in &summary.fields {
        line(format!("  {field}: {count}"));
    }
    line("drop confusion, per read (expected drop vs engine drop)".into());
    line(format!(
        "  tp {}  fp {}  fn {}  tn {}",
        summary.tp, summary.fp, summary.fn_, summary.tn
    ));
    line(format!(
        "verdict agreement with label, per read: {}/{}",
        summary.agree, summary.reads
    ));
    line(format!(
        "band hits, scored reads with a band: {}/{}",
        summary.band_hits, summary.band_reads
    ));
    line(format!(
        "stretch reads above the cap: {}/{}",
        summary.stretch_over_cap, summary.stretch_reads
    ));
    out
}

fn config_label(fit_config: Option<&Path>, config: &EngineConfig) -> String {
    let hash = config.config_hash();
    match fit_config {
        None => format!("built-in synthetic targets, hash {}", &hash[..12]),
        Some(_) => format!("--fit-config targets file, hash {}", &hash[..12]),
    }
}

#[derive(Debug, PartialEq)]
struct Options {
    fit_config: Option<PathBuf>,
    repeat: usize,
    help: bool,
}

fn parse_args<I: IntoIterator<Item = String>>(args: I) -> Result<Options, String> {
    let mut options = Options {
        fit_config: None,
        repeat: DEFAULT_REPEAT,
        help: false,
    };
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let (flag, inline) = match arg.split_once('=') {
            Some((flag, value)) => (flag.to_string(), Some(value.to_string())),
            None => (arg.clone(), None),
        };
        match flag.as_str() {
            "-h" | "--help" => options.help = true,
            "--fit-config" => {
                let value = inline
                    .or_else(|| args.next())
                    .ok_or("--fit-config needs a path")?;
                options.fit_config = Some(PathBuf::from(value));
            }
            "--repeat" => {
                let value = inline
                    .or_else(|| args.next())
                    .ok_or("--repeat needs a number")?;
                let repeat: usize = value
                    .parse()
                    .map_err(|_| "--repeat needs a whole number".to_string())?;
                if !(1..=MAX_REPEAT).contains(&repeat) {
                    return Err(format!("--repeat must be from 1 to {MAX_REPEAT}"));
                }
                options.repeat = repeat;
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    Ok(options)
}

const USAGE: &str = "usage: ai-bench [--fit-config <path>] [--repeat N]
  --fit-config <path>  targets file (JSON or YAML) for the fit engine; read only,
                       its contents are never printed. Default: built-in synthetic.
  --repeat N           reads per synthetic case, 1 to 1000 (default 5).
Exits 1 if a replay check fails.";

/// Runs the bench and returns the report text and the replay mismatch count.
fn run(options: &Options) -> Result<(String, usize), String> {
    let config = load_config(options.fit_config.as_deref())?;
    let cases = synthetic_cases()?;
    let runs = cases
        .iter()
        .map(|case| run_case(&config, case, options.repeat))
        .collect::<Result<Vec<_>, _>>()?;
    let summary = summarize(&runs, config.stretch_cap);
    let label = config_label(options.fit_config.as_deref(), &config);
    Ok((
        render(&label, &summary, options.repeat),
        summary.replay_mismatches,
    ))
}

fn main() -> ExitCode {
    let options = match parse_args(std::env::args().skip(1)) {
        Ok(options) => options,
        Err(message) => {
            eprintln!("ai-bench: {message}\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    if options.help {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    match run(&options) {
        Ok((report, mismatches)) => {
            print!("{report}");
            if mismatches == 0 {
                ExitCode::SUCCESS
            } else {
                ExitCode::from(1)
            }
        }
        Err(message) => {
            eprintln!("ai-bench: {message}");
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod bench_tests {
    use super::*;

    fn runs_for(repeat: usize) -> (Vec<CaseRuns>, EngineConfig) {
        let config = load_config(None).expect("the built-in config builds");
        let cases = synthetic_cases().expect("the cases read");
        let runs = cases
            .iter()
            .map(|case| run_case(&config, case, repeat).expect("a case runs"))
            .collect();
        (runs, config)
    }

    fn case_named<'a>(runs: &'a [CaseRuns], id: &str) -> &'a CaseRuns {
        runs.iter()
            .find(|case| case.id == id)
            .expect("the case is in the set")
    }

    fn read(verdict: FitVerdict, score: Option<u32>) -> Read {
        Read {
            verdict,
            score,
            facts: json!({}),
            replay_same: true,
            replay_shuffled: true,
        }
    }

    #[test]
    fn bench_args_refuse_zero_repeat_and_take_both_spellings() {
        let args = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(parse_args(args(&["--repeat", "0"])).is_err());
        assert!(parse_args(args(&["--repeat", "x"])).is_err());
        assert!(parse_args(args(&["--repeat=1001"])).is_err());
        assert!(parse_args(args(&["--bogus"])).is_err());
        let parsed = parse_args(args(&["--repeat=3", "--fit-config", "/x/targets.yml"]))
            .expect("valid arguments");
        assert_eq!(parsed.repeat, 3);
        assert_eq!(parsed.fit_config, Some(PathBuf::from("/x/targets.yml")));
        let default = parse_args(args(&[])).expect("no arguments");
        assert_eq!(default.repeat, DEFAULT_REPEAT);
    }

    #[test]
    fn bench_synthetic_cases_read_and_have_unique_ids() {
        let cases = synthetic_cases().expect("the cases read");
        let mut ids: Vec<&str> = cases.iter().map(|case| case.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), cases.len());
        for case in &cases {
            assert!(!case.replies.is_empty(), "{} has replies", case.id);
            for reply in &case.replies {
                let merged = merge(&facts_template(), reply);
                serde_json::from_value::<ExtractedJobFacts>(merged)
                    .unwrap_or_else(|_| panic!("{} reply reads as facts", case.id));
            }
        }
    }

    #[test]
    fn bench_replay_is_exact_on_every_synthetic_read() {
        let (runs, _) = runs_for(5);
        let summary = summarize(&runs, 50);
        assert_eq!(summary.reads, 5 * runs.len());
        assert_eq!(summary.reruns_identical, summary.reads);
        assert_eq!(summary.shuffled_identical, summary.reads);
        assert_eq!(summary.replay_mismatches, 0);
    }

    #[test]
    fn bench_two_reply_case_shows_score_spread_and_the_field_that_moved() {
        let (runs, _) = runs_for(5);
        let case = case_named(&runs, "ci07_two_replies_score_spread");
        let scores: Vec<Option<u32>> = case.reads.iter().map(|r| r.score).collect();
        assert!(scores.iter().flatten().max() > scores.iter().flatten().min());
        let summary = summarize(&runs, 50);
        assert!(summary.spreads.iter().any(|spread| *spread > 0));
        assert!(summary.fields.contains_key("must_have_skills"));
        assert!(summary.fields.contains_key("signals"));
    }

    #[test]
    fn bench_verdict_flip_case_is_reported_as_changed() {
        let (runs, _) = runs_for(5);
        let summary = summarize(&runs, 50);
        assert_eq!(summary.verdict_changed, ["ci08_two_replies_verdict_flip"]);
        let case = case_named(&runs, "ci08_two_replies_verdict_flip");
        let drops = case
            .reads
            .iter()
            .filter(|r| r.verdict == FitVerdict::Drop)
            .count();
        assert_eq!((drops, case.reads.len() - drops), (3, 2));
    }

    #[test]
    fn bench_confusion_counts_match_hand_counts() {
        let runs = vec![
            CaseRuns {
                id: "a".into(),
                expect: FitVerdict::Drop,
                band: None,
                reads: vec![
                    read(FitVerdict::Drop, None),
                    read(FitVerdict::Pass, Some(60)),
                ],
            },
            CaseRuns {
                id: "b".into(),
                expect: FitVerdict::Pass,
                band: Some([50, 70]),
                reads: vec![
                    read(FitVerdict::Pass, Some(65)),
                    read(FitVerdict::Drop, None),
                ],
            },
        ];
        let summary = summarize(&runs, 50);
        assert_eq!(
            (summary.tp, summary.fn_, summary.tn, summary.fp),
            (1, 1, 1, 1)
        );
        assert_eq!(summary.agree, 2);
        assert_eq!((summary.band_hits, summary.band_reads), (1, 1));
    }

    #[test]
    fn bench_stretch_over_cap_is_counted() {
        let runs = vec![CaseRuns {
            id: "s".into(),
            expect: FitVerdict::Stretch,
            band: None,
            reads: vec![
                read(FitVerdict::Stretch, Some(50)),
                read(FitVerdict::Stretch, Some(51)),
            ],
        }];
        let summary = summarize(&runs, 50);
        assert_eq!((summary.stretch_reads, summary.stretch_over_cap), (2, 1));
    }

    #[test]
    fn bench_nearest_rank_percentile() {
        assert_eq!(nearest_rank(&[], 90), None);
        assert_eq!(nearest_rank(&[5], 90), Some(5));
        let ten: Vec<u32> = (1..=10).collect();
        assert_eq!(nearest_rank(&ten, 90), Some(9));
        assert_eq!(nearest_rank(&ten, 50), Some(5));
    }

    #[test]
    fn bench_report_holds_no_posting_text_or_fact_values() {
        let (runs, config) = runs_for(5);
        let summary = summarize(&runs, config.stretch_cap);
        let report = render("built-in synthetic targets", &summary, 5);
        let cases = synthetic_cases().expect("the cases read");
        for case in &cases {
            let mut texts = vec![case.job.title.clone()];
            texts.extend(case.job.description.clone());
            collect_strings(&Value::Array(case.replies.clone()), &mut texts);
            for text in texts.iter().filter(|text| text.len() >= 6) {
                assert!(!report.contains(text.as_str()), "report leaks: {text}");
            }
        }
        assert!(report.contains("ci08_two_replies_verdict_flip"));
    }

    fn collect_strings(value: &Value, out: &mut Vec<String>) {
        match value {
            Value::String(text) => out.push(text.clone()),
            Value::Array(items) => items.iter().for_each(|item| collect_strings(item, out)),
            Value::Object(map) => map.values().for_each(|item| collect_strings(item, out)),
            _ => {}
        }
    }

    #[test]
    fn bench_fit_config_reads_json_and_yaml_and_hides_bad_values() {
        let dir = std::env::temp_dir().join(format!("ai-bench-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("a temp dir");
        let json_path = dir.join("targets.json");
        std::fs::write(&json_path, base_targeting().to_string()).expect("write json");
        let yaml_path = dir.join("targets.yml");
        std::fs::write(&yaml_path, "fit:\n  stretch_cap: 40\n").expect("write yaml");
        let bad_path = dir.join("bad.yml");
        std::fs::write(&bad_path, "fit:\n  stretch_cap: Springfield\n").expect("write bad");

        let from_json = load_config(Some(&json_path)).expect("json reads");
        assert_eq!(from_json.stretch_cap, 50);
        let from_yaml = load_config(Some(&yaml_path)).expect("yaml reads");
        assert_eq!(from_yaml.stretch_cap, 40);
        let error = load_config(Some(&bad_path)).expect_err("a bad value is refused");
        assert!(!error.contains("Springfield"));
        std::fs::remove_dir_all(&dir).expect("clean up");
    }

    #[test]
    fn bench_run_reports_zero_replay_mismatches_end_to_end() {
        let options = Options {
            fit_config: None,
            repeat: 3,
            help: false,
        };
        let (report, mismatches) = run(&options).expect("the bench runs");
        assert_eq!(mismatches, 0);
        assert!(report.contains("replay mismatches:           0"));
        assert!(report.contains("verdict changed in:          ci08_two_replies_verdict_flip"));
        assert!(report.contains("ai-bench fit: 9 synthetic cases x 3 reads"));
    }
}
