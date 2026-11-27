use crate::models::{AppError, AppErrorCode, AppResult};
use russh::keys::known_hosts::{check_known_hosts_path, learn_known_hosts_path};
use russh::keys::ssh_key::PublicKey;
use std::path::{Path, PathBuf};

pub fn default_known_hosts_path() -> AppResult<PathBuf> {
    dirs::home_dir()
        .map(|h| h.join(".ssh").join("known_hosts"))
        .ok_or_else(|| {
            AppError::new(
                AppErrorCode::OperationFailed,
                "Cannot resolve user home directory for ~/.ssh/known_hosts",
                false,
            )
        })
}

/// Verifies an SSH server host key using Trust-On-First-Use (TOFU).
/// - Known and matching: returns Ok(())
/// - Unknown host: appends to known_hosts and returns Ok(())
/// - Mismatched key: returns Err(CERTIFICATE_INVALID)
pub fn verify_or_learn_host_key(
    host: &str,
    port: u16,
    pubkey: &PublicKey,
    known_hosts_path: &Path,
) -> AppResult<()> {
    match check_known_hosts_path(host, port, pubkey, known_hosts_path) {
        Ok(true) => Ok(()),
        Ok(false) => {
            learn_known_hosts_path(host, port, pubkey, known_hosts_path).map_err(|e| {
                AppError::new(
                    AppErrorCode::OperationFailed,
                    format!("Failed to record SSH host key in known_hosts: {e}"),
                    false,
                )
            })?;
            tracing::info!(
                host = %host,
                port = port,
                fingerprint = %pubkey.fingerprint(Default::default()),
                "Trusted new SSH host key (TOFU)"
            );
            Ok(())
        }
        Err(russh::keys::Error::KeyChanged { line }) => Err(AppError::certificate_invalid(
            format!(
                "SSH host key mismatch for {host}:{port} (conflicts with known_hosts line {line}). Refusing connection."
            ),
        )),
        Err(e) => Err(AppError::certificate_invalid(format!(
            "Failed to verify SSH host key for {host}:{port}: {e}"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh::keys::ssh_key::private::Ed25519Keypair;
    use russh::keys::ssh_key::PrivateKey;
    use tempfile::tempdir;

    #[test]
    fn tofu_learns_unknown_accepts_known_and_rejects_mismatch() {
        let dir = tempdir().expect("tempdir");
        let kh_path = dir.path().join("known_hosts");

        let key1 = PrivateKey::from(Ed25519Keypair::from_seed(&[1_u8; 32]));
        let pub1 = key1.public_key().clone();
        let key2 = PrivateKey::from(Ed25519Keypair::from_seed(&[2_u8; 32]));
        let pub2 = key2.public_key().clone();

        // First connect learns key1
        verify_or_learn_host_key("10.0.0.5", 22, &pub1, &kh_path).expect("learn");
        assert!(kh_path.exists());

        // Second connect with same key succeeds
        verify_or_learn_host_key("10.0.0.5", 22, &pub1, &kh_path).expect("match");

        // Changed key fails closed with CERTIFICATE_INVALID
        let err = verify_or_learn_host_key("10.0.0.5", 22, &pub2, &kh_path)
            .expect_err("must reject changed key");
        assert_eq!(err.code, AppErrorCode::CertificateInvalid);
    }
}
