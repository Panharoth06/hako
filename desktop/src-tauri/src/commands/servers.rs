use crate::core::state::AppState;
use crate::grpc::transport::connect_mtls_channel;
use crate::models::error::new_request_meta;
use crate::models::{
    now_utc_rfc3339, unix_ms_to_rfc3339, AppError, AppResult, ConnectionStatus, HealthStatus,
    MtlsEnrollConfig, PinnedCertificate, Server, ServerConfig, ServerInfo, SshHostEntry,
    SshServerConfig, TransportMode,
};
use crate::proto::dockview::v1::enrollment_service_client::EnrollmentServiceClient;
use crate::proto::dockview::v1::{ClientRole, EnrollRequest};
use crate::security::certificates::{generate_client_identity, normalize_fingerprint};
use crate::security::credentials::StoredClientIdentity;
use crate::ssh::config_parser::discover_ssh_hosts;
use tauri::State;

fn role_label(role: i32) -> &'static str {
    match ClientRole::try_from(role).unwrap_or(ClientRole::Unspecified) {
        ClientRole::Viewer => "viewer",
        ClientRole::Operator => "operator",
        ClientRole::Admin => "admin",
        ClientRole::HostAdmin => "host_admin",
        ClientRole::Unspecified => "viewer",
    }
}

#[tauri::command]
pub async fn ssh_hosts_discover() -> AppResult<Vec<SshHostEntry>> {
    discover_ssh_hosts()
}

#[tauri::command]
pub async fn server_add_ssh(
    state: State<'_, AppState>,
    config: SshServerConfig,
) -> AppResult<Server> {
    if config.host.trim().is_empty() || config.ssh_user.trim().is_empty() || config.port == 0 {
        return Err(AppError::invalid_request(
            "SSH host, user, and valid port are required.",
        ));
    }

    let now = now_utc_rfc3339();
    let server = Server {
        id: format!("srv-{}", uuid::Uuid::new_v4()),
        name: if config.name.trim().is_empty() {
            config.host.trim().to_string()
        } else {
            config.name.trim().to_string()
        },
        transport_mode: TransportMode::Ssh,
        host: config.host.trim().to_string(),
        port: config.port,
        ssh_host_alias: config.ssh_host_alias.filter(|s| !s.trim().is_empty()),
        ssh_user: Some(config.ssh_user.trim().to_string()),
        certificate_id: None,
        enabled: true,
        created_at: now.clone(),
        updated_at: now,
    };

    state.db.insert_server(&server).await?;
    state.supervisors.ensure_supervisor(server.clone());
    Ok(server)
}

