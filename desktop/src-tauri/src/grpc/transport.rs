use crate::models::{AppError, AppErrorCode, AppResult};
use crate::security::certificates::{compute_der_sha256_hex, normalize_fingerprint};
use crate::security::credentials::StoredClientIdentity;
use crate::ssh::bootstrap::ensure_remote_agent;
use crate::ssh::tunnel::{build_ssh_target, SshSession};
use hyper_util::rt::TokioIo;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::ring::default_provider;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, Error as TlsError, SignatureScheme};
use std::io::BufReader;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;
use tonic::transport::{Channel, Endpoint};
use tower::service_fn;

#[derive(Debug)]
struct PinnedFingerprintVerifier {
    expected_sha256: String,
    algs: rustls::crypto::WebPkiSupportedAlgorithms,
}

impl PinnedFingerprintVerifier {
    fn new(expected_sha256: String) -> Self {
        Self {
            expected_sha256,
            algs: default_provider().signature_verification_algorithms,
        }
    }
}

impl ServerCertVerifier for PinnedFingerprintVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        let actual = compute_der_sha256_hex(end_entity.as_ref());
        if actual != self.expected_sha256 {
            return Err(TlsError::General(format!(
                "pinned server SHA-256 fingerprint mismatch: expected {}, got {actual}",
                self.expected_sha256
            )));
        }
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.algs)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.algs)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.algs.supported_schemes()
    }
}

pub fn build_tls13_client_config(
    expected_server_sha256: &str,
    client_identity: Option<&StoredClientIdentity>,
) -> AppResult<Arc<ClientConfig>> {
    let normalized = normalize_fingerprint(expected_server_sha256)
        .map_err(|e| AppError::certificate_invalid(e.to_string()))?;

    let verifier = Arc::new(PinnedFingerprintVerifier::new(normalized));
    let builder = ClientConfig::builder_with_provider(Arc::new(default_provider()))
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| AppError::certificate_invalid(format!("TLS 1.3 setup error: {e}")))?
        .dangerous()
        .with_custom_certificate_verifier(verifier);

    let mut config = if let Some(id) = client_identity {
        let mut cert_reader = BufReader::new(id.cert_pem.as_bytes());
        let certs: Vec<CertificateDer<'static>> = rustls_pemfile::certs(&mut cert_reader)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| AppError::certificate_invalid(format!("Invalid client cert PEM: {e}")))?;

        let mut key_reader = BufReader::new(id.key_pem.as_bytes());
        let key: PrivateKeyDer<'static> = rustls_pemfile::private_key(&mut key_reader)
            .map_err(|e| AppError::certificate_invalid(format!("Invalid client key PEM: {e}")))?
            .ok_or_else(|| AppError::certificate_invalid("Missing client private key PEM"))?;

        builder
            .with_client_auth_cert(certs, key)
            .map_err(|e| AppError::certificate_invalid(format!("Client auth setup error: {e}")))?
    } else {
        builder.with_no_client_auth()
    };

    config.alpn_protocols = vec![b"h2".to_vec()];
    Ok(Arc::new(config))
}

pub async fn connect_mtls_channel(
    host: &str,
    port: u16,
    expected_server_sha256: &str,
    client_identity: Option<&StoredClientIdentity>,
) -> AppResult<Channel> {
    let tls_config = build_tls13_client_config(expected_server_sha256, client_identity)?;
    let connector = TlsConnector::from(tls_config);

    let host_owned = host.to_string();
    let server_name = ServerName::try_from(host_owned.clone())
        .unwrap_or_else(|_| ServerName::try_from("dockview-agent".to_string()).unwrap());

    let uri = format!("https://{host}:{port}");
    let endpoint = Endpoint::from_shared(uri)
        .map_err(|e| AppError::invalid_request(format!("Invalid mTLS URI: {e}")))?
        .connect_timeout(Duration::from_secs(10))
        .http2_keep_alive_interval(Duration::from_secs(15))
        .keep_alive_timeout(Duration::from_secs(10))
        .keep_alive_while_idle(true);

    let channel = endpoint
        .connect_with_connector(service_fn(move |_| {
            let connector = connector.clone();
            let host = host_owned.clone();
            let server_name = server_name.clone();
            async move {
                let tcp = TcpStream::connect((host.as_str(), port)).await?;
                let tls = connector.connect(server_name, tcp).await?;
                Ok::<_, std::io::Error>(TokioIo::new(tls))
            }
        }))
        .await
        .map_err(|e| map_mtls_connect_error(&e.to_string()))?;

    Ok(channel)
}

