//! The owner-only morning digest (IMAP / alerts, tier 3; ADR-011).
//!
//! Career OS never sends mail to anyone but its owner. This module is the
//! only place that talks SMTP, and its only public send method is
//! [`SmtpDigestClient::send_digest`], which addresses `SMTP_TO` and nothing
//! else. There is no `send(to, ..)`, and a test checks that none is added.
//! The digest holds company, role and counts: never posting text or mail
//! bodies.

use std::time::Duration;

use lettre::{
    message::{header::ContentType, Mailbox},
    transport::smtp::authentication::Credentials,
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
};

use crate::{
    config::{SmtpConfig, SmtpTlsMode},
    error::AppError,
};

const TIMEOUT: Duration = Duration::from_secs(30);
const LINE_CHARS: usize = 120;
/// At most this many lines per section keep the digest a glance, not a dump.
const SECTION_LINES: usize = 10;

/// One line of the digest: what, and a short qualifier.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DigestLine {
    pub label: String,
    pub detail: String,
}

impl DigestLine {
    pub fn new(label: &str, detail: &str) -> Self {
        Self {
            label: clean(label),
            detail: clean(detail),
        }
    }
}

/// Collapses whitespace, drops control characters and cuts to one short line.
fn clean(text: &str) -> String {
    let text: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= LINE_CHARS {
        return text;
    }
    let cut: String = text.chars().take(LINE_CHARS - 1).collect();
    format!("{}…", cut.trim_end())
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MorningDigest {
    /// `YYYY-MM-DD` (UTC), for the subject.
    pub date: String,
    pub replies: Vec<DigestLine>,
    pub events: Vec<DigestLine>,
    pub followups: Vec<DigestLine>,
    pub matches: Vec<DigestLine>,
}

impl MorningDigest {
    pub fn is_empty(&self) -> bool {
        self.replies.is_empty()
            && self.events.is_empty()
            && self.followups.is_empty()
            && self.matches.is_empty()
    }

    pub fn subject(&self) -> String {
        let mut parts = Vec::new();
        let mut add = |n: usize, one: &str, many: &str| {
            if n > 0 {
                parts.push(format!("{n} {}", if n == 1 { one } else { many }));
            }
        };
        add(self.replies.len(), "reply to send", "replies to send");
        add(self.events.len(), "event", "events");
        add(self.followups.len(), "follow-up", "follow-ups");
        add(self.matches.len(), "new match", "new matches");
        if parts.is_empty() {
            format!("Career OS digest {}: nothing today", self.date)
        } else {
            format!("Career OS digest {}: {}", self.date, parts.join(", "))
        }
    }

    pub fn body(&self) -> String {
        let mut out = format!("Career OS digest for {}\n", self.date);
        let mut section = |title: &str, lines: &[DigestLine]| {
            if lines.is_empty() {
                return;
            }
            out.push_str(&format!("\n{title}\n"));
            for line in lines.iter().take(SECTION_LINES) {
                if line.detail.is_empty() {
                    out.push_str(&format!("- {}\n", line.label));
                } else {
                    out.push_str(&format!("- {} ({})\n", line.label, line.detail));
                }
            }
            if lines.len() > SECTION_LINES {
                out.push_str(&format!("- and {} more\n", lines.len() - SECTION_LINES));
            }
        };
        section("Replies waiting on you", &self.replies);
        section("Coming up", &self.events);
        section("Follow-ups due", &self.followups);
        section("New high-fit matches", &self.matches);
        if self.is_empty() {
            out.push_str("\nNothing needs you today.\n");
        }
        out.push_str("\nSent by your own Career OS. Open the app to act on any of this.\n");
        out
    }
}

enum Transport {
    Smtp(AsyncSmtpTransport<Tokio1Executor>),
    #[cfg(test)]
    Stub(lettre::transport::stub::AsyncStubTransport),
}

#[derive(Clone)]
pub struct SmtpDigestClient {
    transport: std::sync::Arc<Transport>,
    from: Mailbox,
    /// `SMTP_TO`, validated as one address at startup. Private on purpose.
    to: Mailbox,
}

impl std::fmt::Debug for SmtpDigestClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SmtpDigestClient")
            .field("to", &self.to.to_string())
            .finish_non_exhaustive()
    }
}

/// The SMTP transport for a host, port, TLS mode and optional login. `None`
/// when there is no host or it is not a valid name. Sends nothing by itself.
pub fn build_transport(config: &SmtpConfig) -> Option<AsyncSmtpTransport<Tokio1Executor>> {
    let host = config.host.as_deref()?;
    let builder = match config.tls_mode {
        SmtpTlsMode::Starttls => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(host),
        SmtpTlsMode::Smtps => AsyncSmtpTransport::<Tokio1Executor>::relay(host),
    }
    .ok()?;
    let mut builder = builder.port(config.port).timeout(Some(TIMEOUT));
    if let (Some(user), Some(password)) = (&config.user, &config.password) {
        builder = builder.credentials(Credentials::new(user.clone(), password.clone()));
    }
    Some(builder.build())
}

impl SmtpDigestClient {
    /// `None` unless host, `SMTP_FROM` and a single valid `SMTP_TO` are set.
    pub fn from_config(config: &SmtpConfig) -> Option<Self> {
        if !config.is_configured() {
            return None;
        }
        Some(Self {
            transport: std::sync::Arc::new(Transport::Smtp(build_transport(config)?)),
            from: config.from.as_deref()?.parse().ok()?,
            to: config.to.as_deref()?.parse().ok()?,
        })
    }

