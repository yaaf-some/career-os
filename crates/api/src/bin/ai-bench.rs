//! `ai-bench`: runs a golden set against local Ollama models (EVO-10c).
//!
//! ```text
//! cargo run --release -p career-os-api --bin ai-bench -- \
//!   --golden <dir> --models qwen3.5:9b,gemma4:e4b \
//!   --tasks jd-extract,job-score,job-eval,tailor --num-ctx 8192 --think auto
//! ```

use std::{path::PathBuf, process::ExitCode, sync::Arc, time::Duration};

use anyhow::{bail, Context};

use career_os_api::{
    ai::{local::OllamaProvider, AiProvider, AiTask},
    bench::{
        golden::{snapshot, GoldenSet, BENCH_TASKS},
        is_loopback_url,
        run::{run_bench, Options, ThinkSetting},
    },
    config::{is_cloud_model, LocalAiConfig},
};

const HELP: &str = "\
ai-bench: run a golden set against local Ollama models.

  ai-bench --golden <dir> [options]
  ai-bench snapshot --db <backup.db> --data-dir <dir> --golden <dir>

Options:
  --models a,b          Ollama tags (default AI_LOCAL_MODEL, else the app default)
  --tasks a,b           jd-extract, job-score, job-eval, doc-digest, tailor, or none
                        (default all; doc-digest runs only cases that name it)
  --num-ctx n,m         context sizes (default 8192)
  --think a,b           auto, on, off (default auto: what the prompt file says)
  --trials n            runs of each case (default 1)
  --cases a,b           only these case ids
  --facts-top-k n       facts offered to a tailor run (default AI_FACTS_TOP_K, else 25)
  --num-predict n       replace every prompt file's output cap
  --max-model-gb n      skip the rest of a model and context size whose loaded size
                        passes this, in decimal GB (default 0: no budget)
  --probe-concurrency   also start two tailor calls at once
  --out <dir>           reports (default $DATA_DIR/bench/reports)
  --save-replies        keep replies, drafts and flags beside the report (private text)
  --url <url>           Ollama, loopback only (default AI_LOCAL_URL or http://127.0.0.1:11434)
  --max-swap-gb n       stop when swap in use passes this (default 6; 0 turns it off)

`snapshot` renders the candidate inputs into <golden>/inputs/ from a database
backup and the data folder. It opens a copy, never the given file.";

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

fn list(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

/// `--name value` pairs and bare switches. An unknown flag is an error, so a
/// typo cannot silently run the wrong benchmark.
struct Args(Vec<String>);

impl Args {
    fn value(&mut self, name: &str) -> anyhow::Result<Option<String>> {
        let Some(at) = self.0.iter().position(|a| a == name) else {
            return Ok(None);
        };
        if at + 1 >= self.0.len() || self.0[at + 1].starts_with("--") {
            bail!("{name} needs a value");
        }
        let value = self.0.remove(at + 1);
        self.0.remove(at);
        Ok(Some(value))
    }

    fn switch(&mut self, name: &str) -> bool {
        let before = self.0.len();
        self.0.retain(|a| a != name);
        self.0.len() != before
    }

    fn finish(&self) -> anyhow::Result<()> {
        if !self.0.is_empty() {
            bail!("unknown arguments: {}", self.0.join(" "));
        }
        Ok(())
    }
}

async fn run(mut args: Args) -> anyhow::Result<bool> {
    if args.switch("--help") || args.switch("-h") || args.0.is_empty() {
        println!("{HELP}");
        return Ok(true);
    }
    let golden_dir = PathBuf::from(
        args.value("--golden")?
            .context("--golden <dir> is required")?,
    );

    if args.switch("snapshot") {
        let db = PathBuf::from(args.value("--db")?.context("--db is required")?);
        let data_dir = PathBuf::from(
            args.value("--data-dir")?
                .context("--data-dir is required")?,
        );
        args.finish()?;
        snapshot(&db, &data_dir, &golden_dir).await?;
        println!("wrote {}", golden_dir.join("inputs").display());
        return Ok(true);
    }

    let defaults = LocalAiConfig::default();
    let models = list(
        &args
            .value("--models")?
            .or_else(|| env("AI_LOCAL_MODEL"))
            .unwrap_or_else(|| defaults.model.clone()),
    );
    if let Some(cloud) = models.iter().find(|m| is_cloud_model(m)) {
        bail!("{cloud} is an Ollama cloud model: prompts would leave this machine");
    }
    let tasks = match args.value("--tasks")? {
        None => BENCH_TASKS.to_vec(),
        Some(raw) if raw.trim() == "none" => Vec::new(),
        Some(raw) => list(&raw)
            .iter()
            .map(|t| {
                AiTask::parse(t)
                    .filter(|t| BENCH_TASKS.contains(t))
                    .with_context(|| format!("unknown task {t:?}"))
            })
            .collect::<anyhow::Result<_>>()?,
    };
    let num_ctx = match args.value("--num-ctx")? {
        None => vec![defaults.num_ctx],
        Some(raw) => list(&raw)
            .iter()
            .map(|n| {
                n.parse()
                    .with_context(|| format!("--num-ctx: {n:?} is not a number"))
            })
            .collect::<anyhow::Result<Vec<u32>>>()?,
    };
    let think = list(&args.value("--think")?.unwrap_or_else(|| "auto".into()))
        .iter()
        .map(|t| {
            ThinkSetting::parse(t).with_context(|| format!("--think: auto, on or off, not {t:?}"))
        })
        .collect::<anyhow::Result<Vec<_>>>()?;
    let trials: u32 = match args.value("--trials")? {
        None => 1,
        Some(raw) => raw.parse().context("--trials is not a number")?,
    };
    let cases = args.value("--cases")?.map(|c| list(&c)).unwrap_or_default();
    let max_swap_gb: f64 = match args.value("--max-swap-gb")? {
        None => 6.0,
        Some(raw) => raw.parse().context("--max-swap-gb is not a number")?,
    };
    let url = args
        .value("--url")?
        .or_else(|| env("AI_LOCAL_URL"))
        .unwrap_or_else(|| "http://127.0.0.1:11434".into());
    let url = url.trim_end_matches('/').to_string();
    if !is_loopback_url(&url) {
        bail!("the bench only talks to Ollama on this machine, not {url}");
    }
    let out = args
        .value("--out")?
        .map(PathBuf::from)
        .or_else(|| {
            env("DATA_DIR")
                .or_else(|| env("CAREER_OS_DATA_DIR"))
                .map(|d| PathBuf::from(d).join("bench/reports"))
        })
        .context("--out <dir> is required when DATA_DIR is not set")?;
    let facts_top_k = match args
        .value("--facts-top-k")?
        .or_else(|| env("AI_FACTS_TOP_K"))
    {
        None => defaults.facts_top_k,
        Some(raw) => raw
            .trim()
            .parse()
            .context("--facts-top-k is not a number")?,
    };
    let num_predict = args
        .value("--num-predict")?
        .map(|raw| raw.parse::<u32>().context("--num-predict is not a number"))
        .transpose()?;
    let max_model_gb: f64 = match args.value("--max-model-gb")? {
        None => 0.0,
        Some(raw) => raw.parse().context("--max-model-gb is not a number")?,
    };
    let save_replies = args.switch("--save-replies");
    let probe_concurrency = args.switch("--probe-concurrency");
    args.finish()?;
    if models.is_empty() || num_ctx.is_empty() || think.is_empty() || trials == 0 {
        bail!("--models, --num-ctx, --think and --trials cannot be empty");
    }

    let golden = GoldenSet::load(&golden_dir)?;
    let name = format!("report-{}", chrono::Utc::now().format("%Y%m%dT%H%M%SZ"));
    let options = Options {
        models,
        tasks,
        num_ctx,
        think,
        trials,
        cases,
        facts_top_k,
        num_predict,
        max_model_bytes: (max_model_gb > 0.0).then_some((max_model_gb * 1e9) as u64),
        timeout: Duration::from_secs(defaults.timeout_secs),
        slot_wait: Duration::from_secs(defaults.slot_wait_secs),
        probe_concurrency,
        details_dir: save_replies.then(|| out.join(format!("{name}-replies"))),
        host_url: Some(url.clone()),
        max_swap_bytes: (max_swap_gb > 0.0).then_some((max_swap_gb * 1_073_741_824.0) as u64),
    };
    let provider_for = |model: &str| -> Arc<dyn AiProvider> {
        Arc::new(OllamaProvider::new(url.clone(), model.to_string(), 1))
    };
    let report = run_bench(&golden, &options, &provider_for, &mut |partial| {
        partial.write(&out, &name).map(|_| ())
    })
    .await?;
    let (json, markdown) = report.write(&out, &name)?;
    println!("\n{}", report.to_markdown());
    println!("wrote {} and {}", markdown.display(), json.display());
    Ok(report.meta.aborted.is_none())
}

#[tokio::main]
async fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::new("warn"))
        .init();
    match run(Args(std::env::args().skip(1).collect())).await {
        Ok(true) => ExitCode::SUCCESS,
        // The run stopped early; the partial report says why.
        Ok(false) => ExitCode::from(2),
        Err(err) => {
            eprintln!("ai-bench: {err:#}");
            ExitCode::FAILURE
        }
    }
}
