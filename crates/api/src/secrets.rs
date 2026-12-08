//! Where the key for in-app secrets comes from (in-app account, P1).
//!
//! Secrets typed into the app (mail password, SMTP password, calendar
//! password, push private key) are sealed with AES-256-GCM before they reach
//! SQLite. The key is never in the database, so a backup or a Litestream
//! replica does not carry usable secrets. Key source, in order:
//!
//! 1. `SECRETS_KEY` in `.env`;
//! 2. the older `TOKEN_ENCRYPTION_KEY` (or `CAREER_OS_TOKEN_KEY`);
//! 3. `{DATA_DIR}/secrets.key`, created (mode 0600) the first time a secret is
//!    saved and no key is configured.

use std::{
    io::Write,
    path::{Path, PathBuf},
};

use crate::{crypto::TokenCipher, error::AppError};

pub const SECRETS_KEY_VAR: &str = "SECRETS_KEY";
pub const KEY_FILE_NAME: &str = "secrets.key";

/// Holds the configured key (if any) and the path of the fallback key file.
#[derive(Clone, Debug)]
pub struct SecretStore {
    env_cipher: Option<TokenCipher>,
    key_path: PathBuf,
}

impl SecretStore {
    /// `secrets_key` is `SECRETS_KEY`; `legacy_key` is the token key from the
    /// config. A set but malformed key is an error (it must not be silently
    /// replaced by the key file).
    pub fn new(
        secrets_key: Option<&str>,
        legacy_key: Option<&str>,
        data_dir: &Path,
    ) -> Result<Self, AppError> {
        let raw = secrets_key.or(legacy_key);
        let env_cipher = match raw {
            Some(raw) => Some(TokenCipher::from_encoded_key(raw).map_err(|_| {
                AppError::BadRequest(
                    "SECRETS_KEY (or TOKEN_ENCRYPTION_KEY) is not a 32-byte base64 or hex key; \
                     generate one with `openssl rand -base64 32`"
                        .into(),
                )
            })?),
            None => None,
        };
        Ok(Self {
            env_cipher,
            key_path: data_dir.join(KEY_FILE_NAME),
        })
    }

    pub fn from_env(legacy_key: Option<&str>, data_dir: &Path) -> Result<Self, AppError> {
        let secrets_key = std::env::var(SECRETS_KEY_VAR)
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        Self::new(secrets_key.as_deref(), legacy_key, data_dir)
    }

    /// A store with a fixed key, for tests.
    #[cfg(test)]
    pub fn for_test(dir: &Path) -> Self {
        Self {
            env_cipher: Some(
                TokenCipher::from_encoded_key(&TokenCipher::generate_random_key_b64()).unwrap(),
            ),
            key_path: dir.join(KEY_FILE_NAME),
        }
    }

    /// A store with no key and a key file path, for tests.
    #[cfg(test)]
    pub fn for_test_file(dir: &Path) -> Self {
        Self {
            env_cipher: None,
            key_path: dir.join(KEY_FILE_NAME),
        }
    }

    /// The cipher to open secrets. Never creates a key.
    pub fn cipher(&self) -> Result<Option<TokenCipher>, AppError> {
        if let Some(cipher) = &self.env_cipher {
            return Ok(Some(cipher.clone()));
        }
        match std::fs::read_to_string(&self.key_path) {
            Ok(raw) => TokenCipher::from_encoded_key(&raw).map(Some).map_err(|_| {
                AppError::Internal(anyhow::anyhow!(
                    "{} is not a valid key; restore it from a copy or remove it to start over",
                    KEY_FILE_NAME
                ))
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(AppError::Internal(anyhow::anyhow!(
                "cannot read {KEY_FILE_NAME}: {e}"
            ))),
        }
    }

    /// The cipher to seal secrets. Creates `secrets.key` if no key exists.
    pub fn cipher_or_create(&self) -> Result<TokenCipher, AppError> {
        if let Some(cipher) = self.cipher()? {
            return Ok(cipher);
        }
        let key = TokenCipher::generate_random_key_b64();
        match write_new_private_file(&self.key_path, key.as_bytes()) {
            Ok(()) => {}
            // A concurrent save created it first: use that one.
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => {
                return Err(AppError::Internal(anyhow::anyhow!(
                    "cannot create {KEY_FILE_NAME}: {e}"
                )))
            }
        }
        self.cipher()?.ok_or_else(|| {
            AppError::Internal(anyhow::anyhow!("{KEY_FILE_NAME} vanished after creation"))
        })
    }

    pub fn has_key(&self) -> bool {
        self.env_cipher.is_some() || self.key_path.exists()
    }
}

#[cfg(unix)]
fn write_new_private_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(not(unix))]
fn write_new_private_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(test)]
pub(crate) struct TestDir(PathBuf);

#[cfg(test)]
impl TestDir {
    pub(crate) fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("career-os-secrets-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    pub(crate) fn path(&self) -> &Path {
        &self.0
    }
}

#[cfg(test)]
impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn env_key_wins_over_legacy_and_file() {
        let dir = TestDir::new();
        let a = TokenCipher::generate_random_key_b64();
        let b = TokenCipher::generate_random_key_b64();
        let store = SecretStore::new(Some(&a), Some(&b), dir.path()).unwrap();
        let sealed = store.cipher().unwrap().unwrap().encrypt("x").unwrap();
        let by_a = TokenCipher::from_encoded_key(&a).unwrap();
        assert_eq!(by_a.decrypt(&sealed).unwrap(), "x");
        assert!(!dir.path().join(KEY_FILE_NAME).exists());
    }

    #[test]
    fn legacy_key_is_used_when_no_secrets_key() {
        let dir = TestDir::new();
        let b = TokenCipher::generate_random_key_b64();
        let store = SecretStore::new(None, Some(&b), dir.path()).unwrap();
        let sealed = store.cipher().unwrap().unwrap().encrypt("x").unwrap();
        assert_eq!(
            TokenCipher::from_encoded_key(&b)
                .unwrap()
                .decrypt(&sealed)
                .unwrap(),
            "x"
        );
    }

    #[test]
    fn a_malformed_configured_key_is_an_error_not_a_silent_fallback() {
        let dir = TestDir::new();
        assert!(SecretStore::new(Some("not-a-key"), None, dir.path()).is_err());
    }

    #[test]
    fn no_key_reads_as_none_and_never_creates_a_file() {
        let dir = TestDir::new();
        let store = SecretStore::new(None, None, dir.path()).unwrap();
        assert!(store.cipher().unwrap().is_none());
        assert!(!store.has_key());
        assert!(!dir.path().join(KEY_FILE_NAME).exists());
    }

    #[cfg(unix)]
    #[test]
    fn the_key_file_is_created_private_and_reused() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TestDir::new();
        let store = SecretStore::new(None, None, dir.path()).unwrap();
        let first = store.cipher_or_create().unwrap();
        let path = dir.path().join(KEY_FILE_NAME);
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let sealed = first.encrypt("secret").unwrap();
        // A new store (a restart) finds the same key.
        let again = SecretStore::new(None, None, dir.path()).unwrap();
        assert_eq!(
            again.cipher().unwrap().unwrap().decrypt(&sealed).unwrap(),
            "secret"
        );
        assert!(again.has_key());
    }

    #[test]
    fn debug_never_shows_the_key() {
        let dir = TestDir::new();
        let key = TokenCipher::generate_random_key_b64();
        let store = SecretStore::new(Some(&key), None, dir.path()).unwrap();
        assert!(!format!("{store:?}").contains(&key));
    }
}
