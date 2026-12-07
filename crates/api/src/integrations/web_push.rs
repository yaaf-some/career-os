//! Web Push sender (EVO-27a, tier 2).
//!
//! `sad-web-push` (with its HTTP clients compiled out) builds the VAPID
//! (ES256) signature and the `aes128gcm` body. The request itself goes through
//! [`Http::post`], so the endpoint, which a browser chose, gets the scanner's
//! guard: https on the default port, no credentials, public addresses only
//! (checked again at connect time), no redirects, and a 64 KiB answer cap.

use std::sync::Arc;

use sad_web_push::{
    request_builder, ContentEncoding, SubscriptionInfo, Urgency, VapidSignatureBuilder,
    WebPushMessageBuilder,
};
use serde::Serialize;

use crate::{
    config::WebPushConfig,
    scanner::{
        http::{Http, PostAnswer},
        ScanError,
    },
};

/// Push services answer with a few lines at most.
const MAX_ANSWER_BYTES: usize = 64 * 1024;
/// How long a push service keeps an undelivered message: a day.
const TTL_SECONDS: u32 = 86_400;
/// Titles and bodies are cut so they read cleanly on a lock screen.
const TITLE_CHARS: usize = 60;
const BODY_CHARS: usize = 120;

/// What the service worker shows. Company, role and an action prompt only.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PushPayload {
    pub title: String,
    pub body: String,
    /// A same-origin path the tap opens (the service worker re-checks it).
    pub url: String,
}

impl PushPayload {
    pub fn new(title: &str, body: &str, url: &str) -> Self {
        Self {
            title: truncate(title, TITLE_CHARS),
            body: truncate(body, BODY_CHARS),
            url: if url.starts_with('/') && !url.starts_with("//") {
                url.to_string()
            } else {
                "/".to_string()
            },
        }
    }
}

fn truncate(text: &str, max: usize) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= max {
        return text;
    }
    let cut: String = text.chars().take(max.saturating_sub(1)).collect();
    format!("{}…", cut.trim_end())
}

/// One registered browser (a `push_subscriptions` row).
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct PushTarget {
    pub id: String,
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
}

/// What one send came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PushOutcome {
    Delivered,
    /// 404 or 410: the browser dropped the subscription. Delete it.
    Gone,
    /// Anything else. Counted against the subscription; no detail is kept
    /// beyond a reason code, because a push service's text is untrusted.
    Failed(&'static str),
}

#[derive(Clone)]
pub struct WebPushClient {
    http: Http,
    private_key: Arc<str>,
    subject: Arc<str>,
    public_key: Arc<str>,
    /// Lets tests reach a loopback mock push service.
    #[cfg(test)]
    insecure: bool,
}

impl std::fmt::Debug for WebPushClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WebPushClient")
            .field("public_key", &self.public_key)
            .field("subject", &self.subject)
            .finish_non_exhaustive()
    }
}

impl WebPushClient {
    /// `None` unless the VAPID keys and subject are all set and valid.
    pub fn from_config(config: &WebPushConfig) -> Option<Self> {
        if !config.is_configured() {
            return None;
        }
        let http = Http::with_user_agent("career-os-push/0.1").ok()?;
        Some(Self {
            http,
            private_key: config.vapid_private_key.as_deref()?.trim().into(),
            subject: config.vapid_subject.as_deref()?.trim().into(),
            public_key: config.vapid_public_key.as_deref()?.trim().into(),
            #[cfg(test)]
            insecure: false,
        })
    }

    #[cfg(test)]
    pub fn loopback(config: &WebPushConfig) -> Option<Self> {
        let mut client = Self::from_config(config)?;
        client.http = Http::loopback();
        client.insecure = true;
        Some(client)
    }

    pub fn public_key(&self) -> &str {
        &self.public_key
    }

    pub async fn send(&self, target: &PushTarget, payload: &PushPayload) -> PushOutcome {
        match self.try_send(target, payload).await {
            Ok(answer) => classify(&answer),
            Err(reason) => PushOutcome::Failed(reason),
        }
    }

