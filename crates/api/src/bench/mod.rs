//! The AI bench (EVO-10c): a golden set of labelled postings run through the
//! shipped harness, to choose the model, context size and thinking setting.
//! `src/bin/ai-bench.rs` is the command; `bench/golden-synthetic/` is the
//! invented set CI runs offline.

pub mod golden;
pub mod memory;
pub mod metrics;
pub mod report;
pub mod run;

/// True for an `http://` URL on this machine. The golden set holds private
/// data, so the bench talks to nothing else.
pub fn is_loopback_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("http://") else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.contains('@') {
        return false;
    }
    let host = match authority.strip_prefix('[') {
        Some(v6) => v6.split(']').next().unwrap_or_default(),
        None => authority.split(':').next().unwrap_or_default(),
    };
    host == "localhost"
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

#[cfg(test)]
mod synthetic_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_loopback_urls_are_accepted() {
        for ok in [
            "http://127.0.0.1:11434",
            "http://localhost:11434/",
            "http://[::1]:11434",
        ] {
            assert!(is_loopback_url(ok), "{ok}");
        }
        for bad in [
            "https://127.0.0.1:11434",
            "http://example.com:11434",
            "http://10.0.0.2:11434",
            "http://127.0.0.1@example.com",
            "http://localhost.example.com",
            "127.0.0.1:11434",
        ] {
            assert!(!is_loopback_url(bad), "{bad}");
        }
    }
}
