use crate::core::state::AppState;
use crate::grpc::client::{map_image_pull_progress, map_image_summary};
use crate::models::error::new_request_meta;
use crate::models::{AppError, AppResult, DockerImage, ImagePruneResult, ImagePullProgress};
use crate::proto::dockview::v1::image_service_client::ImageServiceClient;
use crate::proto::dockview::v1::{
    ImageInspectRequest, ImageListRequest, ImagePruneRequest, ImagePullRequest,
    ImageRemoveRequest, ImageTagRequest,
};
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;

#[tauri::command]
pub async fn image_list(
    state: State<'_, AppState>,
    server_id: String,
) -> AppResult<Vec<DockerImage>> {
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = ImageServiceClient::new(channel);
    let resp = client
        .list_images(ImageListRequest {
            meta: new_request_meta(),
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    Ok(resp.images.into_iter().map(map_image_summary).collect())
}

#[tauri::command]
pub async fn image_inspect(
    state: State<'_, AppState>,
    server_id: String,
    image_id: String,
) -> AppResult<DockerImage> {
    let image_id = validate_non_empty(&image_id, "imageId")?;
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = ImageServiceClient::new(channel);
    let resp = client
        .inspect_image(ImageInspectRequest {
            meta: new_request_meta(),
            image_id,
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    let img = resp
        .image
        .ok_or_else(|| AppError::operation_failed("Empty image inspect response", true))?;
    Ok(map_image_summary(img))
}

#[tauri::command]
pub async fn image_pull(
    state: State<'_, AppState>,
    server_id: String,
    reference: String,
    channel: Channel<ImagePullProgress>,
) -> AppResult<String> {
    let trimmed = validate_non_empty(&reference, "reference")?;

    let grpc_channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = ImageServiceClient::new(grpc_channel);

    let mut stream = client
        .pull_image(ImagePullRequest {
            meta: new_request_meta(),
            reference: trimmed.clone(),
        })
        .await
        .map_err(|s| AppError::from_tonic(s, Some(&server_id)))?
        .into_inner();

    let _ = state
        .db
        .record_audit(&server_id, "image_pull", &trimmed, "started")
        .await;

    let cancel = CancellationToken::new();
    let cancel_child = cancel.clone();
    let sid = server_id.clone();
    let session_id = format!("pull-{}", uuid::Uuid::new_v4());
    let session_id_for_task = session_id.clone();
    let streams = state.streams.clone();

    let handle = tokio::spawn(async move {
        let mut saw_terminal = false;
        loop {
            tokio::select! {
                _ = cancel_child.cancelled() => break,
                msg = stream.message() => {
                    match msg {
                        Ok(Some(frame)) => {
                            let mapped = map_image_pull_progress(&sid, frame);
                            let terminal = mapped.done || mapped.error.is_some();
                            if terminal {
                                saw_terminal = true;
                            }
                            if channel.send(mapped).is_err() || terminal {
                                break;
                            }
                        }
                        Ok(None) => {
                            if !saw_terminal && !cancel_child.is_cancelled() {
                                let app_err = AppError::operation_failed(
                                    "Image pull stream ended unexpectedly",
                                    true,
                                );
                                let _ = channel.send(ImagePullProgress {
                                    status: app_err.message.clone(),
                                    id: None,
                                    progress_detail: None,
                                    done: false,
                                    error: Some(app_err),
                                });
                            }
                            break;
                        }
                        Err(status) => {
                            let app_err = AppError::from_tonic(status, Some(&sid));
                            let _ = channel.send(ImagePullProgress {
                                status: app_err.message.clone(),
                                id: None,
                                progress_detail: None,
                                done: false,
                                error: Some(app_err),
                            });
                            break;
                        }
                    }
                }
            }
        }
        streams.finish(&session_id_for_task);
    });

    state
        .streams
        .register_with_id(session_id.clone(), &server_id, cancel, handle);
    Ok(session_id)
}

#[tauri::command]
pub async fn image_pull_cancel(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    cancel_image_pull(&state, &session_id);
    Ok(())
}

fn cancel_image_pull(state: &AppState, session_id: &str) {
    state.streams.stop(session_id);
}

fn validate_non_empty(value: &str, field: &str) -> AppResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::invalid_request(format!("{field} is required")));
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub async fn image_tag(
    state: State<'_, AppState>,
    server_id: String,
    image_id: String,
    repo: String,
    tag: String,
) -> AppResult<()> {
    let image_id = validate_non_empty(&image_id, "imageId")?;
    let repo = validate_non_empty(&repo, "repo")?;
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = ImageServiceClient::new(channel);
    let target = format!("{image_id}->{repo}:{tag}");
    let res = client
        .tag_image(ImageTagRequest {
            meta: new_request_meta(),
            image_id,
            repo,
            tag,
        })
        .await;

    match res {
        Ok(_) => {
            let _ = state
                .db
                .record_audit(&server_id, "image_tag", &target, "ok")
                .await;
            Ok(())
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(&server_id));
            let _ = state
                .db
                .record_audit(&server_id, "image_tag", &target, &err.message)
                .await;
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn image_remove(
    state: State<'_, AppState>,
    server_id: String,
    image_id: String,
    force: Option<bool>,
) -> AppResult<()> {
    let image_id = validate_non_empty(&image_id, "imageId")?;
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = ImageServiceClient::new(channel);
    let res = client
        .remove_image(ImageRemoveRequest {
            meta: new_request_meta(),
            image_id: image_id.clone(),
            force: force.unwrap_or(false),
        })
        .await;

    match res {
        Ok(_) => {
            let _ = state
                .db
                .record_audit(&server_id, "image_remove", &image_id, "ok")
                .await;
            Ok(())
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(&server_id));
            let _ = state
                .db
                .record_audit(&server_id, "image_remove", &image_id, &err.message)
                .await;
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn image_prune(
    state: State<'_, AppState>,
    server_id: String,
    all_unused: bool,
) -> AppResult<ImagePruneResult> {
    let channel = state.supervisors.get_channel(&server_id).await?;
    let mut client = ImageServiceClient::new(channel);
    let res = client
        .prune_images(ImagePruneRequest {
            meta: new_request_meta(),
            all_unused,
        })
        .await;

    match res {
        Ok(resp) => {
            let inner = resp.into_inner();
            let _ = state
                .db
                .record_audit(
                    &server_id,
                    "image_prune",
                    if all_unused { "all_unused" } else { "dangling" },
                    "ok",
                )
                .await;
            Ok(ImagePruneResult {
                deleted_ids: inner.deleted_ids,
                reclaimed_bytes: inner.reclaimed_bytes,
            })
        }
        Err(status) => {
            let err = AppError::from_tonic(status, Some(&server_id));
            let _ = state
                .db
                .record_audit(&server_id, "image_prune", "images", &err.message)
                .await;
            Err(err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::init_pool;
    use crate::database::repositories::Database;
    use crate::security::credentials::MemoryCredentialStore;
    use std::sync::Arc;
    use tempfile::tempdir;

    #[tokio::test]
    async fn validates_image_inputs_and_cancels_pull_session() {
        assert!(validate_non_empty("   ", "reference").is_err());
        assert_eq!(
            validate_non_empty(" redis:7-alpine ", "reference").unwrap(),
            "redis:7-alpine"
        );

        let dir = tempdir().expect("tempdir");
        let pool = init_pool(&dir.path().join("img.sqlite"))
            .await
            .expect("init_pool");
        let state = AppState::new(
            Database::new(pool),
            Arc::new(MemoryCredentialStore::default()),
            None,
        );

        let cancel = CancellationToken::new();
        let child = cancel.clone();
        let handle = tokio::spawn(async move {
            child.cancelled().await;
        });
        let sid = state.streams.register("srv-1", "pull", cancel, handle);
        assert_eq!(state.streams.active_count(), 1);
        cancel_image_pull(&state, &sid);
        assert_eq!(state.streams.active_count(), 0);
    }
}
