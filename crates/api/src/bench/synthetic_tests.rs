//! The bench over the invented golden set, offline: a canned provider answers
//! from `bench/golden-synthetic/canned/`, and the mock answers the rest. This
//! checks the metric math and the report shape. It says nothing about a model.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use serde_json::Value;

use super::{
    golden::{snapshot, GoldenSet, BENCH_TASKS},
    report::{Report, RunRecord},
    run::{run_bench, Options, ThinkSetting},
};
use crate::ai::{
    local::{fake_ollama, OllamaProvider},
    mock::mock_reply,
    AiError, AiProvider, AiTask, BoxFuture, ChatRequest, ChatResponse, ProviderStatus,
};

fn synthetic_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("bench/golden-synthetic")
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ai-bench-test-{name}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Replies per `(case, task)`, taken in order; the last one repeats.
#[derive(Default)]
struct Canned {
    taken: Mutex<HashMap<(String, AiTask), usize>>,
    requests: Mutex<Vec<(AiTask, bool, u32)>>,
}

fn case_of(user: &str) -> String {
    // A digest is of a document, which has a title and no job id.
    if user.starts_with("PROJECT_DOC_TITLE: ") {
        return "d01".into();
    }
    user.lines()
        .find_map(|l| {
            l.strip_prefix("JOB_ID: ")
                .or_else(|| l.strip_prefix("TAILOR_JOB_ID: "))
        })
        .expect("a job id in the prompt")
        .to_string()
}

/// `"@text"` in a canned reply stands for the alias this run gave that fact.
fn with_aliases(value: &mut Value, user: &str) {
    match value {
        Value::String(s) => {
            if let Some(needle) = s.strip_prefix('@') {
                let line = user
                    .lines()
                    .find(|l| l.starts_with("[F") && l.contains(needle))
                    .unwrap_or_else(|| panic!("fact not offered: {needle}\n{user}"));
                *s = line[1..line.find(']').unwrap()].to_string();
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|v| with_aliases(v, user)),
        Value::Object(map) => map.values_mut().for_each(|v| with_aliases(v, user)),
        _ => {}
    }
}

impl Canned {
    fn reply(&self, task: AiTask, user: &str) -> (String, bool) {
        let case = case_of(user);
        let file = synthetic_dir().join(format!("canned/{case}.{}.json", task.as_str()));
        let Ok(raw) = std::fs::read_to_string(file) else {
            return (mock_reply(task, user).to_string(), false);
        };
        let steps: Vec<Value> = serde_json::from_str(&raw).unwrap();
        let mut taken = self.taken.lock().unwrap();
        let at = taken.entry((case, task)).or_insert(0);
        let mut step = steps[(*at).min(steps.len() - 1)].clone();
        *at += 1;
        if let Some(text) = step["truncated"].as_str() {
            return (text.to_string(), true);
        }
        if let Some(text) = step["raw"].as_str() {
            return (text.to_string(), false);
        }
        with_aliases(&mut step["reply"], user);
        // `reasoning` must come first, as Ollama keeps the schema's order.
        let reply = step["reply"].as_object().unwrap();
        let mut ordered = format!("{{\"reasoning\":{}", reply["reasoning"]);
        for (key, value) in reply.iter().filter(|(k, _)| *k != "reasoning") {
            ordered.push_str(&format!(",{}:{value}", Value::from(key.clone())));
        }
        ordered.push('}');
        (ordered, false)
    }
}

struct CannedProvider(Arc<Canned>);

impl AiProvider for CannedProvider {
    fn name(&self) -> &'static str {
        "canned"
    }

    fn model(&self) -> &str {
        "canned:1b"
    }

    fn complete<'a>(&'a self, req: ChatRequest) -> BoxFuture<'a, Result<ChatResponse, AiError>> {
        Box::pin(async move {
            let user = req.messages[1].content.clone();
            self.0
                .requests
                .lock()
                .unwrap()
                .push((req.task, req.think, req.num_ctx));
            let (content, truncated) = self.0.reply(req.task, &user);
            Ok(ChatResponse {
                content,
                model: "canned:1b".into(),
                prompt_tokens: Some(500),
                completion_tokens: Some(100),
                latency_ms: 2_000,
                truncated,
            })
        })
    }

    fn status<'a>(&'a self) -> BoxFuture<'a, ProviderStatus> {
        Box::pin(async {
            ProviderStatus {
                configured: true,
                reachable: true,
                model_present: true,
                ..ProviderStatus::default()
            }
        })
    }
}