    async fn try_send(
        &self,
        target: &PushTarget,
        payload: &PushPayload,
    ) -> Result<PostAnswer, &'static str> {
        let info = SubscriptionInfo::new(
            target.endpoint.as_str(),
            target.p256dh.as_str(),
            target.auth.as_str(),
        );
        let body = serde_json::to_vec(payload).map_err(|_| "payload")?;

        let mut signature = VapidSignatureBuilder::from_base64(&self.private_key, &info)
            .map_err(|_| "vapid_key")?;
        signature.add_claim("sub", self.subject.as_ref());
        #[cfg(test)]
        signature.allow_insecure_endpoint(self.insecure);
        let signature = signature.build().map_err(|_| "vapid_sign")?;

        let mut message = WebPushMessageBuilder::new(&info);
        #[cfg(test)]
        message.allow_insecure_endpoint(self.insecure);
        message.set_ttl(TTL_SECONDS);
        message.set_urgency(Urgency::High);
        message.set_vapid_signature(signature);
        message.set_payload(ContentEncoding::Aes128Gcm, &body);
        let message = message.build().map_err(|_| "message")?;

        let request =
            request_builder::try_build_request::<Vec<u8>>(message).map_err(|_| "request")?;
        let url = request.uri().to_string();
        let headers: Vec<(String, Vec<u8>)> = request
            .headers()
            .iter()
            .map(|(name, value)| (name.as_str().to_string(), value.as_bytes().to_vec()))
            .collect();

        self.http
            .post(&url, &headers, request.into_body(), MAX_ANSWER_BYTES)
            .await
            .map_err(|err| match err {
                ScanError::Refused(_) => "refused",
                ScanError::TooLarge(_) => "answer_too_large",
                _ => "network",
            })
    }
}

fn classify(answer: &PostAnswer) -> PushOutcome {
    match answer.status {
        200..=299 => PushOutcome::Delivered,
        404 | 410 => PushOutcome::Gone,
        429 => PushOutcome::Failed("rate_limited"),
        500..=599 => PushOutcome::Failed("push_service_error"),
        _ => PushOutcome::Failed("rejected"),
    }
}

#[cfg(test)]
pub mod tests {
    use std::sync::{Arc, Mutex};

    use axum::{
        extract::State,
        http::{HeaderMap, StatusCode},
        routing::post,
        Router,
    };
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
    use p256::{elliptic_curve::sec1::ToSec1Point, elliptic_curve::Generate, SecretKey};

    use super::*;
    use crate::config::generate_vapid_keypair;

    pub fn vapid_config() -> WebPushConfig {
        let (public, private) = generate_vapid_keypair();
        WebPushConfig::from_lookup(
            |key| match key {
                "VAPID_PUBLIC_KEY" => Some(public.clone()),
                "VAPID_PRIVATE_KEY" => Some(private.clone()),
                "VAPID_SUBJECT" => Some("mailto:you@example.com".into()),
                _ => None,
            },
            None,
        )
    }

    /// A browser's keys: a P-256 point and a 16-byte auth secret.
    pub fn browser_keys() -> (String, String) {
        let secret = SecretKey::generate();
        let p256dh = URL_SAFE_NO_PAD.encode(secret.public_key().to_sec1_point(false).as_bytes());
        (p256dh, URL_SAFE_NO_PAD.encode([7u8; 16]))
    }

    #[derive(Default)]
    pub struct Received {
        pub requests: Vec<(HeaderMap, usize)>,
    }

