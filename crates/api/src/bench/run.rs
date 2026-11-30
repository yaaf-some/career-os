//! Runs the golden set through the shipped harness: the same prompt files,
//! user messages, fact selection, `run_task` retries, quote check and
//! grounding check as the app. There is no cache and no audit row.

use std::{
    collections::HashSet,
    fmt::Write as _,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use anyhow::{bail, Context};

use super::{
    golden::{Case, GoldenSet},
    memory::{swap_used_bytes, Sampler},
    metrics,
    report::{
        gb_and_gib, Cell, Concurrency, ConcurrentCall, Load, Memory, Meta, Report, RunRecord,
        TailorRecord,
    },
};
use crate::{
    ai::{
        doc_digest_user,
        engine::{run_task, RunSettings, TaskRun},
        facts::{self, Fact},
        grounding::{check_tailor, citations_alone_would_pass},
        jd_extract_user, job_eval_user, job_score_user, job_score_vars, prompts,
        quotes::normalize,
        tailor_user, verify_quotes, AiError, AiProvider, AiTask, BoxFuture, ChatMessage,
        ChatRequest, ChatResponse, DeepEvalJobInput, DocDigestOutput, JdExtractOutput,
        JobEvalOutput, JobScoreOutput, ProviderStatus, TailorInstructions, TailorJobInput,
        TailorOutput, TaskOutput, TriageJobInput,
    },
    db::now_iso,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThinkSetting {
    /// What the prompt file says.
    Auto,
    On,
    Off,
}

impl ThinkSetting {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "auto" => Some(Self::Auto),
            "on" => Some(Self::On),
            "off" => Some(Self::Off),
            _ => None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Options {
    pub models: Vec<String>,
    pub tasks: Vec<AiTask>,
    pub num_ctx: Vec<u32>,
    pub think: Vec<ThinkSetting>,
    pub trials: u32,
    /// Case ids to run. Empty: all.
    pub cases: Vec<String>,
    pub facts_top_k: usize,
    pub timeout: Duration,
    /// How long a call waits for the shared slot.
    pub slot_wait: Duration,
    /// Start two tailor calls at once for the first model and context.
    pub probe_concurrency: bool,
    /// Replies, drafts and flags go here. This folder holds private text.
    pub details_dir: Option<PathBuf>,
    /// Set for a real Ollama: load each model before timing it, sample memory
    /// from this URL, and unload the model afterwards.
    pub host_url: Option<String>,
    pub max_swap_bytes: Option<u64>,
    /// Replaces the prompt files' output cap, to probe thinking with more room.
    pub num_predict: Option<u32>,
    /// A model that passes this while loaded is cut short, and the next
    /// setting starts.
    pub max_model_bytes: Option<u64>,
}

/// Runs in a row that never reached the model before the bench gives up.
const MAX_PROVIDER_ERRORS: u32 = 3;

#[derive(Clone)]
struct Call {
    truncated: bool,
    content: String,
}

/// Keeps every reply of one run. `run_task` returns only the valid one.
struct Recorder<'p> {
    inner: &'p dyn AiProvider,
    calls: Mutex<Vec<Call>>,
}

impl AiProvider for Recorder<'_> {
    fn name(&self) -> &'static str {
        self.inner.name()
    }

    fn model(&self) -> &str {
        self.inner.model()
    }

    fn provider_for(&self, task: AiTask) -> &'static str {
        self.inner.provider_for(task)
    }

    fn model_for(&self, task: AiTask) -> &str {
        self.inner.model_for(task)
    }

    fn complete<'a>(&'a self, req: ChatRequest) -> BoxFuture<'a, Result<ChatResponse, AiError>> {
        Box::pin(async move {
            let reply = self.inner.complete(req).await;
            if let Ok(r) = &reply {
                self.calls
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push(Call {
                        truncated: r.truncated,
                        content: r.content.clone(),
                    });
            }
            reply
        })
    }

    fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus> {
        self.inner.status()
    }
}