#[tauri::command]
pub async fn server_enroll(
    state: State<'_, AppState>,
    config: MtlsEnrollConfig,
) -> AppResult<Server> {
    if config.host.trim().is_empty()
        || config.token.trim().is_empty()
        || config.expected_fingerprint.trim().is_empty()
        || config.port == 0
    {
        return Err(AppError::invalid_request(
            "Host, port, enrollment token, and server SHA-256 fingerprint are required.",
        ));
    }

    let expected_fp = normalize_fingerprint(&config.expected_fingerprint)
        .map_err(|e| AppError::certificate_invalid(e.to_string()))?;

    let client_id = generate_client_identity("dockview-desktop")
        .map_err(|e| AppError::certificate_invalid(e.to_string()))?;

    let channel = connect_mtls_channel(
        config.host.trim(),
        config.port,
        &expected_fp,
        None,
    )
    .await?;

    let mut client = EnrollmentServiceClient::new(channel);
    let enroll_resp = client
        .enroll(EnrollRequest {
            meta: new_request_meta(),
            token: config.token.trim().to_string(),
            client_cert_pem: client_id.cert_pem.as_bytes().to_vec(),
            client_name: if config.name.trim().is_empty() {
                "dockview-desktop".to_string()
            } else {
                config.name.trim().to_string()
            },
        })
        .await
        .map_err(|s| AppError::from_tonic(s, None))?
        .into_inner();

    let server_id = format!("srv-{}", uuid::Uuid::new_v4());
    let certificate_id = format!("cert-{}", uuid::Uuid::new_v4());
    let now = now_utc_rfc3339();
    let display_name = if config.name.trim().is_empty() {
        config.host.trim().to_string()
    } else {
        config.name.trim().to_string()
    };

    let stored_identity = StoredClientIdentity {
        cert_pem: client_id.cert_pem,
        key_pem: client_id.key_pem,
        client_fingerprint_sha256: client_id.fingerprint_sha256.clone(),
        server_fingerprint_sha256: expected_fp.clone(),
    };
    state
        .credentials
        .set_identity(&certificate_id, &stored_identity)?;

    let server = Server {
        id: server_id.clone(),
        name: display_name.clone(),
        transport_mode: TransportMode::Mtls,
        host: config.host.trim().to_string(),
        port: config.port,
        ssh_host_alias: None,
        ssh_user: None,
        certificate_id: Some(certificate_id.clone()),
        enabled: true,
        created_at: now.clone(),
        updated_at: now,
    };

    if let Err(err) = state.db.insert_server(&server).await {
        let _ = state.credentials.delete_identity(&certificate_id);
        return Err(err.into());
    }

    let pinned = PinnedCertificate {
        id: certificate_id.clone(),
        server_id: server_id.clone(),
        server_name: display_name,
        host: format!("{}:{}", config.host.trim(), config.port),
        server_fingerprint_sha256: if enroll_resp.server_fingerprint_sha256.is_empty() {
            expected_fp
        } else {
            enroll_resp.server_fingerprint_sha256
        },
        client_fingerprint_sha256: if enroll_resp.client_fingerprint_sha256.is_empty() {
            client_id.fingerprint_sha256
        } else {
            enroll_resp.client_fingerprint_sha256
        },
        role: role_label(enroll_resp.role).to_string(),
        enrolled_at: unix_ms_to_rfc3339(enroll_resp.enrolled_at_unix_ms),
    };

    if let Err(err) = state.db.insert_pinned_certificate(&pinned).await {
        let _ = state.db.delete_server(&server_id).await;
        let _ = state.credentials.delete_identity(&certificate_id);
        return Err(err.into());
    }

    state.supervisors.ensure_supervisor(server.clone());
    Ok(server)
}

#[tauri::command]
pub async fn server_add(state: State<'_, AppState>, config: ServerConfig) -> AppResult<Server> {
    if config.transport_mode == TransportMode::Mtls {
        return Err(AppError::invalid_request(
            "Use server_enroll with an enrollment token and fingerprint for mTLS servers.",
        ));
    }
    server_add_ssh(
        state,
        SshServerConfig {
            name: config.name,
            host: config.host,
            port: config.port,
            ssh_host_alias: config.ssh_host_alias,
            ssh_user: config.ssh_user.unwrap_or_else(|| "root".to_string()),
        },
    )
    .await
}

#[tauri::command]
pub async fn server_remove(state: State<'_, AppState>, server_id: String) -> AppResult<()> {
    let existing = state.db.get_server(&server_id).await?;
    state.supervisors.remove(&server_id).await;
    state.db.delete_server(&server_id).await?;
    if let Some(srv) = existing {
        if let Some(cert_id) = srv.certificate_id {
            let _ = state.credentials.delete_identity(&cert_id);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn server_connect(
    state: State<'_, AppState>,
    server_id: String,
) -> AppResult<ConnectionStatus> {
    state.supervisors.connect(&server_id).await
}

#[tauri::command]
pub async fn server_disconnect(state: State<'_, AppState>, server_id: String) -> AppResult<()> {
    state.supervisors.disconnect(&server_id).await
}

#[tauri::command]
pub async fn server_list(state: State<'_, AppState>) -> AppResult<Vec<Server>> {
    let servers = state.db.list_servers().await?;
    for srv in &servers {
        state.supervisors.ensure_supervisor(srv.clone());
    }
    Ok(servers)
}

#[tauri::command]
pub async fn server_health(
    state: State<'_, AppState>,
    server_id: String,
) -> AppResult<HealthStatus> {
    state.supervisors.health(&server_id).await
}

#[tauri::command]
pub async fn server_info(state: State<'_, AppState>, server_id: String) -> AppResult<ServerInfo> {
    state.supervisors.info(&server_id).await
}
