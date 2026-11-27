pub mod commands;
pub mod core;
pub mod database;
pub mod grpc;
pub mod models;
pub mod security;
pub mod ssh;

pub mod proto {
    pub mod hako {
        pub mod v1 {
            #![allow(clippy::result_large_err)]
            tonic::include_proto!("hako.v1");
        }
    }
}

use crate::core::state::AppState;
use crate::database::init_pool;
use crate::database::repositories::{
    retention_ms_from_days, Database, DEFAULT_RETENTION_DAYS, HOST_METRICS_RETENTION_MS,
};
use crate::security::credentials::OsKeyringStore;
use std::sync::Arc;
use tauri::Manager;

pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            let db_path = app_data_dir.join("hako.sqlite");
            let legacy_db_path = app_data_dir.join("dockview.sqlite");
            if !db_path.exists() && legacy_db_path.exists() {
                let _ = std::fs::create_dir_all(&app_data_dir);
                for suffix in ["", "-wal", "-shm"] {
                    let src = app_data_dir.join(format!("dockview.sqlite{suffix}"));
                    let dst = app_data_dir.join(format!("hako.sqlite{suffix}"));
                    if src.exists() && std::fs::rename(&src, &dst).is_err() {
                        let _ = std::fs::copy(&src, &dst);
                    }
                }
            }
            let pool = tauri::async_runtime::block_on(init_pool(&db_path))
                .map_err(|e| std::io::Error::other(e.to_string()))?;

            let db = Database::new(pool);
            let cache_dir = app.path().app_cache_dir().ok();
            let resource_dir = app.path().resource_dir().ok();

            let db_for_prune = db.clone();
            tauri::async_runtime::spawn(async move {
                let prefs = db_for_prune.get_preferences().await.unwrap_or_default();
                let now_ms = chrono::Utc::now().timestamp_millis();
                let events_ms = retention_ms_from_days(prefs.events_retention_days.max(1));
                let logs_ms = retention_ms_from_days(prefs.logs_retention_days.max(1));
                let _ = db_for_prune
                    .prune_expired_history(
                        now_ms.saturating_sub(events_ms),
                        now_ms.saturating_sub(logs_ms),
                        now_ms.saturating_sub(HOST_METRICS_RETENTION_MS),
                    )
                    .await;
                let _ = DEFAULT_RETENTION_DAYS;
            });

            let state = AppState::new(
                db,
                Arc::new(OsKeyringStore),
                resource_dir,
            )
            .with_storage_paths(db_path, cache_dir)
            .with_app_handle(app.handle().clone());
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Server & SSH discovery
            commands::servers::ssh_hosts_discover,
            commands::servers::server_add_ssh,
            commands::servers::server_enroll,
            commands::servers::server_add,
            commands::servers::server_remove,
            commands::servers::server_connect,
            commands::servers::server_disconnect,
            commands::servers::server_list,
            commands::servers::server_health,
            commands::servers::server_info,
            // Containers
            commands::containers::container_list,
            commands::containers::container_inspect,
            commands::containers::container_start,
            commands::containers::container_stop,
            commands::containers::container_restart,
            commands::containers::container_pause,
            commands::containers::container_unpause,
            commands::containers::container_remove,
            // Metrics & Stats streams
            commands::metrics::host_metrics_history,
            commands::metrics::host_metrics_sample,
            commands::metrics::host_metrics_start,
            commands::metrics::host_metrics_stop,
            commands::metrics::container_stats_history,
            commands::metrics::container_stats_start,
            commands::metrics::container_stats_stop,
            // Logs & Terminal streams
            commands::logs::logs_history,
            commands::logs::logs_start,
            commands::logs::logs_stop,
            commands::terminal::terminal_open,
            commands::terminal::terminal_write,
            commands::terminal::terminal_resize,
            commands::terminal::terminal_close,
            // Preferences, Storage & Certificates
            commands::settings::preferences_get,
            commands::settings::preferences_set,
            commands::settings::certificates_list,
            commands::storage::storage_summary,
            commands::storage::storage_clear_cache,
            commands::storage::storage_clear_history,
            // Images, Volumes, Networks & Docker Events (Milestone 2)
            commands::images::image_list,
            commands::images::image_inspect,
            commands::images::image_pull,
            commands::images::image_pull_cancel,
            commands::images::image_tag,
            commands::images::image_remove,
            commands::images::image_prune,
            commands::volumes::volume_list,
            commands::volumes::volume_inspect,
            commands::volumes::volume_create,
            commands::volumes::volume_remove,
            commands::volumes::volume_prune,
            commands::networks::network_list,
            commands::networks::network_inspect,
            commands::networks::network_create,
            commands::networks::network_remove,
            commands::networks::network_connect,
            commands::networks::network_disconnect,
            commands::events::docker_events_history,
            commands::events::docker_events_start,
            commands::events::docker_events_stop,
        ])
        .run(tauri::generate_context!())
        .expect("error while running hako desktop application");
}
