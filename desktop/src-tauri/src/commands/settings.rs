use crate::core::state::AppState;
use crate::database::repositories::{retention_ms_from_days, HOST_METRICS_RETENTION_MS};
use crate::models::{AppResult, PinnedCertificate, UserPreferences};
use serde::Deserialize;
use tauri::State;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartialUserPreferences {
    pub theme: Option<String>,
    pub accent: Option<String>,
    pub ui_font_scale: Option<u32>,
    pub density: Option<String>,
    pub reduced_motion: Option<bool>,
    pub high_contrast: Option<bool>,
    pub terminal_theme: Option<String>,
    pub metrics_interval_seconds: Option<u32>,
    pub metrics_timeline_minutes: Option<u32>,
    pub log_tail_cap: Option<u32>,
    pub terminal_font_size: Option<u32>,
    pub reconnect_on_startup: Option<bool>,
    pub background_container_stats: Option<bool>,
    pub last_selected_server_id: Option<String>,
    pub last_connected_server_ids: Option<Vec<String>>,
    pub events_retention_days: Option<u32>,
    pub logs_retention_days: Option<u32>,
}

fn normalize_retention_days(days: u32) -> u32 {
    match days {
        1 | 3 | 7 | 14 | 30 => days,
        _ => days.clamp(1, 365),
    }
}

pub async fn merge_and_save_preferences(
    state: &AppState,
    patch: PartialUserPreferences,
) -> AppResult<UserPreferences> {
    let mut prefs = state.db.get_preferences().await?;
    let mut retention_changed = false;
    if let Some(v) = patch.theme {
        prefs.theme = v;
    }
    if let Some(v) = patch.accent {
        prefs.accent = v;
    }
    if let Some(v) = patch.ui_font_scale {
        prefs.ui_font_scale = v;
    }
    if let Some(v) = patch.density {
        prefs.density = v;
    }
    if let Some(v) = patch.reduced_motion {
        prefs.reduced_motion = v;
    }
    if let Some(v) = patch.high_contrast {
        prefs.high_contrast = v;
    }
    if let Some(v) = patch.terminal_theme {
        prefs.terminal_theme = v;
    }
    if let Some(v) = patch.metrics_interval_seconds {
        prefs.metrics_interval_seconds = v.max(1);
    }
    if let Some(v) = patch.metrics_timeline_minutes {
        prefs.metrics_timeline_minutes = v;
    }
    if let Some(v) = patch.log_tail_cap {
        prefs.log_tail_cap = v.clamp(50, 20_000);
    }
    if let Some(v) = patch.terminal_font_size {
        prefs.terminal_font_size = v.clamp(10, 24);
    }
    if let Some(v) = patch.reconnect_on_startup {
        prefs.reconnect_on_startup = v;
    }
    if let Some(v) = patch.background_container_stats {
        prefs.background_container_stats = v;
    }
    if let Some(v) = patch.last_selected_server_id {
        let trimmed = v.trim().to_string();
        prefs.last_selected_server_id = if trimmed.is_empty() { None } else { Some(trimmed) };
    }
    if let Some(ids) = patch.last_connected_server_ids {
        let mut deduped = Vec::with_capacity(ids.len());
        for id in ids {
            let trimmed = id.trim().to_string();
            if !trimmed.is_empty() && !deduped.contains(&trimmed) {
                deduped.push(trimmed);
            }
        }
        prefs.last_connected_server_ids = deduped;
    }
    if let Some(v) = patch.events_retention_days {
        prefs.events_retention_days = normalize_retention_days(v);
        retention_changed = true;
    }
    if let Some(v) = patch.logs_retention_days {
        prefs.logs_retention_days = normalize_retention_days(v);
        retention_changed = true;
    }
    state.db.set_preferences(&prefs).await?;

    if retention_changed {
        let now_ms = chrono::Utc::now().timestamp_millis();
        let events_ms = retention_ms_from_days(prefs.events_retention_days);
        let logs_ms = retention_ms_from_days(prefs.logs_retention_days);
        let _ = state
            .db
            .prune_expired_history(
                now_ms.saturating_sub(events_ms),
                now_ms.saturating_sub(logs_ms),
                now_ms.saturating_sub(HOST_METRICS_RETENTION_MS),
            )
            .await;
    }
    Ok(prefs)
}

#[tauri::command]
pub async fn preferences_get(state: State<'_, AppState>) -> AppResult<UserPreferences> {
    Ok(state.db.get_preferences().await?)
}

#[tauri::command]
pub async fn preferences_set(
    state: State<'_, AppState>,
    prefs: PartialUserPreferences,
) -> AppResult<UserPreferences> {
    merge_and_save_preferences(&state, prefs).await
}

#[tauri::command]
pub async fn certificates_list(state: State<'_, AppState>) -> AppResult<Vec<PinnedCertificate>> {
    Ok(state.db.list_pinned_certificates().await?)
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
    async fn updates_partial_preferences_and_lists_certificates() {
        let dir = tempdir().expect("tempdir");
        let pool = init_pool(&dir.path().join("prefs.sqlite"))
            .await
            .expect("init_pool");
        let state = AppState::new(
            Database::new(pool),
            Arc::new(MemoryCredentialStore::default()),
            None,
        );

        let updated = merge_and_save_preferences(
            &state,
            PartialUserPreferences {
                theme: Some("dark".to_string()),
                log_tail_cap: Some(5000),
                reconnect_on_startup: Some(false),
                last_selected_server_id: Some("srv-1".to_string()),
                last_connected_server_ids: Some(vec![
                    "srv-1".to_string(),
                    "srv-2".to_string(),
                    "srv-1".to_string(),
                ]),
                events_retention_days: Some(14),
                logs_retention_days: Some(30),
                ..Default::default()
            },
        )
        .await
        .expect("merge_and_save_preferences");

        assert_eq!(updated.theme, "dark");
        assert_eq!(updated.metrics_timeline_minutes, 1);
        assert_eq!(updated.log_tail_cap, 5000);
        assert_eq!(updated.metrics_interval_seconds, 2);
        assert!(!updated.reconnect_on_startup);
        assert_eq!(updated.last_selected_server_id.as_deref(), Some("srv-1"));
        assert_eq!(updated.last_connected_server_ids, vec!["srv-1", "srv-2"]);
        assert_eq!(updated.events_retention_days, 14);
        assert_eq!(updated.logs_retention_days, 30);
        assert!(state
            .db
            .list_pinned_certificates()
            .await
            .expect("certs")
            .is_empty());
    }
}