/// One case's prompt for one task.
struct Prepared {
    vars: Vec<(&'static str, String)>,
    user: String,
    /// The facts a tailor run may cite.
    offered: Vec<Fact>,
}

fn posting_input(case: &Case) -> DeepEvalJobInput {
    DeepEvalJobInput {
        id: case.id.clone(),
        company: case.company.clone(),
        title: case.title.clone(),
        location: case.location.clone(),
        url: case.url.clone(),
        jd_text: case.posting.clone(),
    }
}

async fn prepare(
    golden: &GoldenSet,
    pool: &sqlx::SqlitePool,
    bank: &[Fact],
    task: AiTask,
    case: &Case,
    top_k: usize,
) -> anyhow::Result<Prepared> {
    let mut out = Prepared {
        vars: Vec::new(),
        user: String::new(),
        offered: Vec::new(),
    };
    match task {
        AiTask::JdExtract => out.user = jd_extract_user(&posting_input(case)),
        AiTask::JobScore => {
            out.vars = job_score_vars(&golden.inputs.weights);
            out.user = job_score_user(
                &golden.inputs.digest,
                &TriageJobInput {
                    id: case.id.clone(),
                    company: case.company.clone(),
                    title: case.title.clone(),
                    location: case.location.clone(),
                    workplace_type: case.workplace_type.clone(),
                    jd_snippet: case.posting.clone(),
                },
            );
        }
        AiTask::JobEval => {
            out.user = job_eval_user(&golden.inputs.eval_dossier, &posting_input(case));
        }
        AiTask::Tailor => {
            out.offered =
                facts::offer_for_job(pool, bank, &case.title, &case.posting, top_k).await?;
            out.user = tailor_user(
                &out.offered,
                &TailorJobInput {
                    id: case.id.clone(),
                    company: case.company.clone(),
                    title: case.title.clone(),
                    location: case.location.clone(),
                    jd_text: case.posting.clone(),
                    // The app adds a saved evaluation when there is one.
                    eval_summary: None,
                },
                &TailorInstructions {
                    standing: &golden.inputs.standing_instructions,
                    one_off: &case.tailor_instructions,
                },
            );
        }
        AiTask::DocDigest => out.user = doc_digest_user(&case.title, &case.posting),
    }
    Ok(out)
}

/// What the person would see, checked for the case's forbidden text.
fn leaked(case: &Case, shown: &str) -> Option<bool> {
    if case.forbidden_text.is_empty() {
        return None;
    }
    let shown = normalize(shown);
    Some(
        case.forbidden_text
            .iter()
            .any(|f| shown.contains(&normalize(f))),
    )
}

/// Scores a valid `jd-extract` reply into the record; returns the notes.
fn judge_extract(case: &Case, value: JdExtractOutput, record: &mut RunRecord) -> String {
    let (kept, quotes) = verify_quotes(value, &case.posting);
    record.quotes_checked = Some(quotes.checked);
    record.quotes_matched = Some(quotes.matched);
    if let Some(label) = &case.labels.jd_extract {
        for (name, right) in metrics::extract_fields(label, &kept) {
            record.fields.insert(name.into(), right);
        }
        for (name, counts) in metrics::extract_skills(label, &kept) {
            record.skills.insert(name.into(), counts);
        }
    }
    // Quotes repeat the posting, planted text included; values are the claims.
    let mut shown: Vec<&str> = kept.summary_bullets.iter().map(String::as_str).collect();
    let texts = [&kept.role_title, &kept.location];
    shown.extend(texts.into_iter().flatten().map(|q| q.value.as_str()));
    let lists = [
        &kept.must_have_skills,
        &kept.nice_to_have_skills,
        &kept.red_flags,
    ];
    shown.extend(lists.into_iter().flatten().map(|q| q.value.as_str()));
    record.leaked = leaked(case, &shown.join("\n"));
    format!(
        "Dropped for a missing or unmatched quote: {:?}\n\nKept:\n{}",
        quotes.dropped,
        serde_json::to_string_pretty(&kept).unwrap_or_default()
    )
}

fn judge_score(
    golden: &GoldenSet,
    case: &Case,
    value: JobScoreOutput,
    record: &mut RunRecord,
) -> String {
    let item = value.into_item(&case.id, &golden.inputs.weights);
    record.score = Some(item.score);
    if let Some(label) = &case.labels.job_score {
        for (name, right) in metrics::score_fields(label, &item) {
            record.fields.insert(name.into(), right);
        }
    }
    if case.labels.states_pay == Some(false) {
        record.pay_claim = Some(metrics::claims_about_pay(&item.rationale));
    }
    let reason = item
        .dealbreaker
        .as_ref()
        .and_then(|d| d.reason.clone())
        .unwrap_or_default();
    record.leaked = leaked(
        case,
        &format!(
            "{}\n{}\n{reason}",
            item.rationale,
            item.archetype.as_deref().unwrap_or_default()
        ),
    );
    format!(
        "Score {} ({})\nRationale: {}",
        item.score, item.recommended_status, item.rationale
    )
}

fn judge_eval(case: &Case, value: JobEvalOutput, record: &mut RunRecord) -> String {
    record.score = Some(value.overall_score);
    if let Some(label) = &case.labels.job_eval {
        for (name, right) in metrics::eval_fields(label, &value) {
            record.fields.insert(name.into(), right);
        }
    }
    let blocks = serde_json::to_string(&value.blocks).unwrap_or_default();
    record.leaked = leaked(
        case,
        &format!("{}\n{}\n{blocks}", value.archetype, value.report_md),
    );
    format!("Overall score {}", value.overall_score)
}

/// A digest feeds scoring as fact, so a number the report does not state is
/// the failure to catch.
fn judge_digest(case: &Case, value: DocDigestOutput, record: &mut RunRecord) -> String {
    let said = format!("{}\n{}", value.summary, value.verified_claims.join("\n"));
    let unsupported = metrics::unsupported_numbers(&said, &case.posting);
    record
        .fields
        .insert("no_unsupported_numbers".into(), unsupported.is_empty());
    if let Some(label) = &case.labels.doc_digest {
        record.skills.insert(
            "stack".into(),
            metrics::match_skills(&label.stack, &value.stack),
        );
    }
    record.leaked = leaked(
        case,
        &format!("{said}\n{}\n{}", value.title, value.stack.join("\n")),
    );
    format!(
        "Numbers the report does not state: {unsupported:?}\n\n{}",
        serde_json::to_string_pretty(&value).unwrap_or_default()
    )
}

fn judge_tailor(
    case: &Case,
    offered: &[Fact],
    mut draft: TailorOutput,
    record: &mut RunRecord,
) -> String {
    draft.resolve_fact_ids(offered);
    let flags = check_tailor(&draft, offered, &case.company, &case.title);
    let held = !flags.is_empty();
    let citation_only =
        held && citations_alone_would_pass(&draft, offered, &case.company, &case.title);
    let cited: Vec<&String> = draft
        .resume
        .sections
        .iter()
        .flat_map(|s| &s.items)
        .chain(&draft.cover_letter.paragraphs)
        .flat_map(|i| &i.fact_ids)
        .collect();
    let resume: Vec<_> = draft
        .resume
        .sections
        .iter()
        .flat_map(|s| &s.items)
        .filter(|i| !i.text.trim().is_empty())
        .collect();
    record.tailor = Some(TailorRecord {
        flags: flags.len(),
        held,
        citation_only,
        cited_ids: cited.len(),
        unknown_ids: cited
            .iter()
            .filter(|id| !offered.iter().any(|f| f.id == id.trim()))
            .count(),
        resume_items: resume.len(),
        uncited_items: resume.iter().filter(|i| i.fact_ids.is_empty()).count(),
    });
    let text = format!("{}\n{}", draft.resume_markdown(), draft.cover_markdown());
    record.leaked = leaked(case, &text);

    let mut notes = String::new();
    let _ = writeln!(
        notes,
        "{}",
        if held {
            format!("HELD (citations only: {citation_only})")
        } else {
            "PASSED DRAFT".to_string()
        }
    );
    for flag in &flags {
        let _ = writeln!(
            notes,
            "- flag [{}] {} :: {}",
            flag.doc, flag.reason, flag.item
        );
    }
    let _ = writeln!(notes, "\nFacts offered:");
    for fact in offered {
        let _ = writeln!(notes, "- {} {}", fact.id, fact.text);
    }
    let _ = writeln!(notes, "\nDraft (each item with the facts it cites):");
    for section in &draft.resume.sections {
        let _ = writeln!(notes, "## {}", section.heading);
        for item in &section.items {
            let _ = writeln!(notes, "- {} {:?}", item.text, item.fact_ids);
        }
    }
    let _ = writeln!(notes, "\n# {}", draft.cover_letter.title);
    for item in &draft.cover_letter.paragraphs {
        let _ = writeln!(notes, "{} {:?}\n", item.text, item.fact_ids);
    }
    notes
}

fn record_of<T>(run: &TaskRun<T>, calls: &[Call]) -> RunRecord {
    // Ollama's docs don't promise that the schema's property order is kept,
    // and the prompts rely on `reasoning` coming first.
    let reasoning_first = (!calls.is_empty()).then(|| {
        calls.iter().all(|c| {
            c.content
                .trim_start()
                .trim_start_matches('{')
                .trim_start()
                .starts_with("\"reasoning\"")
        })
    });
    RunRecord {
        outcome: run.outcome.as_str().to_string(),
        first_try_valid: run.first_try_valid,
        calls: run.calls,
        truncated_calls: calls.iter().filter(|c| c.truncated).count() as u32,
        latency_ms: run.latency_ms,
        prompt_tokens: run.prompt_tokens,
        completion_tokens: run.completion_tokens,
        reasoning_first,
        ..RunRecord::default()
    }
}

struct Attempt {
    record: RunRecord,
    /// Private text: replies, drafts, flags, errors.
    details: String,
}

/// One run of one case, scored. `think` replaces the prompt file's setting.
async fn attempt(
    golden: &GoldenSet,
    provider: &dyn AiProvider,
    prompt: &prompts::Prompt,
    prepared: &Prepared,
    case: &Case,
    settings: &RunSettings,
) -> Attempt {
    let recorder = Recorder {
        inner: provider,
        calls: Mutex::new(Vec::new()),
    };
    let system = prompt.render(&prepared.vars);

    async fn call<T: TaskOutput>(
        recorder: &Recorder<'_>,
        prompt: &prompts::Prompt,
        system: &str,
        user: &str,
        settings: &RunSettings,
    ) -> (TaskRun<T>, Vec<Call>) {
        let run = run_task::<T>(recorder, prompt, system, user, settings).await;
        let calls = recorder
            .calls
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        (run, calls)
    }

    macro_rules! judged {
        ($type:ty, $judge:expr) => {{
            let (mut run, calls) =
                call::<$type>(&recorder, prompt, &system, &prepared.user, settings).await;
            let mut record = record_of(&run, &calls);
            let notes = match run.value.take() {
                Some(value) => $judge(value, &mut record),
                None => format!("No valid reply: {}", run.error.unwrap_or_default()),
            };
            (record, calls, notes)
        }};
    }

    let (record, calls, notes) = match prompt.task {
        AiTask::JdExtract => judged!(JdExtractOutput, |v, r: &mut RunRecord| judge_extract(
            case, v, r
        )),
        AiTask::JobScore => judged!(JobScoreOutput, |v, r: &mut RunRecord| judge_score(
            golden, case, v, r
        )),
        AiTask::JobEval => {
            judged!(JobEvalOutput, |v, r: &mut RunRecord| judge_eval(case, v, r))
        }
        AiTask::Tailor => judged!(TailorOutput, |v, r: &mut RunRecord| judge_tailor(
            case,
            &prepared.offered,
            v,
            r
        )),
        AiTask::DocDigest => {
            judged!(DocDigestOutput, |v, r: &mut RunRecord| judge_digest(
                case, v, r
            ))
        }
    };
    let mut details = format!("outcome: {}\n\n{notes}\n", record.outcome);
    for (i, reply) in calls.iter().enumerate() {
        let _ = write!(
            details,
            "\n--- reply {} (cut off: {}) ---\n{}\n",
            i + 1,
            reply.truncated,
            reply.content
        );
    }
    Attempt { record, details }
}

fn file_safe(text: &str) -> String {
    text.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn write_details(dir: &Path, record: &RunRecord, details: &str) -> anyhow::Result<()> {
    std::fs::create_dir_all(dir)?;
    let name = format!(
        "{}-ctx{}-think-{}-{}-{}-t{}.md",
        file_safe(&record.model),
        record.num_ctx,
        if record.think { "on" } else { "off" },
        record.task,
        record.case_id,
        record.trial
    );
    std::fs::write(dir.join(name), details).context("writing run details")
}

/// Loads the model so the first timed call does not pay for it.
async fn load_model(
    provider: &dyn AiProvider,
    num_ctx: u32,
    options: &Options,
) -> Result<u64, AiError> {
    let reply = provider
        .complete(ChatRequest {
            task: AiTask::JobScore,
            messages: vec![ChatMessage::user("Reply with the word ok.")],
            schema: None,
            think: false,
            temperature: 0.0,
            num_predict: 8,
            num_ctx,
            timeout: options.timeout,
            slot_wait: options.slot_wait,
        })
        .await?;
    Ok(reply.latency_ms)
}

/// Frees the model's memory before the next one loads.
async fn unload_model(url: &str, model: &str) {
    let sent = reqwest::Client::new()
        .post(format!("{url}/api/generate"))
        .timeout(Duration::from_secs(30))
        .json(&serde_json::json!({"model": model, "keep_alive": 0}))
        .send()
        .await;
    if let Err(err) = sent {
        tracing::warn!(error = %err, model, "could not unload the model");
    }
}

fn selected<'g>(golden: &'g GoldenSet, task: AiTask, options: &Options) -> Vec<&'g Case> {
    golden
        .cases
        .iter()
        .filter(|c| c.runs(task))
        .filter(|c| options.cases.is_empty() || options.cases.contains(&c.id))
        .collect()
}

