use crate::core::session_manager::SessionManager;
use crate::core::stream_manager::StreamManager;
use crate::database::repositories::Database;
use crate::grpc::client::{map_health_response, map_server_info};
use crate::grpc::transport::{connect_mtls_channel, connect_ssh_stdio_channel};
use crate::models::{
    now_utc_rfc3339, AppError, AppErrorCode, AppResult, ConnectionState, ConnectionStatus,
    HealthStatus, Server, ServerInfo, TransportMode,
};
use crate::models::error::new_request_meta;
use crate::proto::hako::v1::system_service_client::SystemServiceClient;
use crate::proto::hako::v1::{AgentInfoRequest, HealthCheckRequest};
use crate::security::credentials::CredentialStore;
use crate::ssh::tunnel::SshSession;
use rand::Rng;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tauri::Emitter;
use tokio::sync::{mpsc, oneshot};
use tonic::transport::Channel;

pub const CONNECTION_STATUS_EVENT: &str = "server:connection-status";
pub const HEALTH_STATUS_EVENT: &str = "server:health-status";

enum SupervisorMsg {
    Connect(oneshot::Sender<AppResult<ConnectionStatus>>),
    Disconnect(oneshot::Sender<()>),
    GetChannel(oneshot::Sender<AppResult<Channel>>),
    Health(oneshot::Sender<AppResult<HealthStatus>>),
    Info(oneshot::Sender<AppResult<ServerInfo>>),
    Shutdown,
}

#[derive(Clone)]
struct SupervisorHandle {
    tx: mpsc::Sender<SupervisorMsg>,
}

#[derive(Clone)]
pub struct SupervisorRegistry {
    db: Database,
    credentials: Arc<dyn CredentialStore>,
    resource_dir: Option<PathBuf>,
    streams: StreamManager,
    sessions: SessionManager,
    app_handle: Option<tauri::AppHandle>,
    actors: Arc<RwLock<HashMap<String, SupervisorHandle>>>,
}

