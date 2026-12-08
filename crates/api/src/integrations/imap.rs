//! Direct IMAP integration for Apple Mail / iCloud / Fastmail / Dovecot (IMAP / alerts).
//!
//! Strictly implements `ADR-011`: read-only mailbox sync (`EXAMINE` + `BODY.PEEK`)
//! and `APPEND (\Draft \Seen)` to the `\Drafts` mailbox. This module never sends
//! email and has zero SMTP transport surface.

use std::{
    collections::{HashMap, HashSet},
    fmt,
    pin::Pin,
    sync::Arc,
    task::{Context, Poll},
    time::Duration,
};

use async_imap::{
    imap_proto::{self, BodyStructure},
    types::{Flag, NameAttribute},
    Client, Session,
};
use chrono::{DateTime, Days, NaiveDate, SecondsFormat, Utc};
use futures_util::TryStreamExt;
use lettre::message::{header::ContentType, Mailbox, MessageBuilder};
use mail_parser::{HeaderName, MessageParser};
use sha2::{Digest, Sha256};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    net::TcpStream,
    time::timeout,
};
use tokio_rustls::{
    client::TlsStream,
    rustls::{pki_types::ServerName, ClientConfig, RootCertStore},
    TlsConnector,
};

use crate::{config::ImapConfig, error::AppError};

const IMAP_IO_TIMEOUT: Duration = Duration::from_secs(30);
const MAIL_SYNC_LOOKBACK_DAYS: u64 = 60;
const MAIL_SYNC_MAX_MESSAGES: usize = 100;
const MAIL_FETCH_BATCH_SIZE: usize = 50;
const SNIPPET_MAX_CHARS: usize = 280;

const IMAP_MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const AUTOMATED_LOCAL_PARTS: &[&str] = &[
    "noreply",
    "no-reply",
    "donotreply",
    "do-not-reply",
    "notification",
    "notifications",
    "mailerdaemon",
    "mailer-daemon",
    "postmaster",
    "bounce",
    "bounces",
    "automated",
];

enum ImapTransport {
    Tls(Box<TlsStream<TcpStream>>),
    #[cfg(test)]
    PlainLoopback(TcpStream),
}

impl fmt::Debug for ImapTransport {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Tls(_) => f.write_str("ImapTransport::Tls(..)"),
            #[cfg(test)]
            Self::PlainLoopback(_) => f.write_str("ImapTransport::PlainLoopback(..)"),
        }
    }
}

impl AsyncRead for ImapTransport {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Tls(stream) => Pin::new(stream).poll_read(cx, buf),
            #[cfg(test)]
            Self::PlainLoopback(stream) => Pin::new(stream).poll_read(cx, buf),
        }
    }
}

