use crate::core::state::AppState;
use crate::grpc::client::{map_container_stats, map_host_metrics};
use crate::models::error::new_request_meta;
use crate::models::{AppError, AppResult, ContainerStatsFrame, HostMetricsFrame};
use crate::proto::dockview::v1::container_service_client::ContainerServiceClient;
use crate::proto::dockview::v1::system_service_client::SystemServiceClient;
use crate::proto::dockview::v1::{ContainerStatsRequest, HostMetricsRequest};
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;

#[tauri::command]
pub async fn host_metrics_start(
    state: State<'_, AppState>,
    server_id: String,
    interval_seconds: u32,
    channel: Channel<HostMetricsFrame>,
) -> AppResult<String> {
    let grpc_channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = SystemServiceClient::new(grpc_channel);

    let mut stream = client
        .stream_host_metrics(HostMetricsRequest {
            meta: new_request_meta(),
            interval_seconds: interval_seconds.max(1),
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    let cancel = CancellationToken::new();
    let cancel_child = cancel.clone();
    let sid = server_id.clone();

    let handle = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = cancel_child.cancelled() => break,
                msg = stream.message() => {
                    match msg {
                        Ok(Some(frame)) => {
                            if channel.send(map_host_metrics(&sid, frame)).is_err() {
                                break;
                            }
                        }
                        Ok(None) | Err(_) => break,
                    }
                }
            }
        }
    });

    Ok(state.streams.register(&server_id, "host-metrics", cancel, handle))
}

#[tauri::command]
pub async fn host_metrics_stop(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    state.streams.stop(&session_id);
    Ok(())
}

#[tauri::command]
pub async fn container_stats_start(
    state: State<'_, AppState>,
    server_id: String,
    container_ids: Vec<String>,
    channel: Channel<ContainerStatsFrame>,
) -> AppResult<String> {
    let grpc_channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = ContainerServiceClient::new(grpc_channel);

    let mut stream = client
        .stream_container_stats(ContainerStatsRequest {
            meta: new_request_meta(),
            container_ids,
            interval_seconds: 2,
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    let cancel = CancellationToken::new();
    let cancel_child = cancel.clone();

    let handle = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = cancel_child.cancelled() => break,
                msg = stream.message() => {
                    match msg {
                        Ok(Some(frame)) => {
                            if channel.send(map_container_stats(frame)).is_err() {
                                break;
                            }
                        }
                        Ok(None) | Err(_) => break,
                    }
                }
            }
        }
    });

    Ok(state.streams.register(&server_id, "ctr-stats", cancel, handle))
}

#[tauri::command]
pub async fn container_stats_stop(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    state.streams.stop(&session_id);
    Ok(())
}