impl SupervisorRegistry {
    pub fn new(
        db: Database,
        credentials: Arc<dyn CredentialStore>,
        resource_dir: Option<PathBuf>,
        streams: StreamManager,
        sessions: SessionManager,
        app_handle: Option<tauri::AppHandle>,
    ) -> Self {
        Self {
            db,
            credentials,
            resource_dir,
            streams,
            sessions,
            app_handle,
            actors: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub fn ensure_supervisor(&self, server: Server) {
        if let Ok(guard) = self.actors.read() {
            if guard.contains_key(&server.id) {
                return;
            }
        }

        let server_id = server.id.clone();
        let (tx, rx) = mpsc::channel(32);
        let ctx = ActorContext {
            server,
            db: self.db.clone(),
            credentials: self.credentials.clone(),
            resource_dir: self.resource_dir.clone(),
            streams: self.streams.clone(),
            sessions: self.sessions.clone(),
            app_handle: self.app_handle.clone(),
        };

        tokio::spawn(run_supervisor_actor(ctx, rx));

        if let Ok(mut guard) = self.actors.write() {
            guard.insert(server_id, SupervisorHandle { tx });
        }
    }

    async fn get_or_spawn(&self, server_id: &str) -> AppResult<SupervisorHandle> {
        if let Ok(guard) = self.actors.read() {
            if let Some(h) = guard.get(server_id) {
                return Ok(h.clone());
            }
        }
        let server = self
            .db
            .get_server(server_id)
            .await?
            .ok_or_else(|| {
                AppError::new(
                    AppErrorCode::ResourceNotFound,
                    format!("Server '{server_id}' not found"),
                    false,
                )
            })?;
        self.ensure_supervisor(server);
        self.actors
            .read()
            .ok()
            .and_then(|g| g.get(server_id).cloned())
            .ok_or_else(|| AppError::operation_failed("Failed to initialize server supervisor", true))
    }

    pub async fn connect(&self, server_id: &str) -> AppResult<ConnectionStatus> {
        let handle = self.get_or_spawn(server_id).await?;
        let (tx, rx) = oneshot::channel();
        handle
            .tx
            .send(SupervisorMsg::Connect(tx))
            .await
            .map_err(|_| AppError::agent_unavailable(server_id, "Supervisor stopped"))?;
        rx.await
            .map_err(|_| AppError::agent_unavailable(server_id, "Supervisor cancelled"))?
    }

    pub async fn disconnect(&self, server_id: &str) -> AppResult<()> {
        let maybe_handle = self
            .actors
            .read()
            .ok()
            .and_then(|g| g.get(server_id).cloned());
        if let Some(handle) = maybe_handle {
            let (tx, rx) = oneshot::channel();
            if handle.tx.send(SupervisorMsg::Disconnect(tx)).await.is_ok() {
                let _ = rx.await;
            }
        }
        Ok(())
    }

    pub async fn remove(&self, server_id: &str) {
        let removed = self
            .actors
            .write()
            .ok()
            .and_then(|mut g| g.remove(server_id));
        if let Some(handle) = removed {
            let _ = handle.tx.send(SupervisorMsg::Shutdown).await;
        }
        self.streams.stop_for_server(server_id);
        self.sessions.close_for_server(server_id);
    }

    pub async fn get_channel(&self, server_id: &str) -> AppResult<Channel> {
        let handle = self.get_or_spawn(server_id).await?;
        let (tx, rx) = oneshot::channel();
        handle
            .tx
            .send(SupervisorMsg::GetChannel(tx))
            .await
            .map_err(|_| AppError::agent_unavailable(server_id, "Supervisor unavailable"))?;
        rx.await
            .map_err(|_| AppError::agent_unavailable(server_id, "Supervisor dropped request"))?
    }

    pub async fn health(&self, server_id: &str) -> AppResult<HealthStatus> {
        let handle = self.get_or_spawn(server_id).await?;
        let (tx, rx) = oneshot::channel();
        handle
            .tx
            .send(SupervisorMsg::Health(tx))
            .await
            .map_err(|_| AppError::agent_unavailable(server_id, "Supervisor unavailable"))?;
        rx.await
            .map_err(|_| AppError::agent_unavailable(server_id, "Supervisor dropped request"))?
    }

    pub async fn info(&self, server_id: &str) -> AppResult<ServerInfo> {
        let handle = self.get_or_spawn(server_id).await?;
        let (tx, rx) = oneshot::channel();
        handle
            .tx
            .send(SupervisorMsg::Info(tx))
            .await
            .map_err(|_| AppError::agent_unavailable(server_id, "Supervisor unavailable"))?;
        rx.await
            .map_err(|_| AppError::agent_unavailable(server_id, "Supervisor dropped request"))?
    }
}

struct ActorContext {
    server: Server,
    db: Database,
    credentials: Arc<dyn CredentialStore>,
    resource_dir: Option<PathBuf>,
    streams: StreamManager,
    sessions: SessionManager,
    app_handle: Option<tauri::AppHandle>,
}

struct ActorState {
    status: ConnectionStatus,
    channel: Option<Channel>,
    ssh_session: Option<SshSession>,
    want_connected: bool,
    reconnect_attempts: u32,
}

impl ActorContext {
    fn emit_status(&self, status: &ConnectionStatus) {
        if let Some(app) = &self.app_handle {
            let _ = app.emit(CONNECTION_STATUS_EVENT, status);
        }
    }

    fn emit_health(&self, health: &HealthStatus) {
        if let Some(app) = &self.app_handle {
            let _ = app.emit(HEALTH_STATUS_EVENT, health);
        }
    }

    async fn establish_transport(&self) -> AppResult<(Channel, Option<SshSession>)> {
        match self.server.transport_mode {
            TransportMode::Ssh => {
                let user = self.server.ssh_user.as_deref().unwrap_or("root");
                let (channel, session) = connect_ssh_stdio_channel(
                    &self.server.host,
                    self.server.port,
                    user,
                    self.server.ssh_host_alias.as_deref(),
                    self.resource_dir.as_deref(),
                )
                .await?;
                Ok((channel, Some(session)))
            }
            TransportMode::Mtls => {
                let cert_id = self.server.certificate_id.as_deref().ok_or_else(|| {
                    AppError::certificate_invalid("Missing certificate_id for mTLS server")
                })?;
                let identity = self.credentials.get_identity(cert_id)?.ok_or_else(|| {
                    AppError::certificate_invalid(
                        "Client mTLS credentials not found in OS Keychain",
                    )
                })?;
                let channel = connect_mtls_channel(
                    &self.server.host,
                    self.server.port,
                    &identity.server_fingerprint_sha256,
                    Some(&identity),
                )
                .await?;
                Ok((channel, None))
            }
        }
    }
}

async fn run_supervisor_actor(ctx: ActorContext, mut rx: mpsc::Receiver<SupervisorMsg>) {
    let mut state = ActorState {
        status: ConnectionStatus {
            server_id: ctx.server.id.clone(),
            state: ConnectionState::Disconnected,
            error: None,
        },
        channel: None,
        ssh_session: None,
        want_connected: false,
        reconnect_attempts: 0,
    };

    let mut health_interval = tokio::time::interval(Duration::from_secs(20));
    health_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    loop {
        tokio::select! {
            maybe_msg = rx.recv() => {
                let Some(msg) = maybe_msg else { break; };
                match msg {
                    SupervisorMsg::Connect(reply) => {
                        state.want_connected = true;
                        let res = do_connect(&ctx, &mut state).await;
                        let _ = reply.send(res);
                    }
                    SupervisorMsg::Disconnect(reply) => {
                        state.want_connected = false;
                        state.reconnect_attempts = 0;
                        teardown_connection(&ctx, &mut state, ConnectionState::Disconnected, None).await;
                        let _ = reply.send(());
                    }
                    SupervisorMsg::GetChannel(reply) => {
                        let res = match &state.channel {
                            Some(ch) => Ok(ch.clone()),
                            None => Err(AppError::agent_unavailable(
                                &ctx.server.id,
                                "Server is not connected",
                            )),
                        };
                        let _ = reply.send(res);
                    }
                    SupervisorMsg::Health(reply) => {
                        let res = check_health(&ctx, &mut state).await;
                        let _ = reply.send(res);
                    }
                    SupervisorMsg::Info(reply) => {
                        let res = fetch_info(&ctx, &state).await;
                        let _ = reply.send(res);
                    }
                    SupervisorMsg::Shutdown => {
                        state.want_connected = false;
                        teardown_connection(&ctx, &mut state, ConnectionState::Disconnected, None).await;
                        break;
                    }
                }
            }
            _ = health_interval.tick(), if state.want_connected => {
                if state.channel.is_some() {
                    let _ = check_health(&ctx, &mut state).await;
                } else if !matches!(
                    state.status.state,
                    ConnectionState::CertificateInvalid | ConnectionState::Unauthorized
                ) {
                    let delay = backoff_with_jitter(state.reconnect_attempts);
                    state.reconnect_attempts = state.reconnect_attempts.saturating_add(1);
                    let prev_err = state.status.error.clone();
                    set_status(&ctx, &mut state, ConnectionState::Reconnecting, prev_err);
                    tokio::time::sleep(delay).await;
                    let _ = do_connect(&ctx, &mut state).await;
                }
            }
        }
    }
}

async fn do_connect(ctx: &ActorContext, state: &mut ActorState) -> AppResult<ConnectionStatus> {
    if let Some(ch) = state.channel.clone() {
        if let Ok(health) = probe_health(&ctx.server.id, ch).await {
            set_status(ctx, state, health.state, health.error.clone());
            return Ok(state.status.clone());
        }
    }

    teardown_connection(ctx, state, ConnectionState::Connecting, None).await;
    set_status(ctx, state, ConnectionState::Authenticating, None);

    match ctx.establish_transport().await {
        Ok((channel, ssh)) => {
            state.channel = Some(channel.clone());
            state.ssh_session = ssh;
            state.reconnect_attempts = 0;

            match probe_health(&ctx.server.id, channel.clone()).await {
                Ok(health) => {
                    set_status(ctx, state, health.state, health.error.clone());
                    ctx.emit_health(&health);
                    let _ = ctx
                        .db
                        .record_connection_event(&ctx.server.id, health.state.as_str(), None)
                        .await;
                    if health.agent_reachable {
                        if let Ok(info) = fetch_agent_info(&ctx.server.id, channel).await {
                            let _ = ctx.db.upsert_server_metadata(&info).await;
                        }
                    }
                    Ok(state.status.clone())
                }
                Err(err) => {
                    let mapped = map_error_to_state(&err);
                    teardown_connection(ctx, state, mapped, Some(err.clone())).await;
                    Err(err)
                }
            }
        }
        Err(err) => {
            let mapped = map_error_to_state(&err);
            set_status(ctx, state, mapped, Some(err.clone()));
            let _ = ctx
                .db
                .record_connection_event(&ctx.server.id, mapped.as_str(), Some(&err.message))
                .await;
            Err(err)
        }
    }
}

async fn check_health(ctx: &ActorContext, state: &mut ActorState) -> AppResult<HealthStatus> {
    let Some(channel) = state.channel.clone() else {
        return Ok(HealthStatus {
            server_id: ctx.server.id.clone(),
            state: state.status.state,
            agent_reachable: false,
            docker_reachable: false,
            latency_ms: None,
            agent_metrics: None,
            error: state.status.error.clone(),
            checked_at: now_utc_rfc3339(),
        });
    };

    match probe_health(&ctx.server.id, channel).await {
        Ok(health) => {
            set_status(ctx, state, health.state, health.error.clone());
            ctx.emit_health(&health);
            Ok(health)
        }
        Err(err) => {
            let mapped = map_error_to_state(&err);
            teardown_connection(ctx, state, mapped, Some(err.clone())).await;
            Ok(HealthStatus {
                server_id: ctx.server.id.clone(),
                state: mapped,
                agent_reachable: false,
                docker_reachable: false,
                latency_ms: None,
                agent_metrics: None,
                error: Some(err),
                checked_at: now_utc_rfc3339(),
            })
        }
    }
}

async fn fetch_info(ctx: &ActorContext, state: &ActorState) -> AppResult<ServerInfo> {
    if let Some(channel) = state.channel.clone() {
        let info = fetch_agent_info(&ctx.server.id, channel).await?;
        let _ = ctx.db.upsert_server_metadata(&info).await;
        return Ok(info);
    }
    ctx.db
        .get_server_metadata(&ctx.server.id)
        .await?
        .ok_or_else(|| AppError::agent_unavailable(&ctx.server.id, "Server is not connected"))
}

async fn probe_health(server_id: &str, channel: Channel) -> AppResult<HealthStatus> {
    let start = Instant::now();
    let mut client = SystemServiceClient::new(channel);
    let resp = client
        .health_check(HealthCheckRequest {
            meta: new_request_meta(),
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(server_id)))?
        .into_inner();

    let latency_ms = start.elapsed().as_millis() as u64;
    Ok(map_health_response(server_id, resp, Some(latency_ms)))
}

async fn fetch_agent_info(server_id: &str, channel: Channel) -> AppResult<ServerInfo> {
    let mut client = SystemServiceClient::new(channel);
    let resp = client
        .get_agent_info(AgentInfoRequest {
            meta: new_request_meta(),
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(server_id)))?
        .into_inner();
    Ok(map_server_info(server_id, resp))
}

async fn teardown_connection(
    ctx: &ActorContext,
    state: &mut ActorState,
    next_state: ConnectionState,
    error: Option<AppError>,
) {
    ctx.streams.stop_for_server(&ctx.server.id);
    ctx.sessions.close_for_server(&ctx.server.id);
    state.channel = None;
    if let Some(ssh) = state.ssh_session.take() {
        ssh.disconnect().await;
    }
    set_status(ctx, state, next_state, error);
}

fn set_status(
    ctx: &ActorContext,
    state: &mut ActorState,
    next: ConnectionState,
    error: Option<AppError>,
) {
    state.status = ConnectionStatus {
        server_id: ctx.server.id.clone(),
        state: next,
        error,
    };
    ctx.emit_status(&state.status);
}

fn map_error_to_state(err: &AppError) -> ConnectionState {
    match err.code {
        AppErrorCode::CertificateInvalid => ConnectionState::CertificateInvalid,
        AppErrorCode::AuthenticationFailed | AppErrorCode::PermissionDenied => {
            ConnectionState::Unauthorized
        }
        AppErrorCode::DockerUnavailable => ConnectionState::DockerUnavailable,
        AppErrorCode::OperationTimeout => ConnectionState::ConnectionTimeout,
        AppErrorCode::AgentUnavailable | AppErrorCode::ConnectionFailed => {
            ConnectionState::AgentUnavailable
        }
        _ => ConnectionState::Degraded,
    }
}

pub fn backoff_with_jitter(attempt: u32) -> Duration {
    let exp = attempt.min(4);
    let base_ms = 2_000_u64.saturating_mul(1_u64 << exp).min(30_000);
    let jitter_ms = rand::rng().random_range(0..=500);
    Duration::from_millis(base_ms + jitter_ms)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::init_pool;
    use crate::security::credentials::MemoryCredentialStore;
    use tempfile::tempdir;

    #[tokio::test]
    async fn supervisor_handles_disconnect_and_backoff_bounds() {
        let dir = tempdir().expect("tempdir");
        let pool = init_pool(&dir.path().join("sup.sqlite"))
            .await
            .expect("init_pool");
        let db = Database::new(pool);
        let now = now_utc_rfc3339();
        db.insert_server(&Server {
            id: "srv-1".to_string(),
            name: "srv-1".to_string(),
            transport_mode: TransportMode::Ssh,
            host: "127.0.0.1".to_string(),
            port: 22,
            ssh_host_alias: None,
            ssh_user: Some("root".to_string()),
            certificate_id: None,
            enabled: true,
            created_at: now.clone(),
            updated_at: now,
        })
        .await
        .expect("insert");

        let reg = SupervisorRegistry::new(
            db,
            Arc::new(MemoryCredentialStore::default()),
            None,
            StreamManager::new(),
            SessionManager::new(),
            None,
        );

        let health = reg.health("srv-1").await.expect("health");
        assert_eq!(health.state, ConnectionState::Disconnected);
        assert!(!health.agent_reachable);

        let d0 = backoff_with_jitter(0);
        let d4 = backoff_with_jitter(10);
        assert!(d0.as_millis() >= 2000 && d0.as_millis() <= 2500);
        assert!(d4.as_millis() >= 30_000 && d4.as_millis() <= 30_500);

        reg.remove("srv-1").await;
    }
}
