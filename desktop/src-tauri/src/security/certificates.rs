use rcgen::{
    CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose, KeyPair,
    KeyUsagePurpose, PKCS_ECDSA_P256_SHA256,
};
use sha2::{Digest, Sha256};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum CertError {
    #[error("certificate generation failed: {0}")]
    Generation(String),
    #[error("invalid SHA-256 fingerprint format")]
    InvalidFingerprint,
}

#[derive(Debug, Clone)]
pub struct GeneratedClientIdentity {
    pub cert_pem: String,
    pub key_pem: String,
    pub fingerprint_sha256: String,
}

pub fn generate_client_identity(common_name: &str) -> Result<GeneratedClientIdentity, CertError> {
    let mut params = CertificateParams::new(vec![common_name.to_string()])
        .map_err(|e| CertError::Generation(e.to_string()))?;
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, common_name);
    params.distinguished_name = dn;
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ClientAuth];

    let key_pair = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256)
        .map_err(|e| CertError::Generation(e.to_string()))?;
    let cert = params
        .self_signed(&key_pair)
        .map_err(|e| CertError::Generation(e.to_string()))?;

    let fingerprint_sha256 = compute_der_sha256_hex(cert.der().as_ref());

    Ok(GeneratedClientIdentity {
        cert_pem: cert.pem(),
        key_pem: key_pair.serialize_pem(),
        fingerprint_sha256,
    })
}

pub fn compute_der_sha256_hex(der_bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(der_bytes);
    hex::encode(hasher.finalize())
}

pub fn normalize_fingerprint(input: &str) -> Result<String, CertError> {
    let cleaned: String = input
        .trim()
        .trim_start_matches("sha256:")
        .trim_start_matches("SHA256:")
        .chars()
        .filter(|c| !matches!(c, ':' | ' ' | '-'))
        .map(|c| c.to_ascii_lowercase())
        .collect();

    if cleaned.len() != 64 || !cleaned.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(CertError::InvalidFingerprint);
    }
    Ok(cleaned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::security::credentials::{
        CredentialStore, MemoryCredentialStore, StoredClientIdentity,
    };

    #[test]
    fn generates_p256_identity_and_normalizes_fingerprints() {
        let generated = generate_client_identity("dockview-desktop").expect("generate identity");
        assert!(generated.cert_pem.contains("BEGIN CERTIFICATE"));
        assert!(generated.key_pem.contains("BEGIN PRIVATE KEY"));
        assert_eq!(generated.fingerprint_sha256.len(), 64);

        let spaced = generated
            .fingerprint_sha256
            .as_bytes()
            .chunks(2)
            .map(|c| std::str::from_utf8(c).unwrap().to_ascii_uppercase())
            .collect::<Vec<_>>()
            .join(":");
        let normalized = normalize_fingerprint(&format!("sha256:{spaced}")).expect("normalize");
        assert_eq!(normalized, generated.fingerprint_sha256);

        assert!(normalize_fingerprint("not-hex").is_err());

        let store = MemoryCredentialStore::default();
        let stored = StoredClientIdentity {
            cert_pem: generated.cert_pem.clone(),
            key_pem: generated.key_pem.clone(),
            client_fingerprint_sha256: generated.fingerprint_sha256.clone(),
            server_fingerprint_sha256: "a".repeat(64),
        };
        store.set_identity("cert-1", &stored).expect("set_identity");
        let loaded = store
            .get_identity("cert-1")
            .expect("get_identity")
            .expect("some");
        assert_eq!(loaded.client_fingerprint_sha256, stored.client_fingerprint_sha256);
        store.delete_identity("cert-1").expect("delete_identity");
        assert!(store.get_identity("cert-1").expect("after delete").is_none());
    }
}
