use crate::models::{AppError, AppErrorCode, AppResult};
use crate::ssh::config_parser::resolve_ssh_host_params;
use crate::ssh::known_hosts::{default_known_hosts_path, verify_or_learn_host_key};
use russh::client::{self, AuthResult, Config, Handle, Msg};
use russh::keys::agent::client::{AgentClient, AgentStream};
use russh::keys::agent::AgentIdentity;
use russh::keys::ssh_key::{HashAlg, PublicKey};
use russh::keys::{load_secret_key, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{ChannelMsg, ChannelStream};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};

#[derive(Debug, Clone)]
pub struct SshEndpointTarget {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub alias: Option<String>,
    pub identity_files: Vec<PathBuf>,
    pub proxy_jump: Vec<String>,
}

pub fn build_ssh_target(
    host: &str,
    port: u16,
    user: &str,
    alias: Option<&str>,
) -> SshEndpointTarget {
    let mut target = SshEndpointTarget {
        host: host.to_string(),
        port,
        user: user.to_string(),
        alias: alias.map(ToString::to_string),
        identity_files: Vec::new(),
        proxy_jump: Vec::new(),
    };

    if let Some(a) = alias {
        if let Some(params) = resolve_ssh_host_params(a, None, None) {
            if let Some(hn) = params.host_name {
                if !hn.is_empty() {
                    target.host = hn;
                }
            }
            if let Some(u) = params.user {
                if !u.is_empty() && target.user.is_empty() {
                    target.user = u;
                }
            }
            if let Some(p) = params.port {
                target.port = p;
            }
            if let Some(files) = params.identity_file {
                target.identity_files = files;
            }
            if let Some(jumps) = params.proxy_jump {
                target.proxy_jump = jumps;
            }
        }
    }

    if target.identity_files.is_empty() {
        if let Some(home) = dirs::home_dir() {
            for name in ["id_ed25519", "id_ecdsa", "id_rsa"] {
                let candidate = home.join(".ssh").join(name);
                if candidate.exists() {
                    target.identity_files.push(candidate);
                }
            }
        }
    }

    target
}

struct ClientHandler {
    host: String,
    port: u16,
    known_hosts_path: PathBuf,
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let pubkey: PublicKey = match server_public_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            PublicKeyOrCertificate::Certificate(cert) => cert.public_key().clone().into(),
        };

        match verify_or_learn_host_key(&self.host, self.port, &pubkey, &self.known_hosts_path) {
            Ok(()) => Ok(true),
            Err(err) => {
                tracing::warn!(host = %self.host, error = %err.message, "SSH host key rejected");
                Ok(false)
            }
        }
    }
}

