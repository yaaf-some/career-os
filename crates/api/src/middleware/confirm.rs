//! JOB-16: the confirm header on writes to Google.
//!
//! A Google write needs `X-CareerOS-Confirm: true`. Browsers send a custom
//! header only after a CORS preflight, so a page on another site can't add it
//! to a form post, and the web app adds it only from a dialog's confirm
//! button. A plain script on this machine has to add it on purpose too. Any
//! body must be JSON. A request may also carry `Idempotency-Key`, which
//! [`crate::outside_writes::reserve_keyed`] uses to refuse a repeat.
//!
//! The extractor itself never rejects: some routes write to Google only for
//! part of their requests (a Gmail draft is saved locally first). Handlers
//! call [`Confirm::require`] before the Google step, ahead of any outside call.

use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts, HeaderMap},
};

use crate::error::AppError;

pub const CONFIRM_HEADER: &str = "x-careeros-confirm";
pub const IDEMPOTENCY_HEADER: &str = "idempotency-key";

#[derive(Debug, Clone, Default)]
pub struct Confirm {
    confirmed: bool,
    json_body: bool,
    key: Option<String>,
}

impl Confirm {
    /// A confirmed request with no key, for handler tests.
    #[cfg(test)]
    pub fn yes() -> Self {
        Self {
            confirmed: true,
            json_body: true,
            key: None,
        }
    }

    pub fn from_headers(headers: &HeaderMap) -> Self {
        let get = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
        let confirmed = get(CONFIRM_HEADER).is_some_and(|v| v.trim().eq_ignore_ascii_case("true"));
        // No content type means no body; anything else must be JSON.
        let json_body = get(header::CONTENT_TYPE.as_str()).is_none_or(|ct| {
            ct.split(';')
                .next()
                .is_some_and(|m| m.trim().eq_ignore_ascii_case("application/json"))
        });
        let key = get(IDEMPOTENCY_HEADER)
            .map(str::trim)
            .filter(|k| {
                !k.is_empty()
                    && k.len() <= 100
                    && k.chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            })
            .map(str::to_string);
        Self {
            confirmed,
            json_body,
            key,
        }
    }

    /// `428 CONFIRM_REQUIRED` unless the request was confirmed with a JSON
    /// (or empty) body. Returns the idempotency key, if any.
    pub fn require(&self) -> Result<Option<&str>, AppError> {
        if !self.json_body {
            return Err(AppError::PreconditionRequiredCode(
                "CONFIRM_REQUIRED",
                "Writes to Google need a JSON body. Nothing was created.".into(),
            ));
        }
        if !self.confirmed {
            return Err(AppError::PreconditionRequiredCode(
                "CONFIRM_REQUIRED",
                "Writes to Google need a confirm (the X-CareerOS-Confirm: true header). \
                 Nothing was created."
                    .into(),
            ));
        }
        Ok(self.key.as_deref())
    }
}

impl<S: Send + Sync> FromRequestParts<S> for Confirm {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        Ok(Self::from_headers(&parts.headers))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn confirm(pairs: &[(&'static str, &'static str)]) -> Confirm {
        let headers: HeaderMap = pairs
            .iter()
            .map(|(k, v)| (k.parse().unwrap(), HeaderValue::from_static(v)))
            .collect();
        Confirm::from_headers(&headers)
    }

    fn code(c: &Confirm) -> Option<&'static str> {
        c.require().err().map(|e| e.status_and_code().1)
    }

    #[test]
    fn needs_the_header_and_a_json_or_empty_body() {
        assert_eq!(code(&confirm(&[])), Some("CONFIRM_REQUIRED"));
        assert_eq!(
            code(&confirm(&[(CONFIRM_HEADER, "false")])),
            Some("CONFIRM_REQUIRED")
        );
        assert_eq!(
            code(&confirm(&[
                (CONFIRM_HEADER, "true"),
                ("content-type", "application/x-www-form-urlencoded")
            ])),
            Some("CONFIRM_REQUIRED")
        );
        assert_eq!(
            code(&confirm(&[
                (CONFIRM_HEADER, "true"),
                ("content-type", "text/plain")
            ])),
            Some("CONFIRM_REQUIRED")
        );
        assert_eq!(code(&confirm(&[(CONFIRM_HEADER, "true")])), None);
        assert_eq!(
            code(&confirm(&[
                (CONFIRM_HEADER, "TRUE"),
                ("content-type", "application/json; charset=utf-8")
            ])),
            None
        );
        let err = confirm(&[]).require().err().unwrap();
        assert_eq!(err.status_and_code().0.as_u16(), 428);
    }

    #[test]
    fn keeps_only_plain_idempotency_keys() {
        let ok = confirm(&[(CONFIRM_HEADER, "true"), (IDEMPOTENCY_HEADER, "a1-b2_c3")]);
        assert_eq!(ok.require().unwrap(), Some("a1-b2_c3"));
        let odd = confirm(&[(CONFIRM_HEADER, "true"), (IDEMPOTENCY_HEADER, "a b;c")]);
        assert_eq!(odd.require().unwrap(), None);
    }
}
