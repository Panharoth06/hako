use crate::core::state::AppState;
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
}

pub async fn merge_and_save_preferences(
    state: &AppState,
    patch: PartialUserPreferences,
) -> AppResult<UserPreferences> {
    let mut prefs = state.db.get_preferences().await?;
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
    state.db.set_preferences(&prefs).await?;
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
                ..Default::default()
            },
        )
        .await
        .expect("merge_and_save_preferences");

        assert_eq!(updated.theme, "dark");
        assert_eq!(updated.log_tail_cap, 5000);
        assert_eq!(updated.metrics_interval_seconds, 2);
        assert!(state
            .db
            .list_pinned_certificates()
            .await
            .expect("certs")
            .is_empty());
    }
}