pub async fn connect_ssh_stdio_channel(
    host: &str,
    port: u16,
    user: &str,
    alias: Option<&str>,
    resource_dir: Option<&Path>,
) -> AppResult<(Channel, SshSession)> {
    let target = build_ssh_target(host, port, user, alias);
    let session = SshSession::connect(&target).await?;
    let cmd = ensure_remote_agent(&session, resource_dir).await?;
    let stdio_stream = session.open_stdio_stream(&cmd).await?;

    let stream_slot = Arc::new(tokio::sync::Mutex::new(Some(stdio_stream)));
    let endpoint = Endpoint::from_shared("http://[::]:50051")
        .map_err(|e| AppError::operation_failed(format!("Invalid stdio endpoint: {e}"), false))?
        .connect_timeout(Duration::from_secs(10))
        .http2_keep_alive_interval(Duration::from_secs(15))
        .keep_alive_timeout(Duration::from_secs(10))
        .keep_alive_while_idle(true);

    let channel = endpoint
        .connect_with_connector(service_fn(move |_| {
            let slot = stream_slot.clone();
            async move {
                let stream = slot.lock().await.take().ok_or_else(|| {
                    std::io::Error::new(
                        std::io::ErrorKind::BrokenPipe,
                        "SSH --stdio stream already consumed",
                    )
                })?;
                Ok::<_, std::io::Error>(TokioIo::new(stream))
            }
        }))
        .await
        .map_err(|e| {
            AppError::new(
                AppErrorCode::AgentUnavailable,
                format!("Failed establishing gRPC HTTP/2 session over SSH --stdio: {e}"),
                true,
            )
        })?;

    Ok((channel, session))
}

fn map_mtls_connect_error(msg: &str) -> AppError {
    let lower = msg.to_ascii_lowercase();
    if lower.contains("fingerprint mismatch") || lower.contains("certificate") {
        return AppError::certificate_invalid(msg.to_string());
    }
    if lower.contains("timed out") {
        return AppError::new(AppErrorCode::OperationTimeout, msg.to_string(), true);
    }
    AppError::new(AppErrorCode::AgentUnavailable, msg.to_string(), true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::security::certificates::generate_client_identity;

    #[test]
    fn builds_tls13_pinned_verifier_and_rejects_mismatch() {
        let server_id = generate_client_identity("dockview-agent").expect("server cert");
        let client_id = generate_client_identity("dockview-desktop").expect("client cert");

        let stored = StoredClientIdentity {
            cert_pem: client_id.cert_pem,
            key_pem: client_id.key_pem,
            client_fingerprint_sha256: client_id.fingerprint_sha256,
            server_fingerprint_sha256: server_id.fingerprint_sha256.clone(),
        };
        let cfg = build_tls13_client_config(&server_id.fingerprint_sha256, Some(&stored))
            .expect("tls13 config");
        assert_eq!(cfg.alpn_protocols, vec![b"h2".to_vec()]);

        let mut reader = BufReader::new(server_id.cert_pem.as_bytes());
        let cert_der = rustls_pemfile::certs(&mut reader)
            .next()
            .unwrap()
            .unwrap();

        let verifier = PinnedFingerprintVerifier::new("0".repeat(64));
        let server_name = ServerName::try_from("localhost".to_string()).unwrap();
        let res = verifier.verify_server_cert(&cert_der, &[], &server_name, &[], UnixTime::now());
        assert!(res.is_err());

        let ok_verifier = PinnedFingerprintVerifier::new(server_id.fingerprint_sha256);
        assert!(ok_verifier
            .verify_server_cert(&cert_der, &[], &server_name, &[], UnixTime::now())
            .is_ok());
    }
}
