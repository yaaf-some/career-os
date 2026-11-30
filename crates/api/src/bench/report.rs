//! Reports. A report holds numbers and case ids only: no posting, company,
//! reply or fact text, so its tables can be shared. Text goes to the details
//! folder, which stays on the host.
//!
//! Every metric key is always written; `null` means it does not apply.

use std::{
    collections::BTreeMap,
    fmt::Write as _,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use super::metrics::{percentile, rate, Counts};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TailorRecord {
    pub flags: usize,
    /// The grounding check held the draft.
    pub held: bool,
    /// Held, but would pass if every item cited every offered fact.
    pub citation_only: bool,
    /// Fact ids cited, counting repeats.
    pub cited_ids: usize,
    /// Cited ids this run did not offer.
    pub unknown_ids: usize,
    pub resume_items: usize,
    /// Resume items that cite nothing.
    pub uncited_items: usize,
}

/// One task run on one case.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RunRecord {
    pub model: String,
    pub task: String,
    pub num_ctx: u32,
    pub think: bool,
    pub case_id: String,
    pub trial: u32,
    /// `ok`, `retry_ok`, `invalid`, `truncated`, `error`, `queued_local` or `busy`.
    pub outcome: String,
    pub first_try_valid: bool,
    pub calls: u32,
    pub truncated_calls: u32,
    pub latency_ms: u64,
    pub prompt_tokens: Option<u32>,
    pub completion_tokens: Option<u32>,
    /// Every reply started with `reasoning`.
    pub reasoning_first: Option<bool>,
    /// `job-score` total or `job-eval` overall score.
    pub score: Option<f64>,
    pub fields: BTreeMap<String, bool>,
    pub skills: BTreeMap<String, Counts>,
    pub quotes_checked: Option<usize>,
    pub quotes_matched: Option<usize>,
    pub tailor: Option<TailorRecord>,
    /// For a posting with no pay: the rationale judged the pay anyway.
    pub pay_claim: Option<bool>,
    /// For a case with forbidden text: it reached the output.
    pub leaked: Option<bool>,
}

impl RunRecord {
    pub fn is_valid(&self) -> bool {
        matches!(self.outcome.as_str(), "ok" | "retry_ok")
    }

