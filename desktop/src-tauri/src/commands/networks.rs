use crate::core::state::AppState;
use crate::grpc::client::map_network_summary;
use crate::models::error::new_request_meta;
use crate::models::{AppError, AppResult, DockerNetwork, NetworkCreateConfig};
use crate::proto::dockview::v1::network_service_client::NetworkServiceClient;
use crate::proto::dockview::v1::{
    NetworkConnectRequest, NetworkCreateRequest, NetworkDisconnectRequest, NetworkInspectRequest,
    NetworkListRequest, NetworkRemoveRequest,
};
use tauri::State;

#[tauri::command]
pub async fn network_list(
    state: State<'_, AppState>,
    server_id: String,
) -> AppResult<Vec<DockerNetwork>> {
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = NetworkServiceClient::new(channel);
    let resp = client
        .list_networks(NetworkListRequest {
            meta: new_request_meta(),
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    Ok(resp.networks.into_iter().map(map_network_summary).collect())
}

#[tauri::command]
pub async fn network_inspect(
    state: State<'_, AppState>,
    server_id: String,
    network_id: String,
) -> AppResult<DockerNetwork> {
    if network_id.trim().is_empty() {
        return Err(AppError::invalid_request("networkId is required"));
    }
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = NetworkServiceClient::new(channel);
    let resp = client
        .inspect_network(NetworkInspectRequest {
            meta: new_request_meta(),
            network_id,
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    let net = resp
        .network
        .ok_or_else(|| AppError::operation_failed("Empty network inspect response", true))?;
    Ok(map_network_summary(net))
}

#[tauri::command]
pub async fn network_create(
    state: State<'_, AppState>,
    server_id: String,
    config: NetworkCreateConfig,
) -> AppResult<DockerNetwork> {
    let name = config.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::invalid_request("network name is required"));
    }
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = NetworkServiceClient::new(channel);
    let res = client
        .create_network(NetworkCreateRequest {
            meta: new_request_meta(),
            name: name.clone(),
            driver: config.driver.trim().to_string(),
            subnet: config.subnet.unwrap_or_default().trim().to_string(),
            gateway: config.gateway.unwrap_or_default().trim().to_string(),
            internal: config.internal.unwrap_or(false),
        })
        .await;

    match res {
        Ok(resp) => {
            let net = resp
                .into_inner()
                .network
                .ok_or_else(|| AppError::operation_failed("Empty network create response", true))?;
            let _ = state
                .db
                .record_audit(&server_id, "network_create", &name, "ok")
                .await;
            Ok(map_network_summary(net))
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(&server_id));
            let _ = state
                .db
                .record_audit(&server_id, "network_create", &name, &err.message)
                .await;
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn network_remove(
    state: State<'_, AppState>,
    server_id: String,
    network_id: String,
) -> AppResult<()> {
    if network_id.trim().is_empty() {
        return Err(AppError::invalid_request("networkId is required"));
    }
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = NetworkServiceClient::new(channel);
    let res = client
        .remove_network(NetworkRemoveRequest {
            meta: new_request_meta(),
            network_id: network_id.clone(),
        })
        .await;

    match res {
        Ok(_) => {
            let _ = state
                .db
                .record_audit(&server_id, "network_remove", &network_id, "ok")
                .await;
            Ok(())
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(&server_id));
            let _ = state
                .db
                .record_audit(&server_id, "network_remove", &network_id, &err.message)
                .await;
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn network_connect(
    state: State<'_, AppState>,
    server_id: String,
    network_id: String,
    container_id: String,
) -> AppResult<()> {
    if network_id.trim().is_empty() || container_id.trim().is_empty() {
        return Err(AppError::invalid_request(
            "networkId and containerId are required",
        ));
    }
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = NetworkServiceClient::new(channel);
    let target = format!("{network_id}:{container_id}");
    let res = client
        .connect_network(NetworkConnectRequest {
            meta: new_request_meta(),
            network_id,
            container_id,
        })
        .await;

    match res {
        Ok(_) => {
            let _ = state
                .db
                .record_audit(&server_id, "network_connect", &target, "ok")
                .await;
            Ok(())
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(&server_id));
            let _ = state
                .db
                .record_audit(&server_id, "network_connect", &target, &err.message)
                .await;
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn network_disconnect(
    state: State<'_, AppState>,
    server_id: String,
    network_id: String,
    container_id: String,
) -> AppResult<()> {
    if network_id.trim().is_empty() || container_id.trim().is_empty() {
        return Err(AppError::invalid_request(
            "networkId and containerId are required",
        ));
    }
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = NetworkServiceClient::new(channel);
    let target = format!("{network_id}:{container_id}");
    let res = client
        .disconnect_network(NetworkDisconnectRequest {
            meta: new_request_meta(),
            network_id,
            container_id,
        })
        .await;

    match res {
        Ok(_) => {
            let _ = state
                .db
                .record_audit(&server_id, "network_disconnect", &target, "ok")
                .await;
            Ok(())
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(&server_id));
            let _ = state
                .db
                .record_audit(&server_id, "network_disconnect", &target, &err.message)
                .await;
            Err(err)
        }
    }
}