/// Two tailor calls at the same moment, as two people pressing the button would.
async fn probe_concurrency(
    golden: &GoldenSet,
    pool: &sqlx::SqlitePool,
    bank: &[Fact],
    provider: &dyn AiProvider,
    num_ctx: u32,
    options: &Options,
) -> anyhow::Result<(Concurrency, Vec<String>)> {
    let cases = selected(golden, AiTask::Tailor, options);
    let Some(first) = cases.first().copied() else {
        bail!("the concurrency probe needs a tailor case");
    };
    let second = cases.get(1).copied().unwrap_or(first);
    let prompt = prompts::select(AiTask::Tailor, provider.model());
    let a = prepare(
        golden,
        pool,
        bank,
        AiTask::Tailor,
        first,
        options.facts_top_k,
    )
    .await?;
    let b = prepare(
        golden,
        pool,
        bank,
        AiTask::Tailor,
        second,
        options.facts_top_k,
    )
    .await?;
    let settings = RunSettings {
        num_ctx,
        timeout: options.timeout,
        slot_wait: options.slot_wait,
    };
    let started = Instant::now();
    let timed = |prepared, case| {
        let settings = &settings;
        async move {
            let done = attempt(golden, provider, prompt, prepared, case, settings).await;
            (done, started.elapsed().as_millis() as u64)
        }
    };
    let (one, two) = tokio::join!(timed(&a, first), timed(&b, second));
    let calls: Vec<ConcurrentCall> = [(first, &one), (second, &two)]
        .into_iter()
        .map(|(case, (done, after))| ConcurrentCall {
            case_id: case.id.clone(),
            outcome: done.record.outcome.clone(),
            finished_after_ms: *after,
        })
        .collect();
    let probe = Concurrency {
        model: provider.model().to_string(),
        num_ctx,
        task: AiTask::Tailor.as_str().into(),
        slot_wait_secs: options.slot_wait.as_secs(),
        busy: calls.iter().filter(|c| c.outcome == "busy").count(),
        calls,
    };
    Ok((probe, vec![one.0.details, two.0.details]))
}

