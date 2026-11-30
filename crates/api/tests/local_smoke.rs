//! Runs every task once against a real Ollama, with invented input. Skipped by
//! default; on the host:
//!
//! ```text
//! AI_LOCAL_URL=http://127.0.0.1:11434 \
//!   cargo test -p career-os-api --test local_smoke -- --ignored --nocapture
//! ```
//!
//! `AI_LOCAL_MODEL` picks another model. It checks that each reply passes
//! validation; it does not judge the answers (that is the bench's job).

use std::time::Duration;

use career_os_api::{
    ai::{
        doc_digest_user,
        engine::{run_task, RunSettings},
        facts::facts_from_dossier,
        grounding::check_tailor,
        jd_extract_user, job_eval_user, job_score_user, job_score_vars,
        local::OllamaProvider,
        prompts, tailor_user, verify_quotes, AiProvider, DeepEvalJobInput, DocDigestOutput,
        JdExtractOutput, JobEvalOutput, JobScoreOutput, TailorInstructions, TailorJobInput,
        TailorOutput, TaskOutput, TriageJobInput,
    },
    config::LocalAiConfig,
    profile::ScoringWeights,
};

const POSTING: &str = "Example Co is hiring a Platform Engineer. Remote within the US. \
You will run Kubernetes clusters and write Rust services. You need 5+ years of experience \
with Kubernetes. The salary range is $150,000 to $180,000. Nice to have: Terraform.";

const DOSSIER: &str = "## Experience (source_file: profile/experience.md)\n\
- Platform Engineer at Sample Labs from 2020 to 2024.\n\
- Operated 12 Kubernetes clusters in production.\n\
- Built a Rust service that handles 2,000 requests per second.\n";

async fn run<T: TaskOutput>(provider: &OllamaProvider, vars: &[(&str, String)], user: &str) -> T {
    let defaults = LocalAiConfig::default();
    let prompt = prompts::select(T::TASK, provider.model());
    let out = run_task::<T>(
        provider,
        prompt,
        &prompt.render(vars),
        user,
        &RunSettings {
            num_ctx: defaults.num_ctx,
            timeout: Duration::from_secs(defaults.timeout_secs),
            slot_wait: Duration::from_secs(defaults.slot_wait_secs),
        },
    )
    .await;
    println!(
        "{} {} outcome={} first_try={} calls={} latency_ms={} prompt_tokens={:?} completion_tokens={:?}",
        out.model,
        out.prompt_version,
        out.outcome.as_str(),
        out.first_try_valid,
        out.calls,
        out.latency_ms,
        out.prompt_tokens,
        out.completion_tokens,
    );
    // Ollama's docs don't promise that the schema's property order is kept,
    // and the prompts rely on `reasoning` coming first.
    if let Some(raw) = &out.raw {
        let first = raw.trim_start().trim_start_matches('{').trim_start();
        println!("  reasoning_first={}", first.starts_with("\"reasoning\""));
    }
    let error = out.error.clone();
    out.value
        .unwrap_or_else(|| panic!("{}: {error:?}", out.prompt_version))
}

#[tokio::test]
#[ignore = "needs a running Ollama with the model pulled (AI_LOCAL_URL)"]
async fn every_task_returns_valid_output_from_a_real_model() {
    let url = std::env::var("AI_LOCAL_URL").expect("set AI_LOCAL_URL");
    let model = std::env::var("AI_LOCAL_MODEL").unwrap_or_else(|_| LocalAiConfig::default().model);
    let provider = OllamaProvider::new(url.trim_end_matches('/').to_string(), model, 1);
    let status = provider.status().await;
    assert!(status.reachable, "Ollama is not reachable");
    assert!(status.model_present, "run `ollama pull {}`", status.model);

    let job = DeepEvalJobInput {
        id: "smoke-1".into(),
        company: "Example Co".into(),
        title: "Platform Engineer".into(),
        location: Some("Remote".into()),
        url: "https://jobs.example.com/1".into(),
        jd_text: POSTING.into(),
    };

    let weights = ScoringWeights::default();
    let score: JobScoreOutput = run(
        &provider,
        &job_score_vars(&weights),
        &job_score_user(
            DOSSIER,
            &TriageJobInput {
                id: job.id.clone(),
                company: job.company.clone(),
                title: job.title.clone(),
                location: job.location.clone(),
                workplace_type: Some("remote".into()),
                jd_snippet: job.jd_text.clone(),
            },
        ),
    )
    .await;
    println!("score: {}", score.into_item(&job.id, &weights).score);

    let _: JobEvalOutput = run(&provider, &[], &job_eval_user(DOSSIER, &job)).await;
    let _: DocDigestOutput = run(&provider, &[], &doc_digest_user("Cluster move", DOSSIER)).await;

    let extract: JdExtractOutput = run(&provider, &[], &jd_extract_user(&job)).await;
    let (_, quotes) = verify_quotes(extract, POSTING);
    println!(
        "quotes: {}/{} matched, dropped {:?}",
        quotes.matched, quotes.checked, quotes.dropped
    );

    let offered = facts_from_dossier(DOSSIER);
    let tailored: TailorOutput = run(
        &provider,
        &[],
        &tailor_user(
            &offered,
            &TailorJobInput {
                id: job.id.clone(),
                company: job.company.clone(),
                title: job.title.clone(),
                location: job.location.clone(),
                jd_text: job.jd_text.clone(),
                eval_summary: None,
            },
            &TailorInstructions::default(),
        ),
    )
    .await;
    let flags = check_tailor(&tailored, &offered, &job.company, &job.title);
    println!("grounding flags: {flags:#?}");
}