    /// A push service answering `status` to every POST, on a loopback port.
    pub async fn mock_push_service(status: u16) -> (String, Arc<Mutex<Received>>) {
        let received = Arc::new(Mutex::new(Received::default()));
        async fn handle(
            State((status, received)): State<(u16, Arc<Mutex<Received>>)>,
            headers: HeaderMap,
            body: axum::body::Bytes,
        ) -> StatusCode {
            received
                .lock()
                .unwrap()
                .requests
                .push((headers, body.len()));
            StatusCode::from_u16(status).unwrap()
        }
        let app = Router::new()
            .route("/push/{id}", post(handle))
            .with_state((status, received.clone()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}/push/abc"), received)
    }

    fn target(endpoint: &str) -> PushTarget {
        let (p256dh, auth) = browser_keys();
        PushTarget {
            id: "sub-1".into(),
            endpoint: endpoint.into(),
            p256dh,
            auth,
        }
    }

    #[test]
    fn payload_is_trimmed_and_urls_stay_same_origin() {
        let long = "x".repeat(300);
        let payload =
            PushPayload::new(&long, "  Example Co\n  Staff   Engineer ", "//evil.example");
        assert_eq!(payload.title.chars().count(), TITLE_CHARS);
        assert!(payload.title.ends_with('…'));
        assert_eq!(payload.body, "Example Co Staff Engineer");
        assert_eq!(payload.url, "/");
        assert_eq!(
            PushPayload::new("t", "b", "/jobs/1?tab=activity").url,
            "/jobs/1?tab=activity"
        );
        assert_eq!(
            PushPayload::new("t", "b", "https://evil.example/x").url,
            "/"
        );
    }

    #[test]
    fn unconfigured_or_half_configured_keys_give_no_client() {
        assert!(WebPushClient::from_config(&WebPushConfig::from_lookup(|_| None, None)).is_none());
        let (public, _) = generate_vapid_keypair();
        let half = WebPushConfig::from_lookup(
            |key| (key == "VAPID_PUBLIC_KEY").then(|| public.clone()),
            None,
        );
        assert!(WebPushClient::from_config(&half).is_none());
        assert!(WebPushClient::from_config(&vapid_config()).is_some());
    }

    #[test]
    fn debug_never_prints_the_private_key() {
        let config = vapid_config();
        let client = WebPushClient::from_config(&config).unwrap();
        let printed = format!("{client:?} {config:?}");
        assert!(!printed.contains(config.vapid_private_key.as_deref().unwrap()));
    }

    #[tokio::test]
    async fn a_signed_encrypted_push_reaches_the_service() {
        let (endpoint, received) = mock_push_service(201).await;
        let client = WebPushClient::loopback(&vapid_config()).unwrap();
        let outcome = client
            .send(
                &target(&endpoint),
                &PushPayload::new("Reply needed", "Example Co", "/"),
            )
            .await;
        assert_eq!(outcome, PushOutcome::Delivered);

        let received = received.lock().unwrap();
        let (headers, len) = &received.requests[0];
        assert_eq!(headers["content-encoding"], "aes128gcm");
        assert!(headers["authorization"]
            .to_str()
            .unwrap()
            .starts_with("vapid t="));
        assert_eq!(headers["ttl"], TTL_SECONDS.to_string().as_str());
        // The body is ciphertext: header block plus tag, never the plain JSON.
        assert!(*len > 86);
    }

    #[tokio::test]
    async fn statuses_map_to_outcomes() {
        for (status, expected) in [
            (404, PushOutcome::Gone),
            (410, PushOutcome::Gone),
            (429, PushOutcome::Failed("rate_limited")),
            (503, PushOutcome::Failed("push_service_error")),
            (401, PushOutcome::Failed("rejected")),
            // A redirect is an answer, never followed.
            (302, PushOutcome::Failed("rejected")),
        ] {
            let (endpoint, _) = mock_push_service(status).await;
            let client = WebPushClient::loopback(&vapid_config()).unwrap();
            let outcome = client
                .send(&target(&endpoint), &PushPayload::new("t", "b", "/"))
                .await;
            assert_eq!(outcome, expected, "status {status}");
        }
    }

    #[tokio::test]
    async fn release_builds_refuse_unsafe_endpoints() {
        let client = WebPushClient::from_config(&vapid_config()).unwrap();
        for endpoint in [
            "http://push.example.com/x",
            "https://127.0.0.1/x",
            "https://10.0.0.5/x",
            "https://100.64.0.9/x",
            "https://[::1]/x",
            "https://push.example.com:8443/x",
            "https://user:pass@push.example.invalid/x",
        ] {
            let outcome = client
                .send(&target(endpoint), &PushPayload::new("t", "b", "/"))
                .await;
            assert!(
                matches!(outcome, PushOutcome::Failed(_)),
                "{endpoint}: {outcome:?}"
            );
        }
    }
}
