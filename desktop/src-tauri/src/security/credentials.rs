use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use thiserror::Error;

const KEYRING_SERVICE: &str = "io.hako.desktop";
const LEGACY_KEYRING_SERVICE: &str = "io.dockview.desktop";

#[derive(Debug, Error)]
pub enum CredentialError {
    #[error("credential not found: {0}")]
    NotFound(String),
    #[error("keychain backend error: {0}")]
    Backend(String),
    #[error("credential serialization error: {0}")]
    Serialization(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredClientIdentity {
    pub cert_pem: String,
    pub key_pem: String,
    pub client_fingerprint_sha256: String,
    pub server_fingerprint_sha256: String,
}

pub trait CredentialStore: Send + Sync {
    fn set_secret(&self, account: &str, secret: &str) -> Result<(), CredentialError>;
    fn get_secret(&self, account: &str) -> Result<Option<String>, CredentialError>;
    fn delete_secret(&self, account: &str) -> Result<(), CredentialError>;

    fn set_identity(
        &self,
        certificate_id: &str,
        identity: &StoredClientIdentity,
    ) -> Result<(), CredentialError> {
        let payload = serde_json::to_string(identity)
            .map_err(|e| CredentialError::Serialization(e.to_string()))?;
        self.set_secret(&identity_account(certificate_id), &payload)
    }

    fn get_identity(
        &self,
        certificate_id: &str,
    ) -> Result<Option<StoredClientIdentity>, CredentialError> {
        let Some(raw) = self.get_secret(&identity_account(certificate_id))? else {
            return Ok(None);
        };
        let parsed = serde_json::from_str::<StoredClientIdentity>(&raw)
            .map_err(|e| CredentialError::Serialization(e.to_string()))?;
        Ok(Some(parsed))
    }

    fn delete_identity(&self, certificate_id: &str) -> Result<(), CredentialError> {
        self.delete_secret(&identity_account(certificate_id))
    }
}

fn identity_account(certificate_id: &str) -> String {
    format!("mtls-identity:{certificate_id}")
}

#[derive(Default)]
pub struct OsKeyringStore;

impl CredentialStore for OsKeyringStore {
    fn set_secret(&self, account: &str, secret: &str) -> Result<(), CredentialError> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, account)
            .map_err(|e| CredentialError::Backend(e.to_string()))?;
        entry
            .set_password(secret)
            .map_err(|e| CredentialError::Backend(e.to_string()))
    }

    fn get_secret(&self, account: &str) -> Result<Option<String>, CredentialError> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, account)
            .map_err(|e| CredentialError::Backend(e.to_string()))?;
        match entry.get_password() {
            Ok(val) => Ok(Some(val)),
            Err(keyring::Error::NoEntry) => {
                let legacy = keyring::Entry::new(LEGACY_KEYRING_SERVICE, account)
                    .map_err(|e| CredentialError::Backend(e.to_string()))?;
                match legacy.get_password() {
                    Ok(val) => Ok(Some(val)),
                    Err(keyring::Error::NoEntry) => Ok(None),
                    Err(e) => Err(CredentialError::Backend(e.to_string())),
                }
            }
            Err(e) => Err(CredentialError::Backend(e.to_string())),
        }
    }

    fn delete_secret(&self, account: &str) -> Result<(), CredentialError> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, account)
            .map_err(|e| CredentialError::Backend(e.to_string()))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(CredentialError::Backend(e.to_string())),
        }
    }
}

#[derive(Default, Clone)]
pub struct MemoryCredentialStore {
    inner: Arc<RwLock<HashMap<String, String>>>,
}

impl CredentialStore for MemoryCredentialStore {
    fn set_secret(&self, account: &str, secret: &str) -> Result<(), CredentialError> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| CredentialError::Backend("lock poisoned".to_string()))?;
        guard.insert(account.to_string(), secret.to_string());
        Ok(())
    }

    fn get_secret(&self, account: &str) -> Result<Option<String>, CredentialError> {
        let guard = self
            .inner
            .read()
            .map_err(|_| CredentialError::Backend("lock poisoned".to_string()))?;
        Ok(guard.get(account).cloned())
    }

    fn delete_secret(&self, account: &str) -> Result<(), CredentialError> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| CredentialError::Backend("lock poisoned".to_string()))?;
        guard.remove(account);
        Ok(())
    }
}
