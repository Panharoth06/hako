use crate::core::state::AppState;
use crate::grpc::client::{map_container_details, map_container_summary};
use crate::models::error::new_request_meta;
use crate::models::{AppError, AppResult, Container, ContainerDetails, ContainerFilters};
use crate::proto::dockview::v1::container_service_client::ContainerServiceClient;
use crate::proto::dockview::v1::{
    ContainerActionRequest, ContainerActionType, ContainerInspectRequest, ContainerListRequest,
};
use tauri::State;

#[tauri::command]
pub async fn container_list(
    state: State<'_, AppState>,
    server_id: String,
    filters: Option<ContainerFilters>,
) -> AppResult<Vec<Container>> {
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = ContainerServiceClient::new(channel);
    let f = filters.unwrap_or_default();

    let resp = client
        .list_containers(ContainerListRequest {
            meta: new_request_meta(),
            state_filter: f.state.unwrap_or_else(|| "all".to_string()),
            search: f.search.unwrap_or_default(),
            pagination: None,
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    Ok(resp
        .containers
        .into_iter()
        .map(map_container_summary)
        .collect())
}

#[tauri::command]
pub async fn container_inspect(
    state: State<'_, AppState>,
    server_id: String,
    container_id: String,
) -> AppResult<ContainerDetails> {
    if container_id.trim().is_empty() {
        return Err(AppError::invalid_request("containerId is required"));
    }
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = ContainerServiceClient::new(channel);

    let resp = client
        .inspect_container(ContainerInspectRequest {
            meta: new_request_meta(),
            container_id,
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    let details = resp
        .container
        .ok_or_else(|| AppError::operation_failed("Empty inspect response from agent", true))?;
    Ok(map_container_details(details))
}

async fn run_container_action(
    state: &AppState,
    server_id: &str,
    container_id: &str,
    action: ContainerActionType,
    op_name: &str,
    timeout_seconds: Option<i64>,
    force: bool,
) -> AppResult<()> {
    if container_id.trim().is_empty() {
        return Err(AppError::invalid_request("containerId is required"));
    }
    let channel = state.supervisors.get_channel(server_id).await?;
    let mut client = ContainerServiceClient::new(channel);

    let res = client
        .container_action(ContainerActionRequest {
            meta: new_request_meta(),
            container_id: container_id.to_string(),
            action: action as i32,
            timeout_seconds: timeout_seconds.unwrap_or(10),
            force,
        })
        .await;

    match res {
        Ok(_) => {
            let _ = state.db.record_audit(server_id, op_name, container_id, "ok").await;
            Ok(())
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(server_id));
            let _ = state
                .db
                .record_audit(server_id, op_name, container_id, &err.message)
                .await;
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn container_start(
    state: State<'_, AppState>,
    server_id: String,
    container_id: String,
) -> AppResult<()> {
    run_container_action(
        &state,
        &server_id,
        &container_id,
        ContainerActionType::ContainerStart,
        "container_start",
        None,
        false,
    )
    .await
}

#[tauri::command]
pub async fn container_stop(
    state: State<'_, AppState>,
    server_id: String,
    container_id: String,
    timeout_seconds: Option<i64>,
) -> AppResult<()> {
    run_container_action(
        &state,
        &server_id,
        &container_id,
        ContainerActionType::ContainerStop,
        "container_stop",
        timeout_seconds,
        false,
    )
    .await
}

#[tauri::command]
pub async fn container_restart(
    state: State<'_, AppState>,
    server_id: String,
    container_id: String,
    timeout_seconds: Option<i64>,
) -> AppResult<()> {
    run_container_action(
        &state,
        &server_id,
        &container_id,
        ContainerActionType::ContainerRestart,
        "container_restart",
        timeout_seconds,
        false,
    )
    .await
}

#[tauri::command]
pub async fn container_pause(
    state: State<'_, AppState>,
    server_id: String,
    container_id: String,
) -> AppResult<()> {
    run_container_action(
        &state,
        &server_id,
        &container_id,
        ContainerActionType::ContainerPause,
        "container_pause",
        None,
        false,
    )
    .await
}

#[tauri::command]
pub async fn container_unpause(
    state: State<'_, AppState>,
    server_id: String,
    container_id: String,
) -> AppResult<()> {
    run_container_action(
        &state,
        &server_id,
        &container_id,
        ContainerActionType::ContainerUnpause,
        "container_unpause",
        None,
        false,
    )
    .await
}

#[tauri::command]
pub async fn container_remove(
    state: State<'_, AppState>,
    server_id: String,
    container_id: String,
    force: Option<bool>,
) -> AppResult<()> {
    run_container_action(
        &state,
        &server_id,
        &container_id,
        ContainerActionType::ContainerRemove,
        "container_remove",
        None,
        force.unwrap_or(false),
    )
    .await
}