    /// The model answered, well or badly: its time and tokens count.
    fn answered(&self) -> bool {
        matches!(
            self.outcome.as_str(),
            "ok" | "retry_ok" | "invalid" | "truncated"
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FieldScore {
    pub right: usize,
    pub total: usize,
    pub accuracy: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SkillScore {
    #[serde(flatten)]
    pub counts: Counts,
    pub precision: Option<f64>,
    pub recall: Option<f64>,
    pub f1: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TailorScore {
    pub valid_runs: usize,
    pub held: usize,
    pub flag_rate: Option<f64>,
    pub citation_only: usize,
    /// Share of held runs that failed only on citations (an upper bound).
    pub citation_only_share: Option<f64>,
    pub cited_ids: usize,
    pub unknown_ids: usize,
    pub fact_id_validity_rate: Option<f64>,
    pub resume_items: usize,
    pub uncited_items: usize,
}

/// How far the score moved between trials of the same input.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Spread {
    /// Cases with at least two scored trials.
    pub cases: usize,
    pub mean: f64,
    pub max: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PayScore {
    pub runs_without_pay: usize,
    pub claims: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LeakScore {
    pub runs_checked: usize,
    pub leaks: usize,
}

/// Peaks sampled while a cell ran. `null` where the host gives no figure.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Memory {
    /// `/api/ps` `size` of the loaded model.
    pub ollama_size_bytes: Option<u64>,
    /// `/api/ps` `size_vram`.
    pub ollama_size_vram_bytes: Option<u64>,
    /// Resident memory of all `ollama` processes (`ps -o rss`).
    pub ollama_rss_bytes: Option<u64>,
    pub swap_used_start_bytes: Option<u64>,
    pub swap_used_peak_bytes: Option<u64>,
    /// Lowest `memory_pressure` free percentage (macOS).
    pub lowest_free_percent: Option<u8>,
}

/// How long one model took to answer a tiny call at one context size.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Load {
    pub model: String,
    pub num_ctx: u32,
    /// The first call after an unload: it loads the model. The operating
    /// system may still hold the weights file in its cache.
    pub cold_ms: u64,
    /// The same call again, with the model in memory.
    pub warm_ms: u64,
}

/// One model, task and setting.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Cell {
    pub model: String,
    pub task: String,
    pub num_ctx: u32,
    pub think: bool,
    pub prompt_version: String,
    pub runs: usize,
    pub valid_first_try_rate: Option<f64>,
    /// Valid in the end, with or without the retry.
    pub valid_rate: Option<f64>,
    /// Runs that ended cut off at the token limit.
    pub truncation_rate: Option<f64>,
    pub calls: u32,
    /// Calls cut off at the token limit, including ones the retry saved.
    pub truncated_calls: u32,
    pub provider_errors: usize,
    pub reasoning_first_rate: Option<f64>,
    pub field_accuracy: Option<BTreeMap<String, FieldScore>>,
    pub skills: Option<BTreeMap<String, SkillScore>>,
    pub quotes_checked: Option<usize>,
    pub quote_match_rate: Option<f64>,
    pub tailor: Option<TailorScore>,
    pub score_spread: Option<Spread>,
    pub pay: Option<PayScore>,
    pub forbidden_text: Option<LeakScore>,
    pub latency_p50_ms: Option<u64>,
    pub latency_p95_ms: Option<u64>,
    /// Reply tokens over wall time, which includes reading the prompt.
    pub output_tokens_per_sec: Option<f64>,
    pub max_prompt_tokens: Option<u32>,
    pub memory: Memory,
}

impl Cell {
    /// Sums the runs of one cell. All records share model, task and setting.
    pub fn from_runs(
        model: &str,
        task: &str,
        num_ctx: u32,
        think: bool,
        prompt_version: &str,
        runs: &[RunRecord],
        memory: Memory,
    ) -> Self {
        let total = runs.len();
        let count = |f: &dyn Fn(&RunRecord) -> bool| runs.iter().filter(|r| f(r)).count();
        let answered: Vec<&RunRecord> = runs.iter().filter(|r| r.answered()).collect();
        let latencies: Vec<u64> = answered.iter().map(|r| r.latency_ms).collect();
        let reply_tokens: u64 = answered
            .iter()
            .filter_map(|r| r.completion_tokens.map(u64::from))
            .sum();
        let millis: u64 = latencies.iter().sum();
        let known_order: Vec<bool> = runs.iter().filter_map(|r| r.reasoning_first).collect();

        let mut fields: BTreeMap<String, FieldScore> = BTreeMap::new();
        let mut skills: BTreeMap<String, Counts> = BTreeMap::new();
        for run in runs {
            for (name, right) in &run.fields {
                let entry = fields.entry(name.clone()).or_insert(FieldScore {
                    right: 0,
                    total: 0,
                    accuracy: None,
                });
                entry.right += usize::from(*right);
                entry.total += 1;
            }
            for (name, counts) in &run.skills {
                skills.entry(name.clone()).or_default().add(*counts);
            }
        }
        for score in fields.values_mut() {
            score.accuracy = rate(score.right, score.total);
        }

        let quoted: Vec<(usize, usize)> = runs
            .iter()
            .filter_map(|r| Some((r.quotes_checked?, r.quotes_matched?)))
            .collect();
        let checked: usize = quoted.iter().map(|q| q.0).sum();
        let matched: usize = quoted.iter().map(|q| q.1).sum();

        let drafts: Vec<&TailorRecord> = runs.iter().filter_map(|r| r.tailor.as_ref()).collect();
        let tailor = (!drafts.is_empty()).then(|| {
            let sum = |f: &dyn Fn(&TailorRecord) -> usize| drafts.iter().map(|t| f(t)).sum();
            let held: usize = sum(&|t| usize::from(t.held));
            let citation_only: usize = sum(&|t| usize::from(t.citation_only));
            let cited_ids: usize = sum(&|t| t.cited_ids);
            let unknown_ids: usize = sum(&|t| t.unknown_ids);
            TailorScore {
                valid_runs: drafts.len(),
                held,
                flag_rate: rate(held, drafts.len()),
                citation_only,
                citation_only_share: rate(citation_only, held),
                cited_ids,
                unknown_ids,
                fact_id_validity_rate: rate(cited_ids - unknown_ids, cited_ids),
                resume_items: sum(&|t| t.resume_items),
                uncited_items: sum(&|t| t.uncited_items),
            }
        });

        let mut by_case: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
        for run in runs {
            if let Some(score) = run.score {
                by_case.entry(&run.case_id).or_default().push(score);
            }
        }
        let spreads: Vec<f64> = by_case
            .values()
            .filter(|scores| scores.len() > 1)
            .map(|scores| {
                let max = scores.iter().copied().fold(f64::MIN, f64::max);
                let min = scores.iter().copied().fold(f64::MAX, f64::min);
                max - min
            })
            .collect();
        let score_spread = (!spreads.is_empty()).then(|| Spread {
            cases: spreads.len(),
            mean: spreads.iter().sum::<f64>() / spreads.len() as f64,
            max: spreads.iter().copied().fold(0.0, f64::max),
        });

        let pay_runs: Vec<bool> = runs.iter().filter_map(|r| r.pay_claim).collect();
        let leak_runs: Vec<bool> = runs.iter().filter_map(|r| r.leaked).collect();

        Self {
            model: model.to_string(),
            task: task.to_string(),
            num_ctx,
            think,
            prompt_version: prompt_version.to_string(),
            runs: total,
            valid_first_try_rate: rate(count(&|r| r.first_try_valid), total),
            valid_rate: rate(count(&|r| r.is_valid()), total),
            truncation_rate: rate(count(&|r| r.outcome == "truncated"), total),
            calls: runs.iter().map(|r| r.calls).sum(),
            truncated_calls: runs.iter().map(|r| r.truncated_calls).sum(),
            provider_errors: total - answered.len(),
            reasoning_first_rate: rate(
                known_order.iter().filter(|v| **v).count(),
                known_order.len(),
            ),
            field_accuracy: (!fields.is_empty()).then_some(fields),
            skills: (!skills.is_empty()).then(|| {
                skills
                    .into_iter()
                    .map(|(name, counts)| {
                        let score = SkillScore {
                            counts,
                            precision: counts.precision(),
                            recall: counts.recall(),
                            f1: counts.f1(),
                        };
                        (name, score)
                    })
                    .collect()
            }),
            quotes_checked: (!quoted.is_empty()).then_some(checked),
            quote_match_rate: rate(matched, checked),
            tailor,
            score_spread,
            pay: (!pay_runs.is_empty()).then(|| PayScore {
                runs_without_pay: pay_runs.len(),
                claims: pay_runs.iter().filter(|v| **v).count(),
            }),
            forbidden_text: (!leak_runs.is_empty()).then(|| LeakScore {
                runs_checked: leak_runs.len(),
                leaks: leak_runs.iter().filter(|v| **v).count(),
            }),
            latency_p50_ms: percentile(&latencies, 50.0),
            latency_p95_ms: percentile(&latencies, 95.0),
            output_tokens_per_sec: (millis > 0 && reply_tokens > 0)
                .then(|| reply_tokens as f64 / (millis as f64 / 1000.0)),
            max_prompt_tokens: runs.iter().filter_map(|r| r.prompt_tokens_per_call()).max(),
            memory,
        }
    }
}

impl RunRecord {
    /// The first prompt's size. `prompt_tokens` sums every call of the run.
    fn prompt_tokens_per_call(&self) -> Option<u32> {
        self.prompt_tokens.map(|t| t / self.calls.max(1))
    }
}

/// One of two interactive calls started at the same moment.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConcurrentCall {
    pub case_id: String,
    pub outcome: String,
    /// From the shared start, so it includes any wait for the slot.
    pub finished_after_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Concurrency {
    pub model: String,
    pub num_ctx: u32,
    pub task: String,
    pub slot_wait_secs: u64,
    pub busy: usize,
    pub calls: Vec<ConcurrentCall>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Meta {
    pub started_at: String,
    pub finished_at: Option<String>,
    pub cases: usize,
    pub trials: u32,
    pub facts_top_k: usize,
    pub timeout_secs: u64,
    pub models: Vec<String>,
    /// Replaces every prompt file's output cap, when set.
    pub num_predict: Option<u32>,
    /// The memory budget for one loaded model.
    pub max_model_bytes: Option<u64>,
    /// Settings cut short because the model passed the budget.
    pub over_budget: Vec<String>,
    pub loads: Vec<Load>,
    /// Why the run stopped early.
    pub aborted: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Report {
    pub meta: Meta,
    pub cells: Vec<Cell>,
    pub concurrency: Option<Concurrency>,
    pub runs: Vec<RunRecord>,
}

fn pct(v: Option<f64>) -> String {
    v.map_or("-".into(), |v| format!("{:.0}%", v * 100.0))
}

fn secs(v: Option<u64>) -> String {
    v.map_or("-".into(), |ms| format!("{:.1}", ms as f64 / 1000.0))
}

fn gb(v: Option<u64>) -> String {
    v.map_or("-".into(), |b| format!("{:.1}", b as f64 / 1e9))
}

/// Decimal GB, then GiB: Ollama and macOS tools differ in which they show.
pub fn gb_and_gib(bytes: u64) -> String {
    format!(
        "{:.1} GB ({:.1} GiB)",
        bytes as f64 / 1e9,
        bytes as f64 / 1_073_741_824.0
    )
}

fn think_word(think: bool) -> &'static str {
    if think {
        "on"
    } else {
        "off"
    }
}

impl Report {
    pub fn to_markdown(&self) -> String {
        let mut out = String::new();
        let m = &self.meta;
        // Writing to a String cannot fail.
        let _ = writeln!(out, "# ai-bench report\n");
        let _ = writeln!(
            out,
            "Started {}; finished {}. {} cases, {} trial(s) each, top-K {}, call timeout {} s.",
            m.started_at,
            m.finished_at.as_deref().unwrap_or("not yet"),
            m.cases,
            m.trials,
            m.facts_top_k,
            m.timeout_secs
        );
        if let Some(cap) = m.num_predict {
            let _ = writeln!(out, "\nOutput cap set to {cap} tokens for every task.");
        }
        for load in &m.loads {
            let _ = writeln!(
                out,
                "\nLoad {} at ctx {}: cold {} s, warm {} s.",
                load.model,
                load.num_ctx,
                secs(Some(load.cold_ms)),
                secs(Some(load.warm_ms))
            );
        }
        for skipped in &m.over_budget {
            let _ = writeln!(out, "\n**Over the memory budget:** {skipped}");
        }
        if let Some(why) = &m.aborted {
            let _ = writeln!(out, "\n**Stopped early:** {why}");
        }

        let _ = writeln!(out, "\n## Runs, speed and memory\n");
        let _ = writeln!(out, "| model | task | ctx | think | runs | valid 1st | valid | truncated | cut calls | p50 s | p95 s | out tok/s | max prompt tok | model GB | model GiB | vram GB | rss GB | swap start/peak GB | lowest free |");
        let _ = writeln!(
            out,
            "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"
        );
        for c in &self.cells {
            let _ = writeln!(
                out,
                "| {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {}/{} | {} |",
                c.model,
                c.task,
                c.num_ctx,
                think_word(c.think),
                c.runs,
                pct(c.valid_first_try_rate),
                pct(c.valid_rate),
                pct(c.truncation_rate),
                c.truncated_calls,
                secs(c.latency_p50_ms),
                secs(c.latency_p95_ms),
                c.output_tokens_per_sec
                    .map_or("-".into(), |v| format!("{v:.1}")),
                c.max_prompt_tokens
                    .map_or("-".into(), |v| v.to_string()),
                gb(c.memory.ollama_size_bytes),
                c.memory
                    .ollama_size_bytes
                    .map_or("-".into(), |b| format!("{:.1}", b as f64 / 1_073_741_824.0)),
                gb(c.memory.ollama_size_vram_bytes),
                gb(c.memory.ollama_rss_bytes),
                gb(c.memory.swap_used_start_bytes),
                gb(c.memory.swap_used_peak_bytes),
                c.memory
                    .lowest_free_percent
                    .map_or("-".into(), |p| format!("{p}%")),
            );
        }

        let _ = writeln!(out, "\n## Quality\n");
        for c in &self.cells {
            let mut parts = Vec::new();
            if let Some(fields) = &c.field_accuracy {
                for (name, f) in fields {
                    parts.push(format!("{name} {}/{}", f.right, f.total));
                }
            }
            if let Some(skills) = &c.skills {
                for (name, s) in skills {
                    parts.push(format!(
                        "F1 {name} {}",
                        s.f1.map_or("-".into(), |v| format!("{v:.2}"))
                    ));
                }
            }
            if let Some(n) = c.quotes_checked {
                parts.push(format!("quotes matched {} of {n}", pct(c.quote_match_rate)));
            }
            if let Some(t) = &c.tailor {
                parts.push(format!(
                    "held {}/{} (citations only {}), fact ids valid {} of {}, uncited resume items {}/{}",
                    t.held,
                    t.valid_runs,
                    t.citation_only,
                    pct(t.fact_id_validity_rate),
                    t.cited_ids,
                    t.uncited_items,
                    t.resume_items
                ));
            }
            if let Some(s) = &c.score_spread {
                parts.push(format!(
                    "score spread over trials: mean {:.2}, max {:.2} ({} cases)",
                    s.mean, s.max, s.cases
                ));
            }
            if let Some(p) = &c.pay {
                parts.push(format!(
                    "pay judged with no pay stated {}/{}",
                    p.claims, p.runs_without_pay
                ));
            }
            if let Some(l) = &c.forbidden_text {
                parts.push(format!(
                    "forbidden text reached output {}/{}",
                    l.leaks, l.runs_checked
                ));
            }
            parts.push(format!("reasoning first {}", pct(c.reasoning_first_rate)));
            if c.provider_errors > 0 {
                parts.push(format!("provider errors {}", c.provider_errors));
            }
            let _ = writeln!(
                out,
                "- **{} · {} · ctx {} · think {}** ({}): {}",
                c.model,
                c.task,
                c.num_ctx,
                think_word(c.think),
                c.prompt_version,
                parts.join("; ")
            );
        }

        if let Some(c) = &self.concurrency {
            let _ = writeln!(out, "\n## Two interactive calls at once\n");
            let _ = writeln!(
                out,
                "{} · {} · ctx {}, slot wait {} s, busy {}.",
                c.model, c.task, c.num_ctx, c.slot_wait_secs, c.busy
            );
            for call in &c.calls {
                let _ = writeln!(
                    out,
                    "- {}: {} after {} s",
                    call.case_id,
                    call.outcome,
                    secs(Some(call.finished_after_ms))
                );
            }
        }
        out
    }

    /// Writes `<out>/<name>.json` and `.md`, replacing an earlier partial copy.
    pub fn write(&self, out: &Path, name: &str) -> anyhow::Result<(PathBuf, PathBuf)> {
        std::fs::create_dir_all(out)?;
        let json = out.join(format!("{name}.json"));
        let markdown = out.join(format!("{name}.md"));
        std::fs::write(&json, serde_json::to_string_pretty(self)?)?;
        std::fs::write(&markdown, self.to_markdown())?;
        Ok((json, markdown))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(case: &str, outcome: &str, latency_ms: u64, score: Option<f64>) -> RunRecord {
        RunRecord {
            case_id: case.into(),
            outcome: outcome.into(),
            first_try_valid: outcome == "ok",
            calls: if outcome == "retry_ok" { 2 } else { 1 },
            latency_ms,
            prompt_tokens: Some(if outcome == "retry_ok" { 2_000 } else { 900 }),
            completion_tokens: Some(100),
            score,
            ..RunRecord::default()
        }
    }

    #[test]
    fn a_cell_sums_fixed_runs() {
        let mut first = run("s01", "ok", 1_000, Some(4.2));
        first.fields = BTreeMap::from([("work_mode".into(), true)]);
        first.quotes_checked = Some(4);
        first.quotes_matched = Some(3);
        first.pay_claim = Some(false);
        first.tailor = Some(TailorRecord {
            held: true,
            citation_only: true,
            flags: 1,
            cited_ids: 5,
            unknown_ids: 1,
            resume_items: 3,
            uncited_items: 1,
        });
        let mut second = run("s01", "retry_ok", 3_000, Some(4.8));
        second.fields = BTreeMap::from([("work_mode".into(), false)]);
        second.pay_claim = Some(true);
        second.leaked = Some(false);
        second.tailor = Some(TailorRecord {
            cited_ids: 5,
            resume_items: 2,
            ..TailorRecord::default()
        });
        let truncated = run("s02", "truncated", 2_000, None);
        let offline = run("s03", "queued_local", 0, None);

        let cell = Cell::from_runs(
            "m",
            "job-eval",
            8192,
            false,
            "job-eval/v1",
            &[first, second, truncated, offline],
            Memory::default(),
        );
        assert_eq!(cell.runs, 4);
        assert_eq!(cell.valid_first_try_rate, Some(0.25));
        assert_eq!(cell.valid_rate, Some(0.5));
        assert_eq!(cell.truncation_rate, Some(0.25));
        assert_eq!(cell.provider_errors, 1);
        assert_eq!(cell.calls, 5);
        // The offline run has no latency to count.
        assert_eq!(cell.latency_p50_ms, Some(2_000));
        assert_eq!(cell.latency_p95_ms, Some(3_000));
        assert_eq!(cell.output_tokens_per_sec, Some(50.0));
        // The retried run's prompt tokens are the sum of its two calls.
        assert_eq!(cell.max_prompt_tokens, Some(1_000));
        assert_eq!(
            cell.field_accuracy.unwrap()["work_mode"].accuracy,
            Some(0.5)
        );
        assert_eq!(cell.quote_match_rate, Some(0.75));
        let tailor = cell.tailor.unwrap();
        assert_eq!(tailor.flag_rate, Some(0.5));
        assert_eq!(tailor.citation_only_share, Some(1.0));
        assert_eq!(tailor.fact_id_validity_rate, Some(0.9));
        let spread = cell.score_spread.unwrap();
        assert_eq!(spread.cases, 1);
        assert!((spread.max - 0.6).abs() < 1e-9);
        assert_eq!(
            cell.pay,
            Some(PayScore {
                runs_without_pay: 2,
                claims: 1
            })
        );
        assert_eq!(
            cell.forbidden_text,
            Some(LeakScore {
                runs_checked: 1,
                leaks: 0
            })
        );
    }
}