    #[cfg(test)]
    pub fn stub(
        from: &str,
        to: &str,
        transport: lettre::transport::stub::AsyncStubTransport,
    ) -> Self {
        Self {
            transport: std::sync::Arc::new(Transport::Stub(transport)),
            from: from.parse().unwrap(),
            to: to.parse().unwrap(),
        }
    }

    /// Sends the digest to `SMTP_TO`. The only way mail leaves the app.
    pub async fn send_digest(&self, digest: &MorningDigest) -> Result<(), AppError> {
        let message = Message::builder()
            .from(self.from.clone())
            .to(self.to.clone())
            .subject(digest.subject())
            .header(ContentType::TEXT_PLAIN)
            .body(digest.body())
            .map_err(|e| AppError::Internal(anyhow::anyhow!("failed building the digest: {e}")))?;
        let sent = match self.transport.as_ref() {
            Transport::Smtp(smtp) => smtp.send(message).await.map(|_| ()).map_err(|_| ()),
            #[cfg(test)]
            Transport::Stub(stub) => stub.send(message).await.map(|_| ()).map_err(|_| ()),
        };
        // The SMTP server's reply can echo credentials or addresses; keep none.
        sent.map_err(|()| AppError::Upstream("the SMTP server did not accept the digest".into()))
    }
}

#[cfg(test)]
mod tests {
    use lettre::transport::stub::AsyncStubTransport;

    use super::*;

    fn digest() -> MorningDigest {
        MorningDigest {
            date: "2026-12-02".into(),
            replies: vec![DigestLine::new("Example Co · Platform Engineer", "")],
            events: vec![DigestLine::new("Other Co · SRE", "14:00 UTC")],
            followups: vec![],
            matches: vec![DigestLine::new("Third Co · Infra Engineer", "score 91")],
        }
    }

    #[tokio::test]
    async fn the_digest_goes_only_to_smtp_to() {
        let stub = AsyncStubTransport::new_ok();
        let client =
            SmtpDigestClient::stub("career-os@example.com", "you@example.com", stub.clone());
        client.send_digest(&digest()).await.unwrap();

        let sent = stub.messages().await;
        assert_eq!(sent.len(), 1);
        let (envelope, raw) = &sent[0];
        let to: Vec<String> = envelope.to().iter().map(ToString::to_string).collect();
        assert_eq!(to, vec!["you@example.com"]);
        assert_eq!(
            envelope.from().unwrap().to_string(),
            "career-os@example.com"
        );
        assert!(raw.contains("Content-Type: text/plain"));
        assert!(raw.contains(
            "Subject: Career OS digest 2026-12-02: 1 reply to send, 1 event, 1 new match"
        ));
        assert!(raw.contains("Example Co · Platform Engineer") || raw.contains("Example Co"));
    }

    #[tokio::test]
    async fn a_refused_digest_is_an_error_without_server_text() {
        let stub = AsyncStubTransport::new_error();
        let client = SmtpDigestClient::stub("a@example.com", "b@example.com", stub);
        let err = client.send_digest(&digest()).await.unwrap_err();
        assert!(matches!(err, AppError::Upstream(_)));
    }

    #[test]
    fn lines_are_one_short_clean_line() {
        let line = DigestLine::new("Evil\r\nBcc: x@example.com  Co", &"d".repeat(400));
        assert!(!line.label.contains('\n') && !line.label.contains('\r'));
        assert_eq!(line.label, "Evil Bcc: x@example.com Co");
        assert_eq!(line.detail.chars().count(), LINE_CHARS);
    }

    #[test]
    fn empty_and_long_digests_render() {
        let empty = MorningDigest {
            date: "2026-12-02".into(),
            ..Default::default()
        };
        assert!(empty.is_empty());
        assert!(empty.subject().ends_with("nothing today"));
        assert!(empty.body().contains("Nothing needs you today."));

        let long = MorningDigest {
            date: "2026-12-02".into(),
            replies: (0..14)
                .map(|i| DigestLine::new(&format!("Co {i}"), ""))
                .collect(),
            ..Default::default()
        };
        assert!(long.body().contains("- and 4 more"));
        assert!(long.subject().contains("14 replies to send"));
    }

    #[test]
    fn unconfigured_smtp_gives_no_client() {
        assert!(SmtpDigestClient::from_config(&SmtpConfig::default()).is_none());
        let cfg = SmtpConfig::from_lookup(|key| match key {
            "SMTP_HOST" => Some("smtp.example.com".into()),
            "SMTP_FROM" => Some("career-os@example.com".into()),
            "SMTP_TO" => Some("you@example.com".into()),
            _ => None,
        });
        assert!(SmtpDigestClient::from_config(&cfg).is_some());
    }

    /// The module's whole outbound surface is `send_digest`. Adding a general
    /// `send(to, ..)` here would break the never-mail-others rule (ADR-011).
    #[test]
    fn the_only_public_send_is_send_digest() {
        let source = include_str!("smtp.rs");
        let production = source.split("#[cfg(test)]\nmod tests").next().unwrap();
        let senders: Vec<&str> = production
            .lines()
            .filter(|l| l.trim_start().starts_with("pub ") && l.contains("fn "))
            .filter(|l| l.contains("send"))
            .collect();
        assert_eq!(senders.len(), 1, "{senders:?}");
        assert!(senders[0].contains("send_digest"));
    }
}