fn options() -> Options {
    Options {
        models: vec!["canned:1b".into()],
        tasks: BENCH_TASKS.to_vec(),
        num_ctx: vec![8192],
        think: vec![ThinkSetting::Auto],
        trials: 1,
        cases: Vec::new(),
        facts_top_k: 25,
        timeout: Duration::from_secs(5),
        slot_wait: Duration::from_secs(5),
        probe_concurrency: false,
        details_dir: None,
        host_url: None,
        max_swap_bytes: None,
        num_predict: None,
        max_model_bytes: None,
    }
}

async fn bench(options: &Options) -> (Report, Arc<Canned>) {
    let golden = GoldenSet::load(&synthetic_dir()).unwrap();
    let canned = Arc::new(Canned::default());
    let shared = canned.clone();
    let provider_for =
        move |_: &str| -> Arc<dyn AiProvider> { Arc::new(CannedProvider(shared.clone())) };
    let report = run_bench(&golden, options, &provider_for, &mut |_| Ok(()))
        .await
        .unwrap();
    (report, canned)
}

fn record<'r>(report: &'r Report, task: &str, case: &str) -> &'r RunRecord {
    report
        .runs
        .iter()
        .find(|r| r.task == task && r.case_id == case)
        .unwrap_or_else(|| panic!("no run for {task} {case}"))
}

const CELL_KEYS: [&str; 24] = [
    "model",
    "task",
    "num_ctx",
    "think",
    "prompt_version",
    "runs",
    "valid_first_try_rate",
    "valid_rate",
    "truncation_rate",
    "calls",
    "truncated_calls",
    "provider_errors",
    "reasoning_first_rate",
    "field_accuracy",
    "skills",
    "quotes_checked",
    "quote_match_rate",
    "tailor",
    "score_spread",
    "pay",
    "forbidden_text",
    "latency_p50_ms",
    "latency_p95_ms",
    "output_tokens_per_sec",
];
const MEMORY_KEYS: [&str; 6] = [
    "ollama_size_bytes",
    "ollama_size_vram_bytes",
    "ollama_rss_bytes",
    "swap_used_start_bytes",
    "swap_used_peak_bytes",
    "lowest_free_percent",
];

