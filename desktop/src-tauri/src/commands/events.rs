use crate::core::state::AppState;
use crate::database::repositories::{retention_ms_from_days, DEFAULT_RETENTION_DAYS};
use crate::grpc::client::map_docker_event;
use crate::models::error::new_request_meta;
use crate::models::{AppError, AppResult, DockerEvent};
use crate::proto::hako::v1::system_service_client::SystemServiceClient;
use crate::proto::hako::v1::DockerEventsRequest;
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;

#[tauri::command]
pub async fn docker_events_history(
    state: State<'_, AppState>,
    server_id: Option<String>,
) -> AppResult<Vec<DockerEvent>> {
    let retention_days = state
        .db
        .get_preferences()
        .await
        .map(|p| p.events_retention_days)
        .unwrap_or(DEFAULT_RETENTION_DAYS);
    let retention_ms = retention_ms_from_days(retention_days);
    let cutoff_ms = chrono::Utc::now().timestamp_millis() - retention_ms;
    let events = state
        .db
        .list_docker_events_history(server_id.as_deref(), cutoff_ms, 50)
        .await?;
    Ok(events)
}

#[tauri::command]
pub async fn docker_events_start(
    state: State<'_, AppState>,
    server_id: String,
    channel: Channel<DockerEvent>,
) -> AppResult<String> {
    let server_name = state
        .db
        .get_server(&server_id)
        .await
        .ok()
        .flatten()
        .map(|s| s.name)
        .unwrap_or_else(|| server_id.clone());

    let grpc_channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = SystemServiceClient::new(grpc_channel);

    let mut stream = client
        .stream_docker_events(DockerEventsRequest {
            meta: new_request_meta(),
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
                        Ok(Some(ev)) => {
                            let mapped = map_docker_event(&sid, &server_name, ev);
                            if channel.send(mapped.clone()).is_err() {
                                break;
                            }
                            let retention_days = db
                                .get_preferences()
                                .await
                                .map(|p| p.events_retention_days)
                                .unwrap_or(DEFAULT_RETENTION_DAYS);
                            let retention_ms = retention_ms_from_days(retention_days);
                            let recorded_at_ms = chrono::Utc::now().timestamp_millis();
                            let cutoff_ms = recorded_at_ms.saturating_sub(retention_ms);
                            let _ = db
                                .insert_docker_event_and_prune(&mapped, recorded_at_ms, cutoff_ms)
                                .await;
                        }
                        Ok(None) | Err(_) => break,
                    }
                }
            }
        }
    });

    Ok(state.streams.register(&server_id, "events", cancel, handle))
}

#[tauri::command]
pub async fn docker_events_stop(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    state.streams.stop(&session_id);
    Ok(())
}
