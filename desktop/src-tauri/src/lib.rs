pub mod commands;
pub mod core;
pub mod database;
pub mod grpc;
pub mod models;
pub mod security;
pub mod ssh;

pub mod proto {
    pub mod dockview {
        pub mod v1 {
            #![allow(clippy::result_large_err)]
            tonic::include_proto!("dockview.v1");
        }
    }
}

use crate::core::state::AppState;
use crate::database::init_pool;
use crate::database::repositories::Database;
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
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            let db_path = app_data_dir.join("dockview.sqlite");
            let pool = tauri::async_runtime::block_on(init_pool(&db_path))
                .map_err(|e| std::io::Error::other(e.to_string()))?;

            let resource_dir = app.path().resource_dir().ok();
            let state = AppState::new(
                Database::new(pool),
                Arc::new(OsKeyringStore),
                resource_dir,
            )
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
            commands::metrics::host_metrics_start,
            commands::metrics::host_metrics_stop,
            commands::metrics::container_stats_start,
            commands::metrics::container_stats_stop,
            // Logs & Terminal streams
            commands::logs::logs_start,
            commands::logs::logs_stop,
            commands::terminal::terminal_open,
            commands::terminal::terminal_write,
            commands::terminal::terminal_resize,
            commands::terminal::terminal_close,
            // Preferences & Certificates
            commands::settings::preferences_get,
            commands::settings::preferences_set,
            commands::settings::certificates_list,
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
            commands::events::docker_events_start,
            commands::events::docker_events_stop,
        ])
        .run(tauri::generate_context!())
        .expect("error while running dockview desktop application");
}