pub struct SshExecOutput {
    pub exit_code: u32,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

pub struct SshSession {
    handle: Handle<ClientHandler>,
    _jump_handles: Vec<Handle<ClientHandler>>,
}

impl SshSession {
    pub async fn connect(target: &SshEndpointTarget) -> AppResult<Self> {
        let known_hosts_path = default_known_hosts_path()?;
        let config = Arc::new(Config {
            inactivity_timeout: Some(Duration::from_secs(60)),
            keepalive_interval: Some(Duration::from_secs(15)),
            keepalive_max: 3,
            ..Default::default()
        });

        let mut jump_handles = Vec::new();

        let handle = if target.proxy_jump.is_empty() {
            let handler = ClientHandler {
                host: target.host.clone(),
                port: target.port,
                known_hosts_path: known_hosts_path.clone(),
            };
            let mut h = client::connect(config.clone(), (target.host.as_str(), target.port), handler)
                .await
                .map_err(|e| map_ssh_connect_error(&target.host, target.port, e))?;
            authenticate_handle(&mut h, &target.user, &target.identity_files).await?;
            h
        } else {
            // Connect through ProxyJump chain iteratively
            let mut current_stream: Option<ChannelStream<Msg>> = None;

            for jump_spec in &target.proxy_jump {
                let jump = parse_jump_spec(jump_spec, &target.user);
                let j_target = build_ssh_target(&jump.host, jump.port, &jump.user, Some(&jump.host));
                let handler = ClientHandler {
                    host: j_target.host.clone(),
                    port: j_target.port,
                    known_hosts_path: known_hosts_path.clone(),
                };
                let mut j_handle = if let Some(stream) = current_stream.take() {
                    client::connect_stream(config.clone(), stream, handler)
                        .await
                        .map_err(|e| map_ssh_connect_error(&j_target.host, j_target.port, e))?
                } else {
                    client::connect(
                        config.clone(),
                        (j_target.host.as_str(), j_target.port),
                        handler,
                    )
                    .await
                    .map_err(|e| map_ssh_connect_error(&j_target.host, j_target.port, e))?
                };
                authenticate_handle(&mut j_handle, &j_target.user, &j_target.identity_files)
                    .await?;

                let next_host = target.host.clone();
                let next_port = target.port;
                let channel = j_handle
                    .channel_open_direct_tcpip(&next_host, u32::from(next_port), "127.0.0.1", 0)
                    .await
                    .map_err(|e| {
                        AppError::new(
                            AppErrorCode::ConnectionFailed,
                            format!("ProxyJump forward to {next_host}:{next_port} failed: {e}"),
                            true,
                        )
                    })?;
                current_stream = Some(channel.into_stream());
                jump_handles.push(j_handle);
            }

            let stream = current_stream.ok_or_else(|| {
                AppError::operation_failed("ProxyJump produced no forwarded stream", false)
            })?;
            let handler = ClientHandler {
                host: target.host.clone(),
                port: target.port,
                known_hosts_path,
            };
            let mut h = client::connect_stream(config, stream, handler)
                .await
                .map_err(|e| map_ssh_connect_error(&target.host, target.port, e))?;
            authenticate_handle(&mut h, &target.user, &target.identity_files).await?;
            h
        };

        Ok(Self {
            handle,
            _jump_handles: jump_handles,
        })
    }

    pub async fn exec_capture(&self, command: &str, stdin_data: Option<&[u8]>) -> AppResult<SshExecOutput> {
        let mut channel = self.handle.channel_open_session().await.map_err(|e| {
            AppError::new(
                AppErrorCode::ConnectionFailed,
                format!("Failed to open SSH session channel: {e}"),
                true,
            )
        })?;
        channel.exec(true, command).await.map_err(|e| {
            AppError::new(
                AppErrorCode::OperationFailed,
                format!("Failed to execute remote SSH command: {e}"),
                true,
            )
        })?;

        if let Some(bytes) = stdin_data {
            for chunk in bytes.chunks(32 * 1024) {
                channel.data(chunk).await.map_err(|e| {
                    AppError::new(
                        AppErrorCode::StreamInterrupted,
                        format!("Failed streaming payload to remote SSH stdin: {e}"),
                        true,
                    )
                })?;
            }
            channel.eof().await.map_err(|e| {
                AppError::new(
                    AppErrorCode::StreamInterrupted,
                    format!("Failed closing remote SSH stdin: {e}"),
                    true,
                )
            })?;
        }

        let mut stdout = Vec::new();
        let mut stderr = Vec::new();
        let mut exit_code = 0_u32;

        while let Some(msg) = channel.wait().await {
            match msg {
                ChannelMsg::Data { data } => stdout.extend_from_slice(&data),
                ChannelMsg::ExtendedData { data, ext: 1 } => stderr.extend_from_slice(&data),
                ChannelMsg::ExitStatus { exit_status } => exit_code = exit_status,
                ChannelMsg::Eof | ChannelMsg::Close => {}
                _ => {}
            }
        }

        Ok(SshExecOutput {
            exit_code,
            stdout,
            stderr,
        })
    }

    pub async fn open_stdio_stream(&self, command: &str) -> AppResult<impl AsyncRead + AsyncWrite + Send + Unpin + 'static> {
        let channel = self.handle.channel_open_session().await.map_err(|e| {
            AppError::new(
                AppErrorCode::ConnectionFailed,
                format!("Failed to open SSH stdio channel: {e}"),
                true,
            )
        })?;
        channel.exec(true, command).await.map_err(|e| {
            AppError::new(
                AppErrorCode::AgentUnavailable,
                format!("Failed starting remote hako-agent --stdio: {e}"),
                true,
            )
        })?;
        Ok(channel.into_stream())
    }