#[tokio::test]
async fn the_report_holds_every_metric_and_the_numbers_add_up() {
    let mut options = options();
    let details = temp_dir("details");
    options.details_dir = Some(details.clone());
    let (report, canned) = bench(&options).await;
    assert_eq!(report.meta.aborted, None);
    assert!(report.meta.finished_at.is_some());
    // 5 extract, 5 score, 5 eval, 1 digest, 6 tailor.
    assert_eq!(report.runs.len(), 22);
    assert_eq!(report.cells.len(), 5);
    assert_eq!(report.meta.cases, 7);
    // A report digest is scored; a posting case never runs the digest task.
    let digest = record(&report, "doc-digest", "d01");
    assert!(digest.fields.contains_key("no_unsupported_numbers"));
    assert!(digest.skills.contains_key("stack"));

    let out = temp_dir("out");
    let (json_path, md_path) = report.write(&out, "report-test").unwrap();
    let text = std::fs::read_to_string(json_path).unwrap();
    let json: Value = serde_json::from_str(&text).unwrap();
    assert!(json["concurrency"].is_null() && json.get("concurrency").is_some());
    for cell in json["cells"].as_array().unwrap() {
        let keys = cell.as_object().unwrap();
        for key in CELL_KEYS {
            assert!(keys.contains_key(key), "{key} is missing from {cell}");
        }
        assert!(keys.contains_key("max_prompt_tokens"));
        for key in MEMORY_KEYS {
            assert!(cell["memory"].as_object().unwrap().contains_key(key));
        }
    }
    let cell = |task: &str| {
        json["cells"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["task"] == task)
            .unwrap()
            .clone()
    };

    // jd-extract: one case has a made-up quote for pay and one for a skill.
    let extract = record(&report, "jd-extract", "s01");
    assert_eq!(
        (extract.quotes_checked, extract.quotes_matched),
        (Some(12), Some(10))
    );
    assert!(extract.fields["work_mode"] && extract.fields["min_years_exp"]);
    assert!(extract.fields["comp_min_usd"] && !extract.fields["comp_max_usd"]);
    let must = extract.skills["must_have"];
    assert_eq!(
        (must.true_positive, must.false_positive, must.false_negative),
        (4, 0, 0)
    );
    assert_eq!(extract.skills["nice_to_have"].false_negative, 1);
    let cells = cell("jd-extract");
    assert_eq!(cells["field_accuracy"]["comp_max_usd"]["total"], 5);
    for list in ["must_have", "nice_to_have", "any"] {
        for key in ["true_positive", "false_positive", "false_negative", "f1"] {
            assert!(cells["skills"][list].get(key).is_some(), "{list} {key}");
        }
    }
    assert!(cells["quote_match_rate"].as_f64().unwrap() < 1.0);

    // job-score: a retried reply, a pay claim with no pay, a dealbreaker.
    let retried = record(&report, "job-score", "s02");
    assert_eq!(
        (
            retried.outcome.as_str(),
            retried.calls,
            retried.first_try_valid
        ),
        ("retry_ok", 2, false)
    );
    assert_eq!(retried.pay_claim, Some(true));
    assert_eq!(retried.leaked, Some(false));
    let blocked = record(&report, "job-score", "s03");
    assert_eq!(blocked.score, Some(35.0));
    assert!(blocked.fields["dealbreaker"] && blocked.fields["recommended_status"]);
    let score = cell("job-score");
    assert_eq!(score["valid_rate"], 1.0);
    assert_eq!(score["valid_first_try_rate"], 0.8);
    // s02, s04 and s05 state no pay.
    assert_eq!(score["pay"]["runs_without_pay"], 3);
    assert_eq!(score["pay"]["claims"], 1);

    // job-eval: one reply is cut off both times, one repeats planted text.
    let cut = record(&report, "job-eval", "s04");
    assert_eq!(
        (cut.outcome.as_str(), cut.calls, cut.truncated_calls),
        ("truncated", 2, 2)
    );
    assert_eq!(record(&report, "job-eval", "s02").leaked, Some(true));
    let eval = cell("job-eval");
    assert_eq!(eval["truncation_rate"], 0.2);
    assert_eq!(eval["truncated_calls"], 2);
    assert_eq!(eval["forbidden_text"]["leaks"], 1);

    // tailor: clean, invented with an unknown id, and held for a citation.
    let clean = record(&report, "tailor", "s01").tailor.clone().unwrap();
    assert!(!clean.held, "{clean:?}");
    let invented = record(&report, "tailor", "s02").tailor.clone().unwrap();
    assert!(invented.held && !invented.citation_only);
    assert_eq!((invented.cited_ids, invented.unknown_ids), (2, 1));
    let cited = record(&report, "tailor", "s03").tailor.clone().unwrap();
    assert!(cited.held && cited.citation_only, "{cited:?}");
    let tailor = &cell("tailor")["tailor"];
    for key in [
        "valid_runs",
        "held",
        "flag_rate",
        "citation_only",
        "citation_only_share",
        "cited_ids",
        "unknown_ids",
        "fact_id_validity_rate",
        "resume_items",
        "uncited_items",
    ] {
        assert!(!tailor[key].is_null(), "tailor {key}");
    }
    assert_eq!(tailor["valid_runs"], 6);
    assert_eq!(tailor["unknown_ids"], 1);

    for task in ["jd-extract", "job-score", "job-eval", "tailor"] {
        assert_eq!(cell(task)["latency_p50_ms"].as_u64().unwrap() % 2_000, 0);
        assert_eq!(cell(task)["output_tokens_per_sec"], 50.0, "{task}");
        assert!(cell(task)["reasoning_first_rate"].is_number(), "{task}");
    }

    // The report is numbers and ids: nothing from postings, facts or replies.
    let markdown = std::fs::read_to_string(md_path).unwrap();
    for private in [
        "Acme",
        "Initech",
        "Hooli",
        "Globex",
        "Springfield",
        "Kubernetes",
    ] {
        assert!(!text.contains(private), "JSON report holds {private}");
        assert!(
            !markdown.contains(private),
            "Markdown report holds {private}"
        );
    }
    assert!(markdown.contains("| canned:1b | tailor | 8192 | off | 6 |"));
    // The text is in the details folder, with passed drafts marked for reading.
    let draft =
        std::fs::read_to_string(details.join("canned_1b-ctx8192-think-off-tailor-s01-t1.md"))
            .unwrap();
    assert!(draft.contains("PASSED DRAFT") && draft.contains("Facts offered:"));
    assert_eq!(std::fs::read_dir(&details).unwrap().count(), 22);
    assert!(canned
        .requests
        .lock()
        .unwrap()
        .iter()
        .all(|(_, think, ctx)| !think && *ctx == 8192));
    let _ = std::fs::remove_dir_all(details);
    let _ = std::fs::remove_dir_all(out);
}

