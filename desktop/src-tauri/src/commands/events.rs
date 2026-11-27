use crate::core::state::AppState;
use crate::grpc::client::map_docker_event;
use crate::models::error::new_request_meta;
use crate::models::{AppError, AppResult, DockerEvent};
use crate::proto::dockview::v1::system_service_client::SystemServiceClient;
use crate::proto::dockview::v1::DockerEventsRequest;
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;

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

    let handle = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = cancel_child.cancelled() => break,
                msg = stream.message() => {
                    match msg {
                        Ok(Some(ev)) => {
                            if channel.send(map_docker_event(&sid, &server_name, ev)).is_err() {
                                break;
                            }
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