    pub async fn disconnect(&self) {
        let _ = self
            .handle
            .disconnect(russh::Disconnect::ByApplication, "hako disconnect", "en")
            .await;
    }
}

struct JumpTarget {
    user: String,
    host: String,
    port: u16,
}

fn parse_jump_spec(spec: &str, default_user: &str) -> JumpTarget {
    let trimmed = spec.trim();
    let (user, host_port) = match trimmed.split_once('@') {
        Some((u, rest)) => (u.to_string(), rest),
        None => (default_user.to_string(), trimmed),
    };
    let (host, port) = match host_port.rsplit_once(':') {
        Some((h, p)) => (h.to_string(), p.parse::<u16>().unwrap_or(22)),
        None => (host_port.to_string(), 22),
    };
    JumpTarget { user, host, port }
}

type BoxedAgentClient = AgentClient<Box<dyn AgentStream + Send + Unpin>>;

async fn connect_ssh_agent() -> Option<BoxedAgentClient> {
    #[cfg(unix)]
    {
        AgentClient::connect_env()
            .await
            .ok()
            .map(AgentClient::dynamic)
    }
    #[cfg(windows)]
    {
        if let Ok(client) =
            AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await
        {
            return Some(client.dynamic());
        }
        AgentClient::connect_pageant()
            .await
            .ok()
            .map(AgentClient::dynamic)
    }
}

async fn authenticate_handle(
    handle: &mut Handle<ClientHandler>,
    user: &str,
    identity_files: &[PathBuf],
) -> AppResult<()> {
    // 1. Try ssh-agent first (SSH_AUTH_SOCK on Unix; OpenSSH pipe or Pageant on Windows)
    if let Some(mut agent) = connect_ssh_agent().await {
        if let Ok(identities) = agent.request_identities().await {
            let best_rsa = handle
                .best_supported_rsa_hash()
                .await
                .ok()
                .flatten()
                .flatten()
                .unwrap_or(HashAlg::Sha256);

            for identity in identities {
                let pubkey: PublicKey = match identity {
                    AgentIdentity::PublicKey { key, .. } => key,
                    AgentIdentity::Certificate { certificate, .. } => {
                        certificate.public_key().clone().into()
                    }
                };
                let hash_alg = match pubkey.algorithm() {
                    russh::keys::ssh_key::Algorithm::Rsa { .. } => Some(best_rsa),
                    _ => None,
                };
                if let Ok(AuthResult::Success) = handle
                    .authenticate_publickey_with(user, pubkey, hash_alg, &mut agent)
                    .await
                {
                    return Ok(());
                }
            }
        }
    }

    // 2. Fallback to configured / default IdentityFile private keys
    let best_rsa = handle
        .best_supported_rsa_hash()
        .await
        .ok()
        .flatten()
        .flatten()
        .unwrap_or(HashAlg::Sha256);

    for path in identity_files {
        if !path.exists() {
            continue;
        }
        if let Ok(secret) = load_secret_key(path, None) {
            let hash_alg = match secret.algorithm() {
                russh::keys::ssh_key::Algorithm::Rsa { .. } => Some(best_rsa),
                _ => None,
            };
            let key_with_alg = PrivateKeyWithHashAlg::new(Arc::new(secret), hash_alg);
            if let Ok(AuthResult::Success) = handle.authenticate_publickey(user, key_with_alg).await {
                return Ok(());
            }
        }
    }

    Err(AppError::new(
        AppErrorCode::AuthenticationFailed,
        format!("SSH public key authentication failed for user '{user}' (check ssh-agent or ~/.ssh/config IdentityFile)"),
        false,
    ))
}

fn map_ssh_connect_error(host: &str, port: u16, err: russh::Error) -> AppError {
    let msg = err.to_string();
    if msg.to_ascii_lowercase().contains("unknown key")
        || msg.to_ascii_lowercase().contains("key")
    {
        return AppError::certificate_invalid(format!(
            "SSH host verification failed for {host}:{port}: {msg}"
        ));
    }
    AppError::new(
        AppErrorCode::ConnectionFailed,
        format!("SSH connection to {host}:{port} failed: {msg}"),
        true,
    )
}