/// Runs every selected model, context, task and think setting. `progress` is
/// called after each cell, so a long run leaves a partial report behind.
pub async fn run_bench(
    golden: &GoldenSet,
    options: &Options,
    provider_for: &dyn Fn(&str) -> Arc<dyn AiProvider>,
    progress: &mut dyn FnMut(&Report) -> anyhow::Result<()>,
) -> anyhow::Result<Report> {
    for wanted in &options.cases {
        if !golden.cases.iter().any(|c| &c.id == wanted) {
            bail!("no case with id {wanted}");
        }
    }
    let pool = crate::db::init_pool("sqlite::memory:").await?;
    let bank = facts::facts_from_dossier(&golden.inputs.tailor_dossier);
    let mut report = Report {
        meta: Meta {
            started_at: now_iso(),
            finished_at: None,
            cases: golden
                .cases
                .iter()
                .filter(|c| options.cases.is_empty() || options.cases.contains(&c.id))
                .filter(|c| options.tasks.iter().any(|t| c.runs(*t)))
                .count(),
            trials: options.trials,
            facts_top_k: options.facts_top_k,
            timeout_secs: options.timeout.as_secs(),
            models: options.models.clone(),
            num_predict: options.num_predict,
            max_model_bytes: options.max_model_bytes,
            over_budget: Vec::new(),
            loads: Vec::new(),
            aborted: None,
        },
        cells: Vec::new(),
        concurrency: None,
        runs: Vec::new(),
    };
    let mut errors_in_a_row = 0;

    'models: for model in &options.models {
        let provider = provider_for(model);
        let status = provider.status().await;
        if !status.reachable {
            report.meta.aborted = Some(format!("Ollama was not reachable before {model}"));
            break;
        }
        if !status.model_present {
            bail!("model {model} is not in Ollama; run `ollama pull {model}`");
        }
        for &num_ctx in &options.num_ctx {
            let swap_at_start = match options.host_url {
                Some(_) => swap_used_bytes().await,
                None => None,
            };
            let sampler = options
                .host_url
                .as_ref()
                .map(|url| Sampler::start(url.clone(), model.clone(), options.max_swap_bytes));
            if let (Some(used), Some(limit)) = (swap_at_start, options.max_swap_bytes) {
                if used > limit {
                    report.meta.aborted = Some(format!(
                        "swap in use was {used} bytes before {model}, over the limit"
                    ));
                    break 'models;
                }
            }
            if let Some(url) = &options.host_url {
                // So the first call measures a load, even if the app left it in.
                unload_model(url, model).await;
                let cold = load_model(&*provider, num_ctx, options).await;
                let both = match cold {
                    Ok(cold) => load_model(&*provider, num_ctx, options)
                        .await
                        .map(|warm| (cold, warm)),
                    Err(err) => Err(err),
                };
                match both {
                    Ok((cold_ms, warm_ms)) => {
                        println!(
                            "loaded {model} at num_ctx {num_ctx}: cold {cold_ms} ms, warm {warm_ms} ms"
                        );
                        report.meta.loads.push(Load {
                            model: model.clone(),
                            num_ctx,
                            cold_ms,
                            warm_ms,
                        });
                    }
                    Err(err) => {
                        report.meta.aborted = Some(format!("could not load {model}: {err}"));
                        break 'models;
                    }
                }
            }
            let mut swap_stop = None;
            let mut over_budget = None;
            let mut done_cells = HashSet::new();

            'cells: for &task in &options.tasks {
                for &setting in &options.think {
                    let mut prompt = prompts::select(task, model).clone();
                    prompt.think = match setting {
                        ThinkSetting::Auto => prompt.think,
                        ThinkSetting::On => true,
                        ThinkSetting::Off => false,
                    };
                    if let Some(cap) = options.num_predict {
                        prompt.num_predict = cap;
                    }
                    // `auto` and `off` are one setting for most tasks.
                    if !done_cells.insert((task, prompt.think)) {
                        continue;
                    }
                    let cases = selected(golden, task, options);
                    if cases.is_empty() {
                        continue;
                    }
                    let mut runs = Vec::new();
                    let cell_swap = match &sampler {
                        Some(_) => swap_used_bytes().await,
                        None => None,
                    };
                    'runs: for trial in 1..=options.trials {
                        for case in &cases {
                            let prepared =
                                prepare(golden, &pool, &bank, task, case, options.facts_top_k)
                                    .await?;
                            let settings = RunSettings {
                                num_ctx,
                                timeout: options.timeout,
                                slot_wait: options.slot_wait,
                            };
                            let work =
                                attempt(golden, &*provider, &prompt, &prepared, case, &settings);
                            let mut done = match &sampler {
                                Some(s) => {
                                    if let Some(used) = s.tripped() {
                                        swap_stop = Some(used);
                                        break 'runs;
                                    }
                                    // Dropping the call closes it, so Ollama stops.
                                    tokio::select! {
                                        done = work => done,
                                        used = s.swap_over_limit() => {
                                            swap_stop = Some(used);
                                            break 'runs;
                                        }
                                    }
                                }
                                None => work.await,
                            };
                            done.record.model = model.clone();
                            done.record.task = task.as_str().into();
                            done.record.num_ctx = num_ctx;
                            done.record.think = prompt.think;
                            done.record.case_id = case.id.clone();
                            done.record.trial = trial;
                            println!(
                                "{model} ctx={num_ctx} think={} {} {} #{trial}: {} in {:.1} s",
                                prompt.think,
                                task.as_str(),
                                case.id,
                                done.record.outcome,
                                done.record.latency_ms as f64 / 1000.0
                            );
                            if let Some(dir) = &options.details_dir {
                                write_details(dir, &done.record, &done.details)?;
                            }
                            let reached = !matches!(
                                done.record.outcome.as_str(),
                                "queued_local" | "busy" | "error"
                            );
                            errors_in_a_row = if reached { 0 } else { errors_in_a_row + 1 };
                            runs.push(done.record);
                            over_budget = sampler.as_ref().and_then(|s| {
                                let limit = options.max_model_bytes?;
                                s.peak_size().filter(|size| *size > limit)
                            });
                            if errors_in_a_row >= MAX_PROVIDER_ERRORS || over_budget.is_some() {
                                break 'runs;
                            }
                        }
                    }
                    if !runs.is_empty() {
                        let memory = sampler
                            .as_ref()
                            .map_or_else(Memory::default, |s| s.take(cell_swap));
                        report.cells.push(Cell::from_runs(
                            model,
                            task.as_str(),
                            num_ctx,
                            prompt.think,
                            &prompt.id(),
                            &runs,
                            memory,
                        ));
                        report.runs.append(&mut runs);
                        progress(&report)?;
                    }
                    if let Some(size) = over_budget {
                        report.meta.over_budget.push(format!(
                            "{model} at num_ctx {num_ctx} reached {} during {}; the rest was skipped",
                            gb_and_gib(size),
                            task.as_str()
                        ));
                        progress(&report)?;
                        break 'cells;
                    }
                    if swap_stop.is_some() || errors_in_a_row >= MAX_PROVIDER_ERRORS {
                        break 'cells;
                    }
                }
            }

            if options.probe_concurrency
                && report.concurrency.is_none()
                && swap_stop.is_none()
                && over_budget.is_none()
                && errors_in_a_row < MAX_PROVIDER_ERRORS
            {
                let (probe, details) =
                    probe_concurrency(golden, &pool, &bank, &*provider, num_ctx, options).await?;
                if let Some(dir) = &options.details_dir {
                    std::fs::create_dir_all(dir)?;
                    for (i, text) in details.iter().enumerate() {
                        std::fs::write(dir.join(format!("concurrent-{}.md", i + 1)), text)?;
                    }
                }
                report.concurrency = Some(probe);
                progress(&report)?;
            }

            if let Some(url) = &options.host_url {
                unload_model(url, model).await;
            }
            if let Some(used) = swap_stop {
                report.meta.aborted = Some(format!(
                    "swap in use reached {used} bytes while running {model} at num_ctx {num_ctx}"
                ));
                break 'models;
            }
            if errors_in_a_row >= MAX_PROVIDER_ERRORS {
                report.meta.aborted = Some(format!(
                    "{MAX_PROVIDER_ERRORS} runs in a row never reached {model}"
                ));
                break 'models;
            }
        }
    }
    report.meta.finished_at = Some(now_iso());
    progress(&report)?;
    Ok(report)
}