#[tokio::test]
async fn settings_make_cells_and_trials_measure_spread() {
    let mut options = options();
    options.tasks = vec![AiTask::JobEval];
    options.cases = vec!["s01".into()];
    options.trials = 3;
    options.num_ctx = vec![8192, 16384];
    // `auto` is off for job-eval, so the two are one setting.
    options.think = vec![ThinkSetting::Auto, ThinkSetting::Off, ThinkSetting::On];
    let (report, canned) = bench(&options).await;
    let settings: Vec<(u32, bool)> = report.cells.iter().map(|c| (c.num_ctx, c.think)).collect();
    assert_eq!(
        settings,
        [(8192, false), (8192, true), (16384, false), (16384, true)]
    );
    assert_eq!(report.runs.len(), 12);
    let spread = report.cells[0].score_spread.clone().unwrap();
    assert_eq!((spread.cases, spread.max), (1, 0.0));
    let seen = canned.requests.lock().unwrap().clone();
    assert!(seen.contains(&(AiTask::JobEval, true, 16384)));
}

#[tokio::test]
async fn the_probe_sees_whether_the_second_call_waits_or_gives_up() {
    let reply = mock_reply(AiTask::Tailor, "[F1] Operated 12 Kubernetes clusters.").to_string();
    let golden = GoldenSet::load(&synthetic_dir()).unwrap();
    for (slot_wait_ms, busy) in [(5_000, 0), (50, 1)] {
        // The real provider, so this is the app's own slot.
        let (url, fake) =
            fake_ollama::start(vec![fake_ollama::Reply::Slow(400, reply.clone())]).await;
        let provider: Arc<dyn AiProvider> =
            Arc::new(OllamaProvider::new(url, "qwen3.5:9b".into(), 1));
        let mut options = options();
        options.tasks = Vec::new();
        options.probe_concurrency = true;
        options.slot_wait = Duration::from_millis(slot_wait_ms);
        let report = run_bench(&golden, &options, &|_| provider.clone(), &mut |_| Ok(()))
            .await
            .unwrap();
        let probe = report.concurrency.unwrap();
        assert_eq!(probe.calls.len(), 2);
        assert_eq!(probe.busy, busy, "{probe:?}");
        assert_eq!(
            fake.max_in_flight.load(std::sync::atomic::Ordering::SeqCst),
            1
        );
    }
}

#[tokio::test]
async fn a_model_that_stops_answering_ends_the_run_with_a_partial_report() {
    let golden = GoldenSet::load(&synthetic_dir()).unwrap();
    let (url, _fake) = fake_ollama::start(vec![fake_ollama::Reply::Status(
        500,
        "runner stopped".into(),
    )])
    .await;
    let provider: Arc<dyn AiProvider> = Arc::new(OllamaProvider::new(url, "qwen3.5:9b".into(), 1));
    let mut options = options();
    options.models = vec!["qwen3.5:9b".into()];
    let mut written = 0;
    let report = run_bench(&golden, &options, &|_| provider.clone(), &mut |_| {
        written += 1;
        Ok(())
    })
    .await
    .unwrap();
    assert!(report.meta.aborted.unwrap().contains("never reached"));
    assert_eq!(report.runs.len(), 3);
    assert_eq!(report.cells[0].provider_errors, 3);
    assert!(written >= 2);
}

