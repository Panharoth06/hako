use crate::core::state::AppState;
use crate::database::repositories::{retention_ms_from_days, Database, DEFAULT_RETENTION_DAYS};
use crate::models::error::new_request_meta;
use crate::models::{unix_ms_to_rfc3339, AppError, AppResult, ContainerLogBatch, ContainerLogEntry, LogRequest};
use crate::proto::hako::v1::container_service_client::ContainerServiceClient;
use crate::proto::hako::v1::{ContainerLogsRequest, LogStreamType};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;

const LOG_COALESCE_WINDOW: Duration = Duration::from_millis(20);
const LOG_COALESCE_MAX_ENTRIES: usize = 64;

fn map_log_stream(raw: i32) -> String {
    match LogStreamType::try_from(raw).unwrap_or(LogStreamType::LogStreamStdout) {
        LogStreamType::LogStreamStderr => "stderr".to_string(),
        _ => "stdout".to_string(),
    }
}

async fn persist_log_batch(
    db: &Database,
    server_id: &str,
    container_id: &str,
    entries: &[ContainerLogEntry],
) {
    if entries.is_empty() {
        return;
    }
    let retention_days = db
        .get_preferences()
        .await
        .map(|p| p.logs_retention_days)
        .unwrap_or(DEFAULT_RETENTION_DAYS);
    let recorded_at_ms = chrono::Utc::now().timestamp_millis();
    let cutoff_ms = recorded_at_ms.saturating_sub(retention_ms_from_days(retention_days));
    let _ = db
        .insert_container_logs_and_prune(server_id, container_id, entries, recorded_at_ms, cutoff_ms)
        .await;
}

#[tauri::command]
pub async fn logs_history(
    state: State<'_, AppState>,
    server_id: String,
    container_id: String,
    limit: Option<u32>,
) -> AppResult<Vec<ContainerLogEntry>> {
    if server_id.trim().is_empty() || container_id.trim().is_empty() {
        return Ok(Vec::new());
    }
    let retention_days = state
        .db
        .get_preferences()
        .await
        .map(|p| p.logs_retention_days)
        .unwrap_or(DEFAULT_RETENTION_DAYS);
    let cutoff_ms = chrono::Utc::now().timestamp_millis() - retention_ms_from_days(retention_days);
    let entries = state
        .db
        .list_container_logs_history(
            &server_id,
            &container_id,
            cutoff_ms,
            i64::from(limit.unwrap_or(2000)),
        )
        .await?;
    Ok(entries)
}

#[tauri::command]
pub async fn logs_start(
    state: State<'_, AppState>,
    request: LogRequest,
    channel: Channel<ContainerLogBatch>,
) -> AppResult<String> {
    if request.container_id.trim().is_empty() {
        return Err(AppError::invalid_request("containerId is required"));
    }

    let grpc_channel = state.supervisors.get_channel(&request.server_id).await?;
    let mut client = ContainerServiceClient::new(grpc_channel);

    let mut stream = client
        .stream_container_logs(ContainerLogsRequest {
            meta: new_request_meta(),
            container_id: request.container_id.clone(),
            tail: request.tail.unwrap_or(200),
            follow: request.follow.unwrap_or(true),
            timestamps: request.timestamps.unwrap_or(true),
            since_unix_s: 0,
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&request.server_id)))?
        .into_inner();

    let session_id = format!("logs-{}", uuid::Uuid::new_v4());
    let sid_clone = session_id.clone();
    let cancel = CancellationToken::new();
    let cancel_child = cancel.clone();
    let db = state.db.clone();
    let server_id = request.server_id.clone();
    let container_id = request.container_id.clone();

    let handle = tokio::spawn(async move {
        let mut pending_entries: Vec<ContainerLogEntry> = Vec::new();
        let mut pending_dropped: u64 = 0;
        let mut flush_tick = tokio::time::interval(LOG_COALESCE_WINDOW);
        flush_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = cancel_child.cancelled() => break,
                _ = flush_tick.tick(), if !pending_entries.is_empty() || pending_dropped > 0 => {
                    let entries = std::mem::take(&mut pending_entries);
                    let batch = ContainerLogBatch {
                        session_id: sid_clone.clone(),
                        entries: entries.clone(),
                        dropped_count: std::mem::take(&mut pending_dropped),
                    };
                    if channel.send(batch).is_err() {
                        break;
                    }
                    persist_log_batch(&db, &server_id, &container_id, &entries).await;
                }
                msg = stream.message() => {
                    match msg {
                        Ok(Some(batch)) => {
                            pending_dropped = pending_dropped.saturating_add(batch.dropped_count);
                            for e in batch.entries {
                                pending_entries.push(ContainerLogEntry {
                                    timestamp: unix_ms_to_rfc3339(e.timestamp_unix_ms),
                                    stream: map_log_stream(e.stream),
                                    message: e.message,
                                });
                            }
                            if pending_entries.len() >= LOG_COALESCE_MAX_ENTRIES {
                                let entries = std::mem::take(&mut pending_entries);
                                let out = ContainerLogBatch {
                                    session_id: sid_clone.clone(),
                                    entries: entries.clone(),
                                    dropped_count: std::mem::take(&mut pending_dropped),
                                };
                                if channel.send(out).is_err() {
                                    break;
                                }
                                persist_log_batch(&db, &server_id, &container_id, &entries).await;
                            }
                        }
                        Ok(None) => {
                            if !pending_entries.is_empty() || pending_dropped > 0 {
                                let entries = std::mem::take(&mut pending_entries);
                                let _ = channel.send(ContainerLogBatch {
                                    session_id: sid_clone.clone(),
                                    entries: entries.clone(),
                                    dropped_count: std::mem::take(&mut pending_dropped),
                                });
                                persist_log_batch(&db, &server_id, &container_id, &entries).await;
                            }
                            break;
                        }
                        Err(_) => break,
                    }
                }
            }
        }
    });

    state
        .streams
        .register_with_id(session_id.clone(), &request.server_id, cancel, handle);
    Ok(session_id)
}

#[tauri::command]
pub async fn logs_stop(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    state.streams.stop(&session_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_log_stream_types() {
        assert_eq!(map_log_stream(LogStreamType::LogStreamStdout as i32), "stdout");
        assert_eq!(map_log_stream(LogStreamType::LogStreamStderr as i32), "stderr");
        assert_eq!(map_log_stream(LogStreamType::LogStreamUnspecified as i32), "stdout");
    }
}
