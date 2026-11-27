use crate::core::state::AppState;
use crate::grpc::client::map_volume_summary;
use crate::models::error::new_request_meta;
use crate::models::{AppError, AppResult, DockerVolume, VolumeCreateConfig, VolumePruneResult};
use crate::proto::dockview::v1::volume_service_client::VolumeServiceClient;
use crate::proto::dockview::v1::{
    VolumeCreateRequest, VolumeInspectRequest, VolumeListRequest, VolumePruneRequest,
    VolumeRemoveRequest,
};
use tauri::State;

#[tauri::command]
pub async fn volume_list(
    state: State<'_, AppState>,
    server_id: String,
) -> AppResult<Vec<DockerVolume>> {
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = VolumeServiceClient::new(channel);
    let resp = client
        .list_volumes(VolumeListRequest {
            meta: new_request_meta(),
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    Ok(resp.volumes.into_iter().map(map_volume_summary).collect())
}

#[tauri::command]
pub async fn volume_inspect(
    state: State<'_, AppState>,
    server_id: String,
    name: String,
) -> AppResult<DockerVolume> {
    if name.trim().is_empty() {
        return Err(AppError::invalid_request("volume name is required"));
    }
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = VolumeServiceClient::new(channel);
    let resp = client
        .inspect_volume(VolumeInspectRequest {
            meta: new_request_meta(),
            name,
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    let vol = resp
        .volume
        .ok_or_else(|| AppError::operation_failed("Empty volume inspect response", true))?;
    Ok(map_volume_summary(vol))
}

#[tauri::command]
pub async fn volume_create(
    state: State<'_, AppState>,
    server_id: String,
    config: VolumeCreateConfig,
) -> AppResult<DockerVolume> {
    let name = config.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::invalid_request("volume name is required"));
    }
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = VolumeServiceClient::new(channel);
    let res = client
        .create_volume(VolumeCreateRequest {
            meta: new_request_meta(),
            name: name.clone(),
            driver: config.driver.trim().to_string(),
            labels: config.labels.unwrap_or_default(),
        })
        .await;

    match res {
        Ok(resp) => {
            let vol = resp
                .into_inner()
                .volume
                .ok_or_else(|| AppError::operation_failed("Empty volume create response", true))?;
            let _ = state
                .db
                .record_audit(&server_id, "volume_create", &name, "ok")
                .await;
            Ok(map_volume_summary(vol))
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(&server_id));
            let _ = state
                .db
                .record_audit(&server_id, "volume_create", &name, &err.message)
                .await;
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn volume_remove(
    state: State<'_, AppState>,
    server_id: String,
    name: String,
    force: Option<bool>,
) -> AppResult<()> {
    if name.trim().is_empty() {
        return Err(AppError::invalid_request("volume name is required"));
    }
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = VolumeServiceClient::new(channel);
    let res = client
        .remove_volume(VolumeRemoveRequest {
            meta: new_request_meta(),
            name: name.clone(),
            force: force.unwrap_or(false),
        })
        .await;

    match res {
        Ok(_) => {
            let _ = state
                .db
                .record_audit(&server_id, "volume_remove", &name, "ok")
                .await;
            Ok(())
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(&server_id));
            let _ = state
                .db
                .record_audit(&server_id, "volume_remove", &name, &err.message)
                .await;
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn volume_prune(
    state: State<'_, AppState>,
    server_id: String,
) -> AppResult<VolumePruneResult> {
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = VolumeServiceClient::new(channel);
    let res = client
        .prune_volumes(VolumePruneRequest {
            meta: new_request_meta(),
        })
        .await;

    match res {
        Ok(resp) => {
            let inner = resp.into_inner();
            let _ = state
                .db
                .record_audit(&server_id, "volume_prune", "volumes", "ok")
                .await;
            Ok(VolumePruneResult {
                deleted_names: inner.deleted_names,
                reclaimed_bytes: inner.reclaimed_bytes,
            })
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(&server_id));
            let _ = state
                .db
                .record_audit(&server_id, "volume_prune", "volumes", &err.message)
                .await;
            Err(err)
        }
    }
}
