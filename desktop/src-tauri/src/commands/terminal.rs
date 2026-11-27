use crate::core::state::AppState;
use crate::models::error::new_request_meta;
use crate::models::{AppError, AppResult, TerminalConfig, TerminalDimensions, TerminalStreamEvent};
use crate::proto::dockview::v1::terminal_client_message::Payload as ClientPayload;
use crate::proto::dockview::v1::terminal_server_message::Payload as ServerPayload;
use crate::proto::dockview::v1::terminal_service_client::TerminalServiceClient;
use crate::proto::dockview::v1::{TerminalClientMessage, TerminalOpenRequest};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::State;
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;
use tokio_util::sync::CancellationToken;

const TERMINAL_COALESCE_WINDOW: Duration = Duration::from_millis(16);
const TERMINAL_COALESCE_MAX_BYTES: usize = 16 * 1024;

#[tauri::command]
pub async fn terminal_open(
    state: State<'_, AppState>,
    config: TerminalConfig,
    channel: Channel<TerminalStreamEvent>,
) -> AppResult<String> {
    if config.container_id.trim().is_empty() {
        return Err(AppError::invalid_request("containerId is required"));
    }

    let grpc_channel = state.supervisors.get_channel(&config.server_id).await?;
    let mut client = TerminalServiceClient::new(grpc_channel);

    let (outbound_tx, outbound_rx) = mpsc::channel::<TerminalClientMessage>(64);
    outbound_tx
        .send(TerminalClientMessage {
            payload: Some(ClientPayload::Open(TerminalOpenRequest {
                meta: new_request_meta(),
                container_id: config.container_id,
                command: config
                    .command
                    .filter(|c| !c.is_empty())
                    .unwrap_or_else(|| vec!["/bin/sh".to_string()]),
                user: config.user.unwrap_or_default(),
                cols: config.cols.max(20),
                rows: config.rows.max(5),
            })),
        })
        .await
        .map_err(|_| AppError::operation_failed("Failed initializing terminal outbound stream", true))?;

    let mut inbound = client
        .open_terminal(ReceiverStream::new(outbound_rx))
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&config.server_id)))?
        .into_inner();

    let cancel = CancellationToken::new();
    let cancel_child = cancel.clone();
    let server_id = config.server_id.clone();

    let handle = tokio::spawn(async move {
        let mut output_buf: Vec<u8> = Vec::with_capacity(4096);
        let mut flush_tick = tokio::time::interval(TERMINAL_COALESCE_WINDOW);
        flush_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = cancel_child.cancelled() => break,
                _ = flush_tick.tick(), if !output_buf.is_empty() => {
                    let chunk = std::mem::take(&mut output_buf);
                    if channel.send(TerminalStreamEvent::Output { data: chunk }).is_err() {
                        break;
                    }
                }
                msg = inbound.message() => {
                    match msg {
                        Ok(Some(server_msg)) => {
                            match server_msg.payload {
                                Some(ServerPayload::Output(bytes)) => {
                                    output_buf.extend_from_slice(&bytes);
                                    if output_buf.len() >= TERMINAL_COALESCE_MAX_BYTES {
                                        let chunk = std::mem::take(&mut output_buf);
                                        if channel.send(TerminalStreamEvent::Output { data: chunk }).is_err() {
                                            break;
                                        }
                                    }
                                }
                                Some(ServerPayload::Exit(exit)) => {
                                    if !output_buf.is_empty() {
                                        let _ = channel.send(TerminalStreamEvent::Output {
                                            data: std::mem::take(&mut output_buf),
                                        });
                                    }
                                    let _ = channel.send(TerminalStreamEvent::Exit {
                                        exit_code: exit.exit_code,
                                    });
                                }
                                Some(ServerPayload::Error(err)) => {
                                    if !output_buf.is_empty() {
                                        let _ = channel.send(TerminalStreamEvent::Output {
                                            data: std::mem::take(&mut output_buf),
                                        });
                                    }
                                    let _ = channel.send(TerminalStreamEvent::Error {
                                        error: AppError::new(
                                            AppError::from_proto_code(err.code),
                                            err.message,
                                            false,
                                        )
                                        .with_server(&server_id),
                                    });
                                    break;
                                }
                                Some(ServerPayload::Closed(_)) => {
                                    if !output_buf.is_empty() {
                                        let _ = channel.send(TerminalStreamEvent::Output {
                                            data: std::mem::take(&mut output_buf),
                                        });
                                    }
                                    let _ = channel.send(TerminalStreamEvent::Closed);
                                    break;
                                }
                                None => {}
                            }
                        }
                        Ok(None) => {
                            if !output_buf.is_empty() {
                                let _ = channel.send(TerminalStreamEvent::Output {
                                    data: std::mem::take(&mut output_buf),
                                });
                            }
                            let _ = channel.send(TerminalStreamEvent::Closed);
                            break;
                        }
                        Err(status) => {
                            let _ = channel.send(TerminalStreamEvent::Error {
                                error: AppError::from_tonic(status, Some(&server_id)),
                            });
                            break;
                        }
                    }
                }
            }
        }
    });

    Ok(state
        .sessions
        .register(&config.server_id, outbound_tx, cancel, handle))
}

#[tauri::command]
pub async fn terminal_write(
    state: State<'_, AppState>,
    session_id: String,
    data: Vec<u8>,
) -> AppResult<()> {
    state.sessions.send_input(&session_id, data).await
}

#[tauri::command]
pub async fn terminal_resize(
    state: State<'_, AppState>,
    session_id: String,
    dimensions: TerminalDimensions,
) -> AppResult<()> {
    state
        .sessions
        .resize(&session_id, dimensions.cols.max(1), dimensions.rows.max(1))
        .await
}

#[tauri::command]
pub async fn terminal_close(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    state.sessions.close(&session_id).await;
    Ok(())
}
