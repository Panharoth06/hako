use crate::core::state::AppState;
use crate::models::{AppError, AppResult, StorageSummary};
use tauri::State;

#[tauri::command]
pub async fn storage_summary(state: State<'_, AppState>) -> AppResult<StorageSummary> {
    let summary = state
        .db
        .get_storage_summary(state.db_path.as_deref(), state.cache_dir.as_deref())
        .await?;
    Ok(summary)
}

#[tauri::command]
pub async fn storage_clear_cache(state: State<'_, AppState>) -> AppResult<StorageSummary> {
    state
        .db
        .clear_telemetry_cache(state.db_path.as_deref(), state.cache_dir.as_deref())
        .await?;
    let summary = state
        .db
        .get_storage_summary(state.db_path.as_deref(), state.cache_dir.as_deref())
        .await?;
    Ok(summary)
}

#[tauri::command]
pub async fn storage_clear_history(
    state: State<'_, AppState>,
    scope: String,
) -> AppResult<StorageSummary> {
    if !matches!(scope.as_str(), "events" | "logs" | "all") {
        return Err(AppError::invalid_request(
            "scope must be 'events', 'logs', or 'all'",
        ));
    }
    state.db.clear_stored_history(&scope).await?;
    let summary = state
        .db
        .get_storage_summary(state.db_path.as_deref(), state.cache_dir.as_deref())
        .await?;
    Ok(summary)
}