impl AsyncWrite for ImapTransport {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        match self.get_mut() {
            Self::Tls(stream) => Pin::new(stream).poll_write(cx, buf),
            #[cfg(test)]
            Self::PlainLoopback(stream) => Pin::new(stream).poll_write(cx, buf),
        }
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Tls(stream) => Pin::new(stream).poll_flush(cx),
            #[cfg(test)]
            Self::PlainLoopback(stream) => Pin::new(stream).poll_flush(cx),
        }
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Tls(stream) => Pin::new(stream).poll_shutdown(cx),
            #[cfg(test)]
            Self::PlainLoopback(stream) => Pin::new(stream).poll_shutdown(cx),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpecialUseMailboxes {
    pub inbox: String,
    pub sent: String,
    pub drafts: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncedMailThread {
    pub thread_id: String,
    pub message_id: Option<String>,
    pub imap_uid: Option<i64>,
    pub mailbox: String,
    pub in_reply_to: Option<String>,
    pub references_header: Option<String>,
    pub subject: Option<String>,
    pub from_email: Option<String>,
    pub snippet: Option<String>,
    pub needs_reply: bool,
    pub last_message_at: Option<String>,
}

/// Plain-text email draft for IMAP `\Drafts` `APPEND` (never sends).
#[derive(Debug, Clone)]
pub struct DraftMessage {
    pub to: String,
    pub subject: String,
    pub body: String,
    pub in_reply_to: Option<String>,
    pub references: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppendedDraft {
    pub uid: Option<u32>,
    pub message_id: String,
    pub mailbox: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchedRawAlertMessage {
    pub uid: u32,
    pub size: u32,
    pub raw_rfc822: Vec<u8>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct AlertFetchBatch {
    pub messages: Vec<FetchedRawAlertMessage>,
    pub skipped_oversized: u64,
    pub skipped_attachments: u64,
}

/// Authenticated IMAP client bound to `ImapConfig` (`ADR-011`: drafts + read-only sync only).
#[derive(Debug, Clone)]
pub struct ImapClient {
    config: ImapConfig,
    #[cfg(test)]
    allow_plain_loopback: bool,
}

impl Default for ImapClient {
    fn default() -> Self {
        Self::from_config(&ImapConfig::default())
    }
}

impl ImapClient {
    pub fn from_config(config: &ImapConfig) -> Self {
        Self {
            config: config.clone(),
            #[cfg(test)]
            allow_plain_loopback: false,
        }
    }

    #[cfg(test)]
    pub fn from_loopback_config(config: ImapConfig) -> Self {
        Self {
            config,
            allow_plain_loopback: true,
        }
    }

    pub fn config(&self) -> &ImapConfig {
        &self.config
    }

    pub fn is_configured(&self) -> bool {
        self.config.is_configured()
    }

    /// Connects over implicit TLS (or plaintext loopback inside `#[cfg(test)]`) and logs in.
    async fn connect(&self) -> Result<Session<ImapTransport>, AppError> {
        if !self.is_configured() {
            return Err(AppError::ConflictCode(
                "MAIL_NOT_CONFIGURED",
                "Configure Apple Mail (IMAP) in .env first".into(),
            ));
        }

        let host = self.config.host.as_deref().ok_or_else(|| {
            AppError::ConflictCode("MAIL_NOT_CONFIGURED", "IMAP host unset".into())
        })?;
        let user = self.config.user.as_deref().ok_or_else(|| {
            AppError::ConflictCode("MAIL_NOT_CONFIGURED", "IMAP user unset".into())
        })?;
        let password = self.config.password.as_deref().ok_or_else(|| {
            AppError::ConflictCode("MAIL_NOT_CONFIGURED", "IMAP password unset".into())
        })?;
        let port = self.config.port;

        timeout(IMAP_IO_TIMEOUT, async {
            let tcp = TcpStream::connect((host, port))
                .await
                .map_err(|e| AppError::Upstream(format!("IMAP TCP connect failed: {e}")))?;

            let transport = {
                #[cfg(test)]
                if self.allow_plain_loopback && is_loopback_host(host) {
                    ImapTransport::PlainLoopback(tcp)
                } else {
                    connect_tls(tcp, host).await?
                }
                #[cfg(not(test))]
                {
                    connect_tls(tcp, host).await?
                }
            };

            let mut client = Client::new(transport);
            let greeting = client
                .read_response()
                .await
                .map_err(|e| AppError::Upstream(format!("IMAP greeting read failed: {e}")))?
                .ok_or_else(|| {
                    AppError::Upstream("IMAP server closed connection before greeting".into())
                })?;

            if let imap_proto::Response::Data {
                status: imap_proto::Status::Bye,
                ..
            } = greeting.parsed()
            {
                return Err(AppError::Upstream(
                    "IMAP server refused connection with BYE".into(),
                ));
            }

            client
                .login(user, password)
                .await
                .map_err(|(err, _)| AppError::Upstream(format!("IMAP login failed: {err}")))
        })
        .await
        .map_err(|_| AppError::Upstream("IMAP connection timed out".into()))?
    }

    pub async fn list_special_use_mailboxes(&self) -> Result<SpecialUseMailboxes, AppError> {
        let mut session = self.connect().await?;
        let resolved = discover_mailboxes(&mut session, &self.config).await;
        let _ = timeout(Duration::from_secs(5), session.logout()).await;
        resolved
    }

    /// Reads recent `INBOX` + `Sent` messages using `EXAMINE` + `BODY.PEEK` so unread
    /// `\Seen` flags in Apple Mail stay untouched, and collapses them into synced threads.
    pub async fn fetch_inbox_and_sent(&self) -> Result<Vec<SyncedMailThread>, AppError> {
        let mut session = self.connect().await?;
        let mailboxes = discover_mailboxes(&mut session, &self.config).await?;
        let owner_email = self.config.user.as_deref().unwrap_or("");
        let since = Utc::now().date_naive() - Days::new(MAIL_SYNC_LOOKBACK_DAYS);
        let since_str = format_imap_date(since);

        let inbox_msgs =
            fetch_mailbox_messages(&mut session, &mailboxes.inbox, &since_str, true).await?;

        let sent_msgs = match fetch_mailbox_messages(
            &mut session,
            &mailboxes.sent,
            &since_str,
            false,
        )
        .await
        {
            Ok(msgs) => msgs,
            Err(err) => {
                tracing::warn!(
                    mailbox = %mailboxes.sent,
                    error = %err,
                    "IMAP Sent mailbox unavailable during sync; falling back to INBOX-only reply state"
                );
                Vec::new()
            }
        };

        let _ = timeout(Duration::from_secs(5), session.logout()).await;
        Ok(reduce_threads(
            inbox_msgs,
            sent_msgs,
            &mailboxes.inbox,
            owner_email,
        ))
    }

    /// Appends a plain-text draft (`\Draft \Seen`) to `\Drafts` and never sends email.
    ///
    /// When `previous_uid` is supplied, the new draft is appended first so network or server
    /// errors never destroy the prior draft; marking the superseded UID `\Deleted` + `UID EXPUNGE`
    /// runs best-effort afterwards.
    pub async fn append_draft(
        &self,
        draft: &DraftMessage,
        previous_uid: Option<u32>,
    ) -> Result<AppendedDraft, AppError> {
        let owner = self.config.user.as_deref().ok_or_else(|| {
            AppError::ConflictCode("MAIL_NOT_CONFIGURED", "IMAP user unset".into())
        })?;
        let built = build_draft_rfc822(owner, draft)?;

        let mut session = self.connect().await?;
        let mailboxes = discover_mailboxes(&mut session, &self.config).await?;

        timeout(
            IMAP_IO_TIMEOUT,
            session.append(
                &mailboxes.drafts,
                Some("(\\Draft \\Seen)"),
                None,
                &built.raw_rfc822,
            ),
        )
        .await
        .map_err(|_| AppError::Upstream("IMAP APPEND timed out".into()))?
        .map_err(|e| AppError::Upstream(format!("IMAP APPEND to Drafts failed: {e}")))?;

        let new_uid =
            resolve_appended_uid(&mut session, &mailboxes.drafts, &built.message_id).await;

        if let Some(old_uid) = previous_uid.filter(|uid| Some(*uid) != new_uid) {
            cleanup_superseded_draft(&mut session, &mailboxes.drafts, old_uid).await;
        }

        let _ = timeout(Duration::from_secs(5), session.logout()).await;
        Ok(AppendedDraft {
            uid: new_uid,
            message_id: built.message_id,
            mailbox: mailboxes.drafts,
        })
    }

    /// Fetches allowlisted job-alert messages (`<= max_bytes`, zero attachments via `BODYSTRUCTURE`)
    /// using read-only `EXAMINE` + `BODY.PEEK[]`.
    pub async fn fetch_alert_messages(
        &self,
        since_date: Option<NaiveDate>,
        senders: &[&str],
        max_bytes: u32,
        max_messages: usize,
    ) -> Result<AlertFetchBatch, AppError> {
        if senders.is_empty() || max_messages == 0 {
            return Ok(AlertFetchBatch::default());
        }

        let mut session = self.connect().await?;
        let inbox = self.config.inbox_mailbox.clone();

        timeout(IMAP_IO_TIMEOUT, session.examine(&inbox))
            .await
            .map_err(|_| AppError::Upstream("IMAP EXAMINE timed out".into()))?
            .map_err(|e| AppError::Upstream(format!("IMAP EXAMINE INBOX failed: {e}")))?;

        let query = build_alert_search_query(since_date, senders);
        let uids_set = timeout(IMAP_IO_TIMEOUT, session.uid_search(&query))
            .await
            .map_err(|_| AppError::Upstream("IMAP UID SEARCH timed out".into()))?
            .map_err(|e| AppError::Upstream(format!("IMAP UID SEARCH alerts failed: {e}")))?;

        let mut uids: Vec<u32> = uids_set.into_iter().collect();
        uids.sort_unstable_by(|a, b| b.cmp(a));
        uids.truncate(max_messages);
        uids.sort_unstable();

        let mut batch = AlertFetchBatch::default();
        if uids.is_empty() {
            let _ = timeout(Duration::from_secs(5), session.logout()).await;
            return Ok(batch);
        }

        let mut approved_uids = Vec::new();
        for chunk in uids.chunks(MAIL_FETCH_BATCH_SIZE) {
            let seq = format_uid_set(chunk);
            let stream = timeout(
                IMAP_IO_TIMEOUT,
                session.uid_fetch(&seq, "(UID RFC822.SIZE BODYSTRUCTURE)"),
            )
            .await
            .map_err(|_| AppError::Upstream("IMAP alert metadata fetch timed out".into()))?
            .map_err(|e| AppError::Upstream(format!("IMAP alert metadata fetch failed: {e}")))?;

            let rows: Vec<_> = timeout(IMAP_IO_TIMEOUT, stream.try_collect())
                .await
                .map_err(|_| AppError::Upstream("IMAP alert metadata stream timed out".into()))?
                .map_err(|e| {
                    AppError::Upstream(format!("IMAP alert metadata stream failed: {e}"))
                })?;

            for row in rows {
                let Some(uid) = row.uid else { continue };
                let size = row.size.unwrap_or(0);
                if size > max_bytes {
                    batch.skipped_oversized += 1;
                    continue;
                }
                if row
                    .bodystructure()
                    .is_some_and(bodystructure_has_attachment)
                {
                    batch.skipped_attachments += 1;
                    continue;
                }
                approved_uids.push((uid, size));
            }
        }

        for chunk in approved_uids.chunks(MAIL_FETCH_BATCH_SIZE) {
            let raw_uids: Vec<u32> = chunk.iter().map(|(u, _)| *u).collect();
            let size_map: HashMap<u32, u32> = chunk.iter().copied().collect();
            let seq = format_uid_set(&raw_uids);
            let stream = timeout(
                IMAP_IO_TIMEOUT,
                session.uid_fetch(&seq, "(UID RFC822.SIZE BODY.PEEK[])"),
            )
            .await
            .map_err(|_| AppError::Upstream("IMAP alert body fetch timed out".into()))?
            .map_err(|e| AppError::Upstream(format!("IMAP alert body fetch failed: {e}")))?;

            let rows: Vec<_> = timeout(IMAP_IO_TIMEOUT, stream.try_collect())
                .await
                .map_err(|_| AppError::Upstream("IMAP alert body stream timed out".into()))?
                .map_err(|e| AppError::Upstream(format!("IMAP alert body stream failed: {e}")))?;

            for row in rows {
                let Some(uid) = row.uid else { continue };
                let Some(raw) = row.body() else { continue };
                let declared = row
                    .size
                    .or_else(|| size_map.get(&uid).copied())
                    .unwrap_or(0);
                let actual = raw.len() as u32;
                if actual > max_bytes || declared > max_bytes {
                    batch.skipped_oversized += 1;
                    continue;
                }
                batch.messages.push(FetchedRawAlertMessage {
                    uid,
                    size: actual,
                    raw_rfc822: raw.to_vec(),
                });
            }
        }

        let _ = timeout(Duration::from_secs(5), session.logout()).await;
        Ok(batch)
    }
}

async fn connect_tls(tcp: TcpStream, host: &str) -> Result<ImapTransport, AppError> {
    let mut roots = RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let tls_config = Arc::new(
        ClientConfig::builder()
            .with_root_certificates(roots)
            .with_no_client_auth(),
    );
    let connector = TlsConnector::from(tls_config);
    let server_name = ServerName::try_from(host.to_string())
        .map_err(|_| AppError::BadRequest(format!("invalid IMAP hostname: {host}")))?;
    let tls = connector
        .connect(server_name, tcp)
        .await
        .map_err(|e| AppError::Upstream(format!("IMAP TLS handshake failed: {e}")))?;
    Ok(ImapTransport::Tls(Box::new(tls)))
}

#[cfg(test)]
fn is_loopback_host(host: &str) -> bool {
    matches!(host, "127.0.0.1" | "::1" | "localhost")
}

async fn discover_mailboxes(
    session: &mut Session<ImapTransport>,
    config: &ImapConfig,
) -> Result<SpecialUseMailboxes, AppError> {
    let needs_sent = config.sent_mailbox.is_none();
    let needs_drafts = config.drafts_mailbox.is_none();

    let mut sent = config.sent_mailbox.clone();
    let mut drafts = config.drafts_mailbox.clone();

    if needs_sent || needs_drafts {
        let stream = timeout(IMAP_IO_TIMEOUT, session.list(Some(""), Some("*")))
            .await
            .map_err(|_| AppError::Upstream("IMAP LIST timed out".into()))?
            .map_err(|e| AppError::Upstream(format!("IMAP LIST failed: {e}")))?;

        let names: Vec<_> = timeout(IMAP_IO_TIMEOUT, stream.try_collect())
            .await
            .map_err(|_| AppError::Upstream("IMAP LIST stream timed out".into()))?
            .map_err(|e| AppError::Upstream(format!("IMAP LIST stream failed: {e}")))?;

        let selectable: Vec<(&str, &[NameAttribute<'_>])> = names
            .iter()
            .filter(|n| !n.attributes().contains(&NameAttribute::NoSelect))
            .map(|n| (n.name(), n.attributes()))
            .collect();

        if sent.is_none() {
            sent = pick_special_mailbox(
                &selectable,
                |attr| {
                    matches!(attr, NameAttribute::Sent)
                        || matches!(attr, NameAttribute::Extension(ext) if ext.eq_ignore_ascii_case("\\Sent"))
                },
                &["Sent", "Sent Messages", "Sent Items"],
            );
        }

        if drafts.is_none() {
            drafts = pick_special_mailbox(
                &selectable,
                |attr| {
                    matches!(attr, NameAttribute::Drafts)
                        || matches!(attr, NameAttribute::Extension(ext) if ext.eq_ignore_ascii_case("\\Drafts"))
                },
                &["Drafts", "[Gmail]/Drafts"],
            );
        }
    }

    Ok(SpecialUseMailboxes {
        inbox: config.inbox_mailbox.clone(),
        sent: sent.unwrap_or_else(|| "Sent".to_string()),
        drafts: drafts.unwrap_or_else(|| "Drafts".to_string()),
    })
}

fn pick_special_mailbox(
    selectable: &[(&str, &[NameAttribute<'_>])],
    matches_attr: impl Fn(&NameAttribute<'_>) -> bool,
    fallback_names: &[&str],
) -> Option<String> {
    if let Some((name, _)) = selectable
        .iter()
        .find(|(_, attrs)| attrs.iter().any(&matches_attr))
    {
        return Some((*name).to_string());
    }
    for candidate in fallback_names {
        if let Some((name, _)) = selectable
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(candidate))
        {
            return Some((*name).to_string());
        }
    }
    None
}

#[derive(Debug, Clone)]
struct ParsedMailboxMessage {
    uid: u32,
    message_id: Option<String>,
    in_reply_to: Option<String>,
    references: Vec<String>,
    subject: Option<String>,
    from_display: Option<String>,
    from_address: Option<String>,
    snippet: Option<String>,
    timestamp: Option<DateTime<Utc>>,
    timestamp_rfc3339: Option<String>,
    auto_submitted: Option<String>,
    precedence: Option<String>,
}

async fn fetch_mailbox_messages(
    session: &mut Session<ImapTransport>,
    mailbox: &str,
    since_str: &str,
    include_snippet: bool,
) -> Result<Vec<ParsedMailboxMessage>, AppError> {
    timeout(IMAP_IO_TIMEOUT, session.examine(mailbox))
        .await
        .map_err(|_| AppError::Upstream(format!("IMAP EXAMINE {mailbox} timed out")))?
        .map_err(|e| AppError::Upstream(format!("IMAP EXAMINE {mailbox} failed: {e}")))?;

    let uids_set = timeout(
        IMAP_IO_TIMEOUT,
        session.uid_search(format!("SINCE {since_str}")),
    )
    .await
    .map_err(|_| AppError::Upstream(format!("IMAP UID SEARCH {mailbox} timed out")))?
    .map_err(|e| AppError::Upstream(format!("IMAP UID SEARCH {mailbox} failed: {e}")))?;

    let mut uids: Vec<u32> = uids_set.into_iter().collect();
    uids.sort_unstable_by(|a, b| b.cmp(a));
    uids.truncate(MAIL_SYNC_MAX_MESSAGES);
    uids.sort_unstable();

    if uids.is_empty() {
        return Ok(Vec::new());
    }

    let query = if include_snippet {
        "(UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES AUTO-SUBMITTED PRECEDENCE CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.4096>)"
    } else {
        "(UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES)])"
    };

    let mut out = Vec::new();
    for chunk in uids.chunks(MAIL_FETCH_BATCH_SIZE) {
        let uid_set = format_uid_set(chunk);
        let stream = timeout(IMAP_IO_TIMEOUT, session.uid_fetch(&uid_set, query))
            .await
            .map_err(|_| AppError::Upstream(format!("IMAP UID FETCH {mailbox} timed out")))?
            .map_err(|e| AppError::Upstream(format!("IMAP UID FETCH {mailbox} failed: {e}")))?;

        let rows: Vec<_> = timeout(IMAP_IO_TIMEOUT, stream.try_collect())
            .await
            .map_err(|_| AppError::Upstream(format!("IMAP fetch stream {mailbox} timed out")))?
            .map_err(|e| AppError::Upstream(format!("IMAP fetch stream {mailbox} failed: {e}")))?;

        for row in rows {
            // Confirm `uid_fetch` never pulls non-peek flags into DB unless present.
            let Some(uid) = row.uid else { continue };
            let internal_date = row.internal_date().map(|d| d.with_timezone(&Utc));
            let header_bytes = row.header().unwrap_or(&[]);
            let text_bytes = if include_snippet {
                row.text().unwrap_or(&[])
            } else {
                &[]
            };
            if let Some(parsed) = parse_fetch_bytes(uid, internal_date, header_bytes, text_bytes) {
                out.push(parsed);
            }
        }
    }

    Ok(out)
}

fn parse_fetch_bytes(
    uid: u32,
    internal_date: Option<DateTime<Utc>>,
    header_bytes: &[u8],
    text_bytes: &[u8],
) -> Option<ParsedMailboxMessage> {
    let mut combined = Vec::with_capacity(header_bytes.len() + text_bytes.len() + 4);
    combined.extend_from_slice(header_bytes);
    if !header_bytes.ends_with(b"\r\n\r\n") && !header_bytes.ends_with(b"\n\n") {
        if header_bytes.ends_with(b"\r\n") || header_bytes.ends_with(b"\n") {
            combined.extend_from_slice(b"\r\n");
        } else {
            combined.extend_from_slice(b"\r\n\r\n");
        }
    }
    combined.extend_from_slice(text_bytes);

    let msg = MessageParser::default().parse(&combined)?;
    let headers = msg.headers();

    let message_id = headers.message_id().and_then(canonicalize_message_id);
    let in_reply_to = headers
        .in_reply_to()
        .and_then(|tl| tl.first())
        .and_then(canonicalize_message_id);
    let references: Vec<String> = headers
        .references()
        .map(|tl| tl.iter().filter_map(canonicalize_message_id).collect())
        .unwrap_or_default();

    let subject = headers
        .subject()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let (from_display, from_address) = headers
        .from()
        .and_then(|al| al.first())
        .map(|addr| {
            let email = addr
                .address()
                .map(|a| a.trim().to_string())
                .filter(|a| !a.is_empty());
            let display = match (addr.name().map(str::trim).filter(|n| !n.is_empty()), &email) {
                (Some(name), Some(em)) => Some(format!("{name} <{em}>")),
                (None, Some(em)) => Some(em.clone()),
                (Some(name), None) => Some(name.to_string()),
                (None, None) => None,
            };
            (display, email.map(|e| e.to_ascii_lowercase()))
        })
        .unwrap_or((None, None));

    let timestamp = headers
        .date()
        .and_then(|dt| DateTime::parse_from_rfc3339(&dt.to_rfc3339()).ok())
        .map(|dt| dt.with_timezone(&Utc))
        .or(internal_date);
    let timestamp_rfc3339 = timestamp.map(|dt| dt.to_rfc3339_opts(SecondsFormat::Secs, true));

    let auto_submitted = header_text(headers, "Auto-Submitted");
    let precedence = header_text(headers, "Precedence");

    let raw_body = msg
        .body_text(0)
        .map(|c| c.into_owned())
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            (!text_bytes.is_empty()).then(|| String::from_utf8_lossy(text_bytes).into_owned())
        });
    let snippet = raw_body.and_then(|s| format_snippet(&s));

    Some(ParsedMailboxMessage {
        uid,
        message_id,
        in_reply_to,
        references,
        subject,
        from_display,
        from_address,
        snippet,
        timestamp,
        timestamp_rfc3339,
        auto_submitted,
        precedence,
    })
}

fn header_text(headers: mail_parser::Headers<'_>, name: &str) -> Option<String> {
    let hdr = headers.get(HeaderName::Other(name.into()))?;
    hdr.value()
        .as_text()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let raw = String::from_utf8_lossy(hdr.raw_value()).trim().to_string();
            (!raw.is_empty()).then_some(raw)
        })
}

fn reduce_threads(
    inbox_msgs: Vec<ParsedMailboxMessage>,
    sent_msgs: Vec<ParsedMailboxMessage>,
    inbox_mailbox: &str,
    owner_email: &str,
) -> Vec<SyncedMailThread> {
    let owner_lower = owner_email.trim().to_ascii_lowercase();

    // Collect every Message-ID and thread root touched by Sent messages along with newest Sent time.
    let mut sent_referenced_ids: HashSet<String> = HashSet::new();
    let mut sent_latest_by_root: HashMap<String, DateTime<Utc>> = HashMap::new();
    for sent in &sent_msgs {
        if let Some(id) = &sent.message_id {
            sent_referenced_ids.insert(id.clone());
        }
        if let Some(irt) = &sent.in_reply_to {
            sent_referenced_ids.insert(irt.clone());
        }
        for r in &sent.references {
            sent_referenced_ids.insert(r.clone());
        }
        let root = derive_thread_key(
            sent.message_id.as_deref(),
            sent.in_reply_to.as_deref(),
            &sent.references,
            sent.subject.as_deref(),
        );
        if let Some(ts) = sent.timestamp {
            sent_latest_by_root
                .entry(root)
                .and_modify(|prev| {
                    if ts > *prev {
                        *prev = ts;
                    }
                })
                .or_insert(ts);
        } else {
            sent_latest_by_root
                .entry(root)
                .or_insert_with(|| DateTime::<Utc>::MIN_UTC);
        }
    }

    let mut by_thread: HashMap<String, ParsedMailboxMessage> = HashMap::new();
    for msg in inbox_msgs {
        let key = derive_thread_key(
            msg.message_id.as_deref(),
            msg.in_reply_to.as_deref(),
            &msg.references,
            msg.subject.as_deref(),
        );
        match by_thread.get(&key) {
            Some(existing) if (existing.timestamp, existing.uid) >= (msg.timestamp, msg.uid) => {}
            _ => {
                by_thread.insert(key, msg);
            }
        }
    }

    let mut threads: Vec<SyncedMailThread> = by_thread
        .into_iter()
        .map(|(thread_id, msg)| {
            let sent_replied = msg
                .message_id
                .as_ref()
                .is_some_and(|id| sent_referenced_ids.contains(id))
                || sent_latest_by_root.get(&thread_id).is_some_and(|sent_ts| {
                    msg.timestamp.map(|in_ts| *sent_ts >= in_ts).unwrap_or(true)
                });

            let is_self = msg
                .from_address
                .as_deref()
                .is_some_and(|addr| !owner_lower.is_empty() && addr == owner_lower);

            let is_auto_submitted = msg
                .auto_submitted
                .as_deref()
                .is_some_and(|v| !v.eq_ignore_ascii_case("no"));

            let is_bulk_precedence = msg.precedence.as_deref().is_some_and(|v| {
                matches!(v.to_ascii_lowercase().as_str(), "bulk" | "list" | "junk")
            });

            let is_noreply = msg.from_address.as_deref().is_some_and(is_automated_sender);

            let needs_reply = !sent_replied
                && !is_self
                && !is_auto_submitted
                && !is_bulk_precedence
                && !is_noreply;

            let references_header = (!msg.references.is_empty()).then(|| msg.references.join(" "));

            SyncedMailThread {
                thread_id,
                message_id: msg.message_id,
                imap_uid: Some(i64::from(msg.uid)),
                mailbox: inbox_mailbox.to_string(),
                in_reply_to: msg.in_reply_to,
                references_header,
                subject: msg.subject,
                from_email: msg.from_display,
                snippet: msg.snippet,
                needs_reply,
                last_message_at: msg.timestamp_rfc3339,
            }
        })
        .collect();

    threads.sort_by(|a, b| b.last_message_at.cmp(&a.last_message_at));
    threads
}

struct BuiltDraft {
    message_id: String,
    raw_rfc822: Vec<u8>,
}

fn build_draft_rfc822(owner: &str, draft: &DraftMessage) -> Result<BuiltDraft, AppError> {
    let from_clean = strip_crlf(owner);
    let from_mailbox: Mailbox = from_clean
        .parse()
        .map_err(|_| AppError::BadRequest("invalid IMAP_USER mailbox address".into()))?;

    let to_clean = strip_crlf(&draft.to);
    if to_clean.is_empty() {
        return Err(AppError::BadRequest(
            "draft recipient address is required".into(),
        ));
    }
    let to_mailbox: Mailbox = to_clean
        .parse()
        .map_err(|_| AppError::BadRequest("invalid recipient email address".into()))?;

    let subject_clean = strip_crlf(&draft.subject);
    let domain = owner
        .split_once('@')
        .map(|(_, d)| strip_crlf(d))
        .filter(|d| !d.is_empty())
        .unwrap_or_else(|| "career-os.local".to_string());
    let raw_id = format!("career-os-{}@{domain}", crate::db::new_id());
    let message_id = format!("<{raw_id}>");

    let mut builder: MessageBuilder = lettre::Message::builder()
        .from(from_mailbox)
        .to(to_mailbox)
        .subject(subject_clean)
        .message_id(Some(message_id.clone()))
        .header(ContentType::TEXT_PLAIN);

    if let Some(in_reply_to) = draft
        .in_reply_to
        .as_deref()
        .and_then(canonicalize_message_id)
    {
        builder = builder.in_reply_to(in_reply_to.clone());
        let refs = draft
            .references
            .as_deref()
            .map(strip_crlf)
            .filter(|r| !r.is_empty())
            .unwrap_or(in_reply_to);
        builder = builder.references(refs);
    }

    let message = builder
        .body(draft.body.clone())
        .map_err(|e| AppError::Internal(anyhow::anyhow!("failed building RFC 5322 draft: {e}")))?;

    Ok(BuiltDraft {
        message_id,
        raw_rfc822: message.formatted(),
    })
}

async fn resolve_appended_uid(
    session: &mut Session<ImapTransport>,
    drafts_mailbox: &str,
    message_id: &str,
) -> Option<u32> {
    if timeout(IMAP_IO_TIMEOUT, session.select(drafts_mailbox))
        .await
        .ok()?
        .is_err()
    {
        return None;
    }

    let bare_id = message_id.trim_matches(|c| c == '<' || c == '>' || c == '"');
    let search_query = format!("HEADER Message-ID \"{bare_id}\"");
    let uids = timeout(IMAP_IO_TIMEOUT, session.uid_search(&search_query))
        .await
        .ok()?
        .ok()?;
    uids.into_iter().max()
}

async fn cleanup_superseded_draft(
    session: &mut Session<ImapTransport>,
    drafts_mailbox: &str,
    old_uid: u32,
) {
    if timeout(IMAP_IO_TIMEOUT, session.select(drafts_mailbox))
        .await
        .ok()
        .transpose()
        .is_err()
    {
        return;
    }
    let uid_str = old_uid.to_string();
    if let Ok(Ok(stream)) = timeout(
        IMAP_IO_TIMEOUT,
        session.uid_store(&uid_str, "+FLAGS.SILENT (\\Deleted)"),
    )
    .await
    {
        let _: Result<Vec<_>, _> = timeout(Duration::from_secs(5), stream.try_collect())
            .await
            .unwrap_or(Ok(Vec::new()));
    }
    if let Ok(Ok(stream)) = timeout(IMAP_IO_TIMEOUT, session.uid_expunge(&uid_str)).await {
        let _: Result<Vec<_>, _> = timeout(Duration::from_secs(5), stream.try_collect())
            .await
            .unwrap_or(Ok(Vec::new()));
    }
}

pub(crate) fn canonicalize_message_id(raw: &str) -> Option<String> {
    let cleaned = raw
        .trim()
        .trim_matches(|c| c == '<' || c == '>' || c == '"' || c == '\r' || c == '\n')
        .trim();
    if cleaned.is_empty() || !cleaned.contains('@') {
        return None;
    }
    Some(format!("<{cleaned}>"))
}

fn derive_thread_key(
    message_id: Option<&str>,
    in_reply_to: Option<&str>,
    references: &[String],
    subject: Option<&str>,
) -> String {
    if let Some(root) = references.first() {
        return root.clone();
    }
    if let Some(irt) = in_reply_to {
        return irt.to_string();
    }
    if let Some(mid) = message_id {
        return mid.to_string();
    }
    let normalized = normalize_subject(subject.unwrap_or(""));
    let digest = Sha256::digest(normalized.as_bytes());
    format!(
        "subj:{:x}",
        &digest[..8]
            .iter()
            .fold(0u64, |acc, &b| (acc << 8) | u64::from(b))
    )
}

fn normalize_subject(subject: &str) -> String {
    let mut s = subject.trim().to_ascii_lowercase();
    loop {
        let trimmed = s.trim_start();
        if let Some(rest) = trimmed
            .strip_prefix("re:")
            .or_else(|| trimmed.strip_prefix("fwd:"))
            .or_else(|| trimmed.strip_prefix("fw:"))
        {
            s = rest.to_string();
        } else {
            return trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
        }
    }
}

fn is_automated_sender(addr_lower: &str) -> bool {
    let Some((local, _)) = addr_lower.split_once('@') else {
        return false;
    };
    let base_local = local.split('+').next().unwrap_or(local);
    AUTOMATED_LOCAL_PARTS.contains(&base_local)
        || base_local.starts_with("noreply")
        || base_local.starts_with("no-reply")
        || base_local.starts_with("donotreply")
}

fn format_snippet(raw: &str) -> Option<String> {
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return None;
    }
    let truncated: String = collapsed.chars().take(SNIPPET_MAX_CHARS).collect();
    if collapsed.chars().count() > SNIPPET_MAX_CHARS {
        Some(format!("{truncated}..."))
    } else {
        Some(truncated)
    }
}

fn strip_crlf(raw: &str) -> String {
    raw.chars()
        .filter(|c| !matches!(c, '\r' | '\n' | '\0'))
        .collect::<String>()
        .trim()
        .to_string()
}

pub(crate) fn format_imap_date(date: NaiveDate) -> String {
    use chrono::Datelike;
    let month = IMAP_MONTHS[(date.month0() as usize).min(11)];
    format!("{:02}-{month}-{:04}", date.day(), date.year())
}

fn format_uid_set(uids: &[u32]) -> String {
    if uids.is_empty() {
        return String::new();
    }
    let mut parts = Vec::new();
    let mut start = uids[0];
    let mut end = uids[0];
    for &uid in &uids[1..] {
        if uid == end.saturating_add(1) {
            end = uid;
        } else {
            parts.push(if start == end {
                start.to_string()
            } else {
                format!("{start}:{end}")
            });
            start = uid;
            end = uid;
        }
    }
    parts.push(if start == end {
        start.to_string()
    } else {
        format!("{start}:{end}")
    });
    parts.join(",")
}

fn build_alert_search_query(since_date: Option<NaiveDate>, senders: &[&str]) -> String {
    let mut from_expr = format!("FROM \"{}\"", senders[0]);
    for sender in &senders[1..] {
        from_expr = format!("OR ({from_expr}) (FROM \"{sender}\")");
    }
    match since_date {
        Some(date) => format!("({from_expr}) SINCE {}", format_imap_date(date)),
        None => from_expr,
    }
}

/// Inspects an IMAP `BODYSTRUCTURE` tree recursively and rejects any message with
/// explicit `attachment` disposition, embedded `message/rfc822`, or non-inline binary parts.
pub(crate) fn bodystructure_has_attachment(bs: &BodyStructure<'_>) -> bool {
    match bs {
        BodyStructure::Multipart { common, bodies, .. } => {
            common
                .disposition
                .as_ref()
                .is_some_and(|d| d.ty.eq_ignore_ascii_case("attachment"))
                || bodies.iter().any(bodystructure_has_attachment)
        }
        BodyStructure::Basic { common, .. } | BodyStructure::Text { common, .. } => {
            if common
                .disposition
                .as_ref()
                .is_some_and(|d| d.ty.eq_ignore_ascii_case("attachment"))
            {
                return true;
            }
            if common.ty.ty.eq_ignore_ascii_case("application")
                && !common.ty.subtype.eq_ignore_ascii_case("pgp-signature")
            {
                return true;
            }
            false
        }
        BodyStructure::Message { .. } => true,
    }
}

/// Unused Flag import guard helper for verifying zero `\Seen` flags in sync queries.
#[allow(dead_code)]
fn has_seen_flag(flags: impl Iterator<Item = Flag<'static>>) -> bool {
    flags.into_iter().any(|f| f == Flag::Seen)
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::{Arc, Mutex};

    use tokio::{
        io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
        net::TcpListener,
    };

    use super::*;

    #[derive(Debug, Clone)]
    pub(crate) struct MockMessage {
        pub(crate) uid: u32,
        pub(crate) rfc822: Vec<u8>,
        pub(crate) flags: Vec<String>,
        pub(crate) has_attachment_bodystructure: bool,
        pub(crate) declared_size: Option<u32>,
    }

    #[derive(Debug, Clone)]
    pub(crate) struct MockImapServerState {
        pub(crate) commands: Vec<String>,
        pub(crate) mailboxes: HashMap<String, Vec<MockMessage>>,
        pub(crate) mailbox_attrs: HashMap<String, Vec<String>>,
        pub(crate) next_uid: u32,
        pub(crate) fail_append: bool,
    }

    impl Default for MockImapServerState {
        fn default() -> Self {
            let mut mailboxes = HashMap::new();
            mailboxes.insert("INBOX".into(), Vec::new());
            mailboxes.insert("Sent Messages".into(), Vec::new());
            mailboxes.insert("Apple Drafts".into(), Vec::new());
            let mut mailbox_attrs = HashMap::new();
            mailbox_attrs.insert("INBOX".into(), vec!["\\HasNoChildren".into()]);
            mailbox_attrs.insert(
                "Sent Messages".into(),
                vec!["\\HasNoChildren".into(), "\\Sent".into()],
            );
            mailbox_attrs.insert(
                "Apple Drafts".into(),
                vec!["\\HasNoChildren".into(), "\\Drafts".into()],
            );
            Self {
                commands: Vec::new(),
                mailboxes,
                mailbox_attrs,
                next_uid: 100,
                fail_append: false,
            }
        }
    }

    pub(crate) async fn spawn_mock_imap(
        state: Arc<Mutex<MockImapServerState>>,
    ) -> (u16, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = tokio::spawn(async move {
            loop {
                let Ok((socket, _)) = listener.accept().await else {
                    break;
                };
                let state = Arc::clone(&state);
                tokio::spawn(async move {
                    let (reader_half, mut writer) = socket.into_split();
                    let mut reader = BufReader::new(reader_half);
                    let _ = writer
                        .write_all(b"* OK [CAPABILITY IMAP4rev1 UIDPLUS] Mock IMAP ready\r\n")
                        .await;
                    let mut selected = "INBOX".to_string();
                    let mut line = String::new();
                    loop {
                        line.clear();
                        let Ok(n) = reader.read_line(&mut line).await else {
                            break;
                        };
                        if n == 0 {
                            break;
                        }
                        let trimmed = line.trim_end_matches(['\r', '\n']);
                        state.lock().unwrap().commands.push(trimmed.to_string());
                        let mut parts = trimmed.splitn(3, ' ');
                        let tag = parts.next().unwrap_or("A0");
                        let cmd = parts.next().unwrap_or("").to_ascii_uppercase();
                        let rest = parts.next().unwrap_or("");

                        match cmd.as_str() {
                            "LOGIN" => {
                                let _ = writer
                                    .write_all(format!("{tag} OK LOGIN completed\r\n").as_bytes())
                                    .await;
                            }
                            "LIST" => {
                                let lines: Vec<String> = {
                                    let st = state.lock().unwrap();
                                    let mut keys: Vec<_> = st.mailboxes.keys().cloned().collect();
                                    keys.sort();
                                    keys.into_iter()
                                        .map(|name| {
                                            let attrs = st
                                                .mailbox_attrs
                                                .get(&name)
                                                .cloned()
                                                .unwrap_or_default()
                                                .join(" ");
                                            format!("* LIST ({attrs}) \"/\" \"{name}\"\r\n")
                                        })
                                        .collect()
                                };
                                for l in lines {
                                    let _ = writer.write_all(l.as_bytes()).await;
                                }
                                let _ = writer
                                    .write_all(format!("{tag} OK LIST completed\r\n").as_bytes())
                                    .await;
                            }
                            "SELECT" | "EXAMINE" => {
                                selected = unquote_imap(rest);
                                let exists = state
                                    .lock()
                                    .unwrap()
                                    .mailboxes
                                    .get(&selected)
                                    .map(|m| m.len())
                                    .unwrap_or(0);
                                let _ = writer
                                    .write_all(
                                        format!(
                                            "* {exists} EXISTS\r\n{tag} OK {cmd} completed\r\n"
                                        )
                                        .as_bytes(),
                                    )
                                    .await;
                            }
                            "UID" => {
                                let mut uparts = rest.splitn(2, ' ');
                                let sub = uparts.next().unwrap_or("").to_ascii_uppercase();
                                let subrest = uparts.next().unwrap_or("");
                                match sub.as_str() {
                                    "SEARCH" => {
                                        let uids = handle_mock_search(&state, &selected, subrest);
                                        let uid_str = uids
                                            .iter()
                                            .map(|u| u.to_string())
                                            .collect::<Vec<_>>()
                                            .join(" ");
                                        let search_line = if uid_str.is_empty() {
                                            "* SEARCH\r\n".to_string()
                                        } else {
                                            format!("* SEARCH {uid_str}\r\n")
                                        };
                                        let _ = writer.write_all(search_line.as_bytes()).await;
                                        let _ = writer
                                            .write_all(
                                                format!("{tag} OK UID SEARCH completed\r\n")
                                                    .as_bytes(),
                                            )
                                            .await;
                                    }
                                    "FETCH" => {
                                        let mut fparts = subrest.splitn(2, ' ');
                                        let uid_expr = fparts.next().unwrap_or("");
                                        let items = fparts.next().unwrap_or("");
                                        let want_uids = parse_uid_expr(uid_expr);
                                        let non_peek = items.contains("BODY[")
                                            && !items.contains("BODY.PEEK[");
                                        let msgs: Vec<MockMessage> = {
                                            let mut st = state.lock().unwrap();
                                            let list =
                                                st.mailboxes.entry(selected.clone()).or_default();
                                            if non_peek {
                                                for m in list.iter_mut() {
                                                    if want_uids.contains(&m.uid)
                                                        && !m.flags.iter().any(|f| f == "\\Seen")
                                                    {
                                                        m.flags.push("\\Seen".into());
                                                    }
                                                }
                                            }
                                            list.iter()
                                                .enumerate()
                                                .filter(|(_, m)| want_uids.contains(&m.uid))
                                                .map(|(_, m)| m.clone())
                                                .collect()
                                        };
                                        for (idx, m) in msgs.iter().enumerate() {
                                            let seq = idx + 1;
                                            write_mock_fetch(&mut writer, seq, m, items).await;
                                        }
                                        let _ = writer
                                            .write_all(
                                                format!("{tag} OK UID FETCH completed\r\n")
                                                    .as_bytes(),
                                            )
                                            .await;
                                    }
                                    "STORE" => {
                                        let mut sparts = subrest.splitn(2, ' ');
                                        let uid = sparts
                                            .next()
                                            .unwrap_or("0")
                                            .parse::<u32>()
                                            .unwrap_or(0);
                                        let _flag_cmd = sparts.next().unwrap_or("");
                                        {
                                            let mut st = state.lock().unwrap();
                                            if let Some(list) = st.mailboxes.get_mut(&selected) {
                                                if let Some(msg) =
                                                    list.iter_mut().find(|m| m.uid == uid)
                                                {
                                                    msg.flags.push("\\Deleted".into());
                                                }
                                            }
                                        }
                                        let _ = writer
                                            .write_all(
                                                format!("{tag} OK UID STORE completed\r\n")
                                                    .as_bytes(),
                                            )
                                            .await;
                                    }
                                    "EXPUNGE" => {
                                        let uid = subrest.trim().parse::<u32>().unwrap_or(0);
                                        {
                                            let mut st = state.lock().unwrap();
                                            if let Some(list) = st.mailboxes.get_mut(&selected) {
                                                list.retain(|m| {
                                                    !(m.uid == uid
                                                        && m.flags.iter().any(|f| f == "\\Deleted"))
                                                });
                                            }
                                        }
                                        let _ = writer
                                            .write_all(
                                                format!("{tag} OK UID EXPUNGE completed\r\n")
                                                    .as_bytes(),
                                            )
                                            .await;
                                    }
                                    _ => {
                                        let _ = writer
                                            .write_all(
                                                format!("{tag} BAD unsupported UID command\r\n")
                                                    .as_bytes(),
                                            )
                                            .await;
                                    }
                                }
                            }
                            "APPEND" => {
                                // Extract `{len}` from end of APPEND command line.
                                let open = rest.rfind('{').unwrap_or(rest.len());
                                let close = rest.rfind('}').unwrap_or(rest.len());
                                let len: usize = rest
                                    .get(open + 1..close)
                                    .and_then(|s| s.parse().ok())
                                    .unwrap_or(0);
                                let mailbox =
                                    unquote_imap(rest.split(" (").next().unwrap_or(rest).trim());
                                let should_fail = state.lock().unwrap().fail_append;
                                let _ = writer.write_all(b"+ Ready for literal data\r\n").await;
                                let mut buf = vec![0u8; len];
                                let _ = reader.read_exact(&mut buf).await;
                                // consume trailing CRLF after literal
                                let mut crlf = [0u8; 2];
                                let _ = reader.read_exact(&mut crlf).await;
                                if should_fail {
                                    let _ = writer
                                        .write_all(
                                            format!("{tag} NO APPEND refused\r\n").as_bytes(),
                                        )
                                        .await;
                                } else {
                                    {
                                        let mut st = state.lock().unwrap();
                                        let uid = st.next_uid;
                                        st.next_uid += 1;
                                        st.mailboxes.entry(mailbox).or_default().push(
                                            MockMessage {
                                                uid,
                                                rfc822: buf,
                                                flags: vec!["\\Draft".into(), "\\Seen".into()],
                                                has_attachment_bodystructure: false,
                                                declared_size: None,
                                            },
                                        );
                                    }
                                    let _ = writer
                                        .write_all(
                                            format!("{tag} OK APPEND completed\r\n").as_bytes(),
                                        )
                                        .await;
                                }
                            }
                            "LOGOUT" => {
                                let _ = writer
                                    .write_all(
                                        format!(
                                            "* BYE logging out\r\n{tag} OK LOGOUT completed\r\n"
                                        )
                                        .as_bytes(),
                                    )
                                    .await;
                                break;
                            }
                            _ => {
                                let _ = writer
                                    .write_all(format!("{tag} OK {cmd} completed\r\n").as_bytes())
                                    .await;
                            }
                        }
                    }
                });
            }
        });
        (port, handle)
    }

    fn unquote_imap(s: &str) -> String {
        s.trim()
            .trim_matches('"')
            .replace("\\\"", "\"")
            .replace("\\\\", "\\")
    }

    fn parse_uid_expr(expr: &str) -> Vec<u32> {
        let mut out = Vec::new();
        for part in expr.split(',') {
            if let Some((a, b)) = part.split_once(':') {
                let start: u32 = a.parse().unwrap_or(0);
                let end: u32 = b.parse().unwrap_or(0);
                out.extend(start..=end);
            } else if let Ok(v) = part.parse::<u32>() {
                out.push(v);
            }
        }
        out
    }

    fn handle_mock_search(
        state: &Arc<Mutex<MockImapServerState>>,
        mailbox: &str,
        query: &str,
    ) -> Vec<u32> {
        let st = state.lock().unwrap();
        let Some(msgs) = st.mailboxes.get(mailbox) else {
            return Vec::new();
        };
        if let Some((_, needle_rest)) = query.split_once("HEADER Message-ID ") {
            let needle = unquote_imap(needle_rest);
            return msgs
                .iter()
                .filter(|m| String::from_utf8_lossy(&m.rfc822).contains(&needle))
                .map(|m| m.uid)
                .collect();
        }
        msgs.iter().map(|m| m.uid).collect()
    }

    async fn write_mock_fetch(
        writer: &mut tokio::net::tcp::OwnedWriteHalf,
        seq: usize,
        m: &MockMessage,
        items: &str,
    ) {
        let raw_str = String::from_utf8_lossy(&m.rfc822);
        let split_pos = raw_str
            .find("\r\n\r\n")
            .map(|p| (p + 4, p + 4))
            .or_else(|| raw_str.find("\n\n").map(|p| (p + 2, p + 2)))
            .unwrap_or((m.rfc822.len(), m.rfc822.len()));
        let hdr_bytes = &m.rfc822[..split_pos.0];
        let body_bytes = &m.rfc822[split_pos.1..];
        let size = m.declared_size.unwrap_or(m.rfc822.len() as u32);

        let mut parts = vec![format!("UID {}", m.uid)];
        if items.contains("INTERNALDATE") {
            parts.push("INTERNALDATE \"02-Dec-2026 10:00:00 +0000\"".into());
        }
        if items.contains("RFC822.SIZE") {
            parts.push(format!("RFC822.SIZE {size}"));
        }
        if items.contains("BODYSTRUCTURE") {
            let bs = if m.has_attachment_bodystructure {
                "BODYSTRUCTURE ((\"TEXT\" \"PLAIN\" (\"CHARSET\" \"utf-8\") NIL NIL \"7BIT\" 10 1 NIL NIL NIL)(\"APPLICATION\" \"PDF\" (\"NAME\" \"evil.pdf\") NIL NIL \"BASE64\" 100 NIL (\"ATTACHMENT\" (\"FILENAME\" \"evil.pdf\")) NIL) \"MIXED\")".to_string()
            } else {
                "BODYSTRUCTURE (\"TEXT\" \"PLAIN\" (\"CHARSET\" \"utf-8\") NIL NIL \"7BIT\" 20 1 NIL NIL NIL)".to_string()
            };
            parts.push(bs);
        }
        if items.contains("BODY.PEEK[HEADER.FIELDS") {
            let section = "BODY[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES AUTO-SUBMITTED PRECEDENCE CONTENT-TYPE CONTENT-TRANSFER-ENCODING)]";
            parts.push(format!(
                "{section} {{{}}}\r\n{}",
                hdr_bytes.len(),
                String::from_utf8_lossy(hdr_bytes)
            ));
        }
        if items.contains("BODY.PEEK[TEXT]") {
            let truncated = &body_bytes[..body_bytes.len().min(4096)];
            parts.push(format!(
                "BODY[TEXT]<0> {{{}}}\r\n{}",
                truncated.len(),
                String::from_utf8_lossy(truncated)
            ));
        }
        if items.contains("BODY.PEEK[]") {
            parts.push(format!(
                "BODY[] {{{}}}\r\n{}",
                m.rfc822.len(),
                String::from_utf8_lossy(&m.rfc822)
            ));
        }
        let line = format!("* {seq} FETCH ({})\r\n", parts.join(" "));
        let _ = writer.write_all(line.as_bytes()).await;
    }

    pub(crate) fn loopback_config(port: u16) -> ImapConfig {
        ImapConfig {
            host: Some("127.0.0.1".into()),
            port,
            user: Some("you@example.com".into()),
            password: Some("app-password-secret".into()),
            inbox_mailbox: "INBOX".into(),
            sent_mailbox: None,
            drafts_mailbox: None,
            sync_interval_hours: 12,
            auth_serv_id: None,
            config_errors: Vec::new(),
        }
    }

    #[tokio::test]
    async fn special_use_fetch_peek_needs_reply_and_draft_append_with_cleanup() {
        let mut st = MockImapServerState::default();
        st.mailboxes.get_mut("INBOX").unwrap().extend([
            MockMessage {
                uid: 10,
                rfc822: concat!(
                    "From: Recruiter <recruiter@example.com>\r\n",
                    "To: you@example.com\r\n",
                    "Subject: Interview Availability\r\n",
                    "Date: Tue, 01 Dec 2026 10:00:00 +0000\r\n",
                    "Message-ID: <msg-10@example.com>\r\n\r\n",
                    "Can you meet Thursday morning?"
                )
                .as_bytes()
                .to_vec(),
                flags: Vec::new(), // Unseen!
                has_attachment_bodystructure: false,
                declared_size: None,
            },
            MockMessage {
                uid: 11,
                rfc822: concat!(
                    "From: Other Recruiter <other@example.net>\r\n",
                    "To: you@example.com\r\n",
                    "Subject: Follow-up\r\n",
                    "Date: Tue, 01 Dec 2026 09:00:00 +0000\r\n",
                    "Message-ID: <msg-11@example.net>\r\n\r\n",
                    "Any update?"
                )
                .as_bytes()
                .to_vec(),
                flags: Vec::new(),
                has_attachment_bodystructure: false,
                declared_size: None,
            },
            MockMessage {
                uid: 12,
                rfc822: concat!(
                    "From: Notifier <no-reply@example.org>\r\n",
                    "To: you@example.com\r\n",
                    "Subject: Application received\r\n",
                    "Auto-Submitted: auto-generated\r\n",
                    "Date: Tue, 01 Dec 2026 11:00:00 +0000\r\n",
                    "Message-ID: <msg-12@example.org>\r\n\r\n",
                    "We received your application."
                )
                .as_bytes()
                .to_vec(),
                flags: Vec::new(),
                has_attachment_bodystructure: false,
                declared_size: None,
            },
            MockMessage {
                uid: 13,
                rfc822: concat!(
                    "From: Digest <jobs@digest.example.invalid>\r\n",
                    "To: you@example.com\r\n",
                    "Subject: Daily digest\r\n",
                    "Precedence: bulk\r\n",
                    "Date: Tue, 01 Dec 2026 12:00:00 +0000\r\n",
                    "Message-ID: <msg-13@digest.example.invalid>\r\n\r\n",
                    "Top roles this week."
                )
                .as_bytes()
                .to_vec(),
                flags: Vec::new(),
                has_attachment_bodystructure: false,
                declared_size: None,
            },
        ]);
        // Sent reply clears msg-11 needs_reply.
        st.mailboxes
            .get_mut("Sent Messages")
            .unwrap()
            .push(MockMessage {
                uid: 50,
                rfc822: concat!(
                    "From: you@example.com\r\n",
                    "To: other@example.net\r\n",
                    "Subject: Re: Follow-up\r\n",
                    "Date: Tue, 01 Dec 2026 13:00:00 +0000\r\n",
                    "In-Reply-To: <msg-11@example.net>\r\n",
                    "References: <msg-11@example.net>\r\n",
                    "Message-ID: <sent-50@example.com>\r\n\r\n",
                    "Thanks, still interested."
                )
                .as_bytes()
                .to_vec(),
                flags: vec!["\\Seen".into()],
                has_attachment_bodystructure: false,
                declared_size: None,
            });
        // Seed an old draft UID 77 in Apple Drafts.
        st.mailboxes
            .get_mut("Apple Drafts")
            .unwrap()
            .push(MockMessage {
                uid: 77,
                rfc822: b"Subject: Old draft\r\n\r\nOld body".to_vec(),
                flags: vec!["\\Draft".into()],
                has_attachment_bodystructure: false,
                declared_size: None,
            });

        let state = Arc::new(Mutex::new(st));
        let (port, handle) = spawn_mock_imap(Arc::clone(&state)).await;
        let client = ImapClient::from_loopback_config(loopback_config(port));

        let boxes = client.list_special_use_mailboxes().await.unwrap();
        assert_eq!(boxes.sent, "Sent Messages");
        assert_eq!(boxes.drafts, "Apple Drafts");

        let synced = client.fetch_inbox_and_sent().await.unwrap();
        assert_eq!(synced.len(), 4);
        let t10 = synced
            .iter()
            .find(|t| t.message_id.as_deref() == Some("<msg-10@example.com>"))
            .unwrap();
        assert!(t10.needs_reply);
        assert_eq!(
            t10.snippet.as_deref(),
            Some("Can you meet Thursday morning?")
        );
        let t11 = synced
            .iter()
            .find(|t| t.message_id.as_deref() == Some("<msg-11@example.net>"))
            .unwrap();
        assert!(!t11.needs_reply, "Sent reply must clear needs_reply");
        let t12 = synced
            .iter()
            .find(|t| t.message_id.as_deref() == Some("<msg-12@example.org>"))
            .unwrap();
        assert!(
            !t12.needs_reply,
            "Auto-Submitted + no-reply must not need reply"
        );
        let t13 = synced
            .iter()
            .find(|t| t.message_id.as_deref() == Some("<msg-13@digest.example.invalid>"))
            .unwrap();
        assert!(!t13.needs_reply, "Precedence: bulk must not need reply");

        // Verify read never touched `\Seen` flags and used EXAMINE + BODY.PEEK.
        {
            let guard = state.lock().unwrap();
            assert!(guard.commands.iter().any(|c| c.contains("EXAMINE")));
            assert!(guard.commands.iter().any(|c| c.contains("BODY.PEEK[")));
            assert!(!guard.commands.iter().any(|c| c.contains("SEND")));
            for m in &guard.mailboxes["INBOX"] {
                assert!(!m.flags.contains(&"\\Seen".to_string()));
            }
        }

        // Append a draft with header CRLF injection attempt and reply threading, superseding UID 77.
        let appended = client
            .append_draft(
                &DraftMessage {
                    to: "recruiter@example.com".into(),
                    subject: "Re: Interview\r\nBcc: evil@attacker.invalid — ÜTF8".into(),
                    body: "Thursday 10am UTC works.\n".into(),
                    in_reply_to: Some("<msg-10@example.com>".into()),
                    references: None,
                },
                Some(77),
            )
            .await
            .unwrap();
        assert_eq!(appended.mailbox, "Apple Drafts");
        assert!(appended.uid.is_some());

        let drafts_now = state.lock().unwrap().mailboxes["Apple Drafts"].clone();
        assert_eq!(drafts_now.len(), 1, "superseded UID 77 must be expunged");
        let raw_draft = String::from_utf8_lossy(&drafts_now[0].rfc822);
        assert!(!raw_draft.contains("\nBcc:"));
        assert!(raw_draft.contains("In-Reply-To: <msg-10@example.com>"));
        assert!(raw_draft.contains("References: <msg-10@example.com>"));

        // If APPEND fails, an existing draft must NOT be deleted.
        state.lock().unwrap().fail_append = true;
        let current_uid = drafts_now[0].uid;
        let err = client
            .append_draft(
                &DraftMessage {
                    to: "recruiter@example.com".into(),
                    subject: "Will fail".into(),
                    body: "Body".into(),
                    in_reply_to: None,
                    references: None,
                },
                Some(current_uid),
            )
            .await
            .unwrap_err();
        assert!(err.to_string().contains("APPEND"), "{err}");
        assert_eq!(state.lock().unwrap().mailboxes["Apple Drafts"].len(), 1);

        handle.abort();
    }

    #[tokio::test]
    async fn fetch_alert_messages_skips_oversized_and_attachments_before_body_fetch() {
        let mut st = MockImapServerState::default();
        st.mailboxes.get_mut("INBOX").unwrap().extend([
            MockMessage {
                uid: 1,
                rfc822: b"From: jobalerts-noreply@linkedin.com\r\nSubject: ok\r\n\r\nhi".to_vec(),
                flags: Vec::new(),
                has_attachment_bodystructure: false,
                declared_size: Some(64),
            },
            MockMessage {
                uid: 2,
                rfc822: b"From: jobalerts-noreply@linkedin.com\r\nSubject: huge\r\n\r\nbig"
                    .to_vec(),
                flags: Vec::new(),
                has_attachment_bodystructure: false,
                declared_size: Some(2 * 1024 * 1024),
            },
            MockMessage {
                uid: 3,
                rfc822: b"From: jobalerts-noreply@linkedin.com\r\nSubject: attach\r\n\r\npdf"
                    .to_vec(),
                flags: Vec::new(),
                has_attachment_bodystructure: true,
                declared_size: Some(128),
            },
        ]);

        let state = Arc::new(Mutex::new(st));
        let (port, handle) = spawn_mock_imap(Arc::clone(&state)).await;
        let client = ImapClient::from_loopback_config(loopback_config(port));

        let batch = client
            .fetch_alert_messages(None, &["jobalerts-noreply@linkedin.com"], 1_048_576, 20)
            .await
            .unwrap();
        assert_eq!(batch.skipped_oversized, 1);
        assert_eq!(batch.skipped_attachments, 1);
        assert_eq!(batch.messages.len(), 1);
        assert_eq!(batch.messages[0].uid, 1);

        // Verify UID FETCH BODY.PEEK[] was requested ONLY for UID 1, never UIDs 2 or 3.
        let body_fetches: Vec<String> = state
            .lock()
            .unwrap()
            .commands
            .iter()
            .filter(|c| c.contains("BODY.PEEK[]"))
            .cloned()
            .collect();
        assert_eq!(body_fetches.len(), 1);
        assert!(body_fetches[0].contains("UID FETCH 1 "));

        handle.abort();
    }
}
