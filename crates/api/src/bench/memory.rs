//! Peak memory while the model works: Ollama's `/api/ps`, the resident memory
//! of the `ollama` processes, and swap in use. A swap limit stops the run
//! before the host starts killing processes.

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use tokio::{process::Command, sync::watch, task::JoinHandle};

use super::report::Memory;

const EVERY: Duration = Duration::from_secs(2);

async fn output(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).output().await.ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// `total = 4096.00M  used = 2772.25M  free = …` -> bytes used.
fn parse_swapusage(text: &str) -> Option<u64> {
    let after = text.split("used =").nth(1)?.split_whitespace().next()?;
    let (number, unit) = after.split_at(after.len().checked_sub(1)?);
    let scale = match unit {
        "K" => 1024.0,
        "M" => 1024.0 * 1024.0,
        "G" => 1024.0 * 1024.0 * 1024.0,
        _ => return None,
    };
    Some((number.parse::<f64>().ok()? * scale) as u64)
}

/// `SwapTotal` minus `SwapFree` from Linux's `/proc/meminfo`.
fn parse_meminfo(text: &str) -> Option<u64> {
    let kib = |key: &str| -> Option<u64> {
        text.lines()
            .find_map(|l| l.strip_prefix(key))?
            .split_whitespace()
            .next()?
            .parse()
            .ok()
    };
    Some(kib("SwapTotal:")?.saturating_sub(kib("SwapFree:")?) * 1024)
}

pub async fn swap_used_bytes() -> Option<u64> {
    if let Ok(text) = tokio::fs::read_to_string("/proc/meminfo").await {
        return parse_meminfo(&text);
    }
    parse_swapusage(&output("sysctl", &["-n", "vm.swapusage"]).await?)
}

/// Sums `ps -axo rss=,command=` (KiB) over processes whose program is `ollama`.
fn parse_rss(text: &str) -> Option<u64> {
    let total: u64 = text
        .lines()
        .filter_map(|line| {
            let (rss, command) = line.trim_start().split_once(' ')?;
            // The program path only: our own arguments may name Ollama.
            let command = command.trim_start();
            let program = command.split(" -").next().unwrap_or(command);
            let program = program.split_whitespace().next()?;
            let name = program.rsplit('/').next()?.to_ascii_lowercase();
            if !name.starts_with("ollama") {
                return None;
            }
            rss.parse::<u64>().ok()
        })
        .sum();
    (total > 0).then_some(total * 1024)
}

/// The figure in macOS `memory_pressure -Q`: "free percentage: 22%".
fn parse_free_percent(text: &str) -> Option<u8> {
    let after = text.split("free percentage:").nth(1)?;
    after.split('%').next()?.trim().parse().ok()
}

fn raise(peak: &mut Option<u64>, value: Option<u64>) {
    *peak = (*peak).max(value);
}

async fn sample(client: &reqwest::Client, url: &str, model: &str, peak: &Mutex<Memory>) {
    let (mut size, mut vram) = (None, None);
    let request = client
        .get(format!("{url}/api/ps"))
        .timeout(Duration::from_secs(2));
    if let Ok(resp) = request.send().await {
        if let Ok(body) = resp.json::<serde_json::Value>().await {
            let loaded = body["models"].as_array().and_then(|models| {
                models
                    .iter()
                    .find(|m| m["name"] == model || m["model"] == model)
            });
            if let Some(m) = loaded {
                size = m["size"].as_u64();
                vram = m["size_vram"].as_u64();
            }
        }
    }
    let rss = match output("ps", &["-axo", "rss=,command="]).await {
        Some(text) => parse_rss(&text),
        None => None,
    };
    let swap = swap_used_bytes().await;
    let free = match output("memory_pressure", &["-Q"]).await {
        Some(text) => parse_free_percent(&text),
        None => None,
    };
    let mut peak = peak.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(free) = free {
        peak.lowest_free_percent = Some(peak.lowest_free_percent.map_or(free, |p| p.min(free)));
    }
    raise(&mut peak.ollama_size_bytes, size);
    raise(&mut peak.ollama_size_vram_bytes, vram);
    raise(&mut peak.ollama_rss_bytes, rss);
    raise(&mut peak.swap_used_peak_bytes, swap);
}

/// Samples in the background until dropped.
pub struct Sampler {
    peak: Arc<Mutex<Memory>>,
    over_limit: watch::Receiver<Option<u64>>,
    task: JoinHandle<()>,
}

impl Sampler {
    pub fn start(url: String, model: String, max_swap_bytes: Option<u64>) -> Self {
        let peak = Arc::new(Mutex::new(Memory::default()));
        let (alarm, over_limit) = watch::channel(None);
        let shared = peak.clone();
        let task = tokio::spawn(async move {
            let client = reqwest::Client::new();
            loop {
                sample(&client, &url, &model, &shared).await;
                let swap = swap_used_bytes().await;
                if let (Some(used), Some(limit)) = (swap, max_swap_bytes) {
                    if used > limit {
                        let _ = alarm.send(Some(used));
                    }
                }
                tokio::time::sleep(EVERY).await;
            }
        });
        Self {
            peak,
            over_limit,
            task,
        }
    }

    /// Resolves when swap passes the limit; never otherwise.
    pub async fn swap_over_limit(&self) -> u64 {
        let mut rx = self.over_limit.clone();
        loop {
            if let Some(used) = *rx.borrow_and_update() {
                return used;
            }
            if rx.changed().await.is_err() {
                std::future::pending::<()>().await;
            }
        }
    }

    pub fn tripped(&self) -> Option<u64> {
        *self.over_limit.borrow()
    }

    /// The largest model size seen since the last `take`.
    pub fn peak_size(&self) -> Option<u64> {
        self.peak
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .ollama_size_bytes
    }

    /// The peaks since the last call.
    pub fn take(&self, swap_at_start: Option<u64>) -> Memory {
        let mut peak = self.peak.lock().unwrap_or_else(|e| e.into_inner());
        let mut out = std::mem::take(&mut *peak);
        out.swap_used_start_bytes = swap_at_start;
        out
    }
}

impl Drop for Sampler {
    fn drop(&mut self) {
        self.task.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_memory_text_is_parsed() {
        let mac = "total = 4096.00M  used = 2772.25M  free = 1323.75M  (encrypted)";
        assert_eq!(parse_swapusage(mac), Some(2_906_914_816));
        assert_eq!(parse_swapusage("nothing"), None);
        let pressure = "The system has 17179869184 (1048576 pages).\n\
                        System-wide memory free percentage: 22%\n";
        assert_eq!(parse_free_percent(pressure), Some(22));
        assert_eq!(parse_free_percent("nothing"), None);
        let linux = "MemTotal: 100 kB\nSwapTotal:     2048 kB\nSwapFree:      1024 kB\n";
        assert_eq!(parse_meminfo(linux), Some(1_048_576));

        let ps = "  1000 /Applications/Ollama.app/Contents/MacOS/Ollama\n\
                   2000 /usr/local/bin/ollama runner --mlx-engine --model /x/ollama/blob\n\
                  4000 /tmp/ai-bench --url http://127.0.0.1:11434/ollama\n\
                  8000 /bin/zsh -c ollama list\n";
        assert_eq!(parse_rss(ps), Some(3_000 * 1024));
        assert_eq!(parse_rss("1 /bin/ls\n"), None);
    }
}