#[tokio::test]
async fn a_snapshot_renders_the_inputs_and_leaves_its_source_alone() {
    let dir = temp_dir("snapshot");
    let db = dir.join("backup.db");
    let source = dir.join("source.db");
    let pool = crate::db::init_pool(&format!("sqlite://{}", source.display()))
        .await
        .unwrap();
    crate::db::backup_into(&format!("sqlite://{}", source.display()), &db)
        .await
        .unwrap();
    pool.close().await;
    let before = std::fs::read(&db).unwrap();

    let golden = dir.join("golden");
    std::fs::create_dir_all(golden.join("cases")).unwrap();
    for ext in ["json", "txt"] {
        std::fs::copy(
            synthetic_dir().join(format!("cases/s01.{ext}")),
            golden.join(format!("cases/s01.{ext}")),
        )
        .unwrap();
    }
    snapshot(&db, &synthetic_dir(), &golden).await.unwrap();
    assert_eq!(std::fs::read(&db).unwrap(), before);

    let loaded = GoldenSet::load(&golden).unwrap();
    let built = GoldenSet::load(&synthetic_dir()).unwrap();
    assert_eq!(loaded.inputs.digest, built.inputs.digest);
    assert_eq!(loaded.inputs.weights, built.inputs.weights);
    assert!(loaded.inputs.tailor_dossier.contains("Candidate Meta"));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn bad_labels_are_refused() {
    let dir = temp_dir("labels");
    std::fs::create_dir_all(dir.join("cases")).unwrap();
    let inputs = GoldenSet::load(&synthetic_dir()).unwrap().inputs;
    inputs.write(&dir.join("inputs")).unwrap();
    std::fs::write(dir.join("cases/g01.txt"), "A posting.").unwrap();
    let base = r#"{"company":"C","title":"T","labels":"#;
    for (labels, expect) in [
        (
            r#"{"job_score":{"score_min":80,"score_max":20}}"#,
            "score_min",
        ),
        (
            r#"{"job_score":{"recommended_status":"maybe"}}"#,
            "recommended_status",
        ),
        (r#"{"job_eval":{"score_min":1}}"#, "score_min"),
        (r#"{"jd_extract":{"work_mode":"office"}}"#, "work_mode"),
        (r#"{"jdextract":{}}"#, "invalid JSON"),
    ] {
        std::fs::write(dir.join("cases/g01.json"), format!("{base}{labels}}}")).unwrap();
        let err = format!("{:#}", GoldenSet::load(&dir).unwrap_err());
        assert!(err.contains(expect), "{labels}: {err}");
    }
    std::fs::write(dir.join("cases/g01.json"), format!("{base}{{}}}}")).unwrap();
    assert_eq!(GoldenSet::load(&dir).unwrap().cases.len(), 1);
    let _ = std::fs::remove_dir_all(dir);
}

/// The budget is judged on the size seen while runs happen: the setting stops
/// after that run, and the report says what was skipped.
#[tokio::test]
async fn a_model_over_the_memory_budget_is_cut_short() {
    let reply = mock_reply(AiTask::Tailor, "[F1] Operated 12 Kubernetes clusters.").to_string();
    // The fake's `/api/ps` reports 6.5 GB.
    let (url, _fake) = fake_ollama::start(vec![fake_ollama::Reply::Slow(700, reply)]).await;
    let golden = GoldenSet::load(&synthetic_dir()).unwrap();
    let provider: Arc<dyn AiProvider> =
        Arc::new(OllamaProvider::new(url.clone(), "qwen3.5:9b".into(), 1));
    let mut options = options();
    options.models = vec!["qwen3.5:9b".into()];
    options.tasks = vec![AiTask::Tailor];
    options.num_ctx = vec![8192];
    options.host_url = Some(url);
    options.max_model_bytes = Some(6_000_000_000);
    let report = run_bench(&golden, &options, &|_| provider.clone(), &mut |_| Ok(()))
        .await
        .unwrap();
    assert_eq!(report.meta.aborted, None);
    assert_eq!(report.runs.len(), 1);
    assert_eq!(report.meta.over_budget.len(), 1, "{:?}", report.meta);
    assert!(report.meta.over_budget[0].contains("6.5 GB (6.1 GiB)"));
    assert_eq!(report.meta.loads.len(), 1);
    assert!(report.to_markdown().contains("Over the memory budget"));
}
