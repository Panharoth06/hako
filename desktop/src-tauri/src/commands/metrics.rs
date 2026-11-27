use crate::core::state::AppState;
use crate::database::repositories::HOST_METRICS_RETENTION_MS;
use crate::grpc::client::{map_container_stats, map_host_metrics};
use crate::models::error::new_request_meta;
use crate::models::{AppError, AppResult, ContainerStatsFrame, HostMetricsFrame};
use crate::proto::hako::v1::container_service_client::ContainerServiceClient;
use crate::proto::hako::v1::system_service_client::SystemServiceClient;
use crate::proto::hako::v1::{ContainerStatsRequest, HostMetricsRequest};
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;

#[tauri::command]
pub async fn host_metrics_history(
    state: State<'_, AppState>,
    server_id: String,
) -> AppResult<Vec<HostMetricsFrame>> {
    if server_id.trim().is_empty() {
        return Ok(Vec::new());
    }
    let cutoff_ms = chrono::Utc::now().timestamp_millis() - HOST_METRICS_RETENTION_MS;
    let frames = state.db.list_host_metrics_history(&server_id, cutoff_ms).await?;
    Ok(frames)
}

/// Fetches a single on-demand host metrics snapshot (including root disk usage) without starting a stream.
#[tauri::command]
pub async fn host_metrics_sample(
    state: State<'_, AppState>,
    server_id: String,
) -> AppResult<HostMetricsFrame> {
    if server_id.trim().is_empty() {
        return Err(AppError::invalid_request("server_id is required"));
    }
    let grpc_channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = SystemServiceClient::new(grpc_channel);
    let frame = client
        .get_host_metrics(HostMetricsRequest {
            meta: new_request_meta(),
            interval_seconds: 1,
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();
    Ok(map_host_metrics(&server_id, frame))
}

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
    let db = state.db.clone();

    let handle = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = cancel_child.cancelled() => break,
                msg = stream.message() => {
                    match msg {
                        Ok(Some(frame)) => {
                            let ts_ms = if frame.timestamp_unix_ms > 0 {
                                frame.timestamp_unix_ms
                            } else {
                                chrono::Utc::now().timestamp_millis()
                            };
                            let mapped = map_host_metrics(&sid, frame);
                            if channel.send(mapped.clone()).is_err() {
                                break;
                            }
                            let recorded_at_ms = chrono::Utc::now().timestamp_millis();
                            let cutoff_ms = recorded_at_ms.saturating_sub(HOST_METRICS_RETENTION_MS);
                            let _ = db
                                .insert_host_metric_and_prune(
                                    &mapped,
                                    ts_ms,
                                    recorded_at_ms,
                                    cutoff_ms,
                                )
                                .await;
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
pub async fn container_stats_history(
    state: State<'_, AppState>,
    server_id: String,
    container_id: String,
) -> AppResult<Vec<ContainerStatsFrame>> {
    if server_id.trim().is_empty() || container_id.trim().is_empty() {
        return Ok(Vec::new());
    }
    let cutoff_ms = chrono::Utc::now().timestamp_millis() - HOST_METRICS_RETENTION_MS;
    let frames = state
        .db
        .list_container_stats_history(&server_id, &container_id, cutoff_ms)
        .await?;
    Ok(frames)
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
    let sid = server_id.clone();
    let db = state.db.clone();

    let handle = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = cancel_child.cancelled() => break,
                msg = stream.message() => {
                    match msg {
                        Ok(Some(frame)) => {
                            let ts_ms = if frame.timestamp_unix_ms > 0 {
                                frame.timestamp_unix_ms
                            } else {
                                chrono::Utc::now().timestamp_millis()
                            };
                            let mapped = map_container_stats(frame);
                            if channel.send(mapped.clone()).is_err() {
                                break;
                            }
                            let recorded_at_ms = chrono::Utc::now().timestamp_millis();
                            let cutoff_ms = recorded_at_ms.saturating_sub(HOST_METRICS_RETENTION_MS);
                            let _ = db
                                .insert_container_stat_and_prune(
                                    &sid,
                                    &mapped,
                                    ts_ms,
                                    recorded_at_ms,
                                    cutoff_ms,
                                )
                                .await;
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
