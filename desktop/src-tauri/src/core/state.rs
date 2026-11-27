use crate::core::connection_supervisor::SupervisorRegistry;
use crate::core::session_manager::SessionManager;
use crate::core::stream_manager::StreamManager;
use crate::database::repositories::Database;
use crate::security::credentials::CredentialStore;
use std::path::PathBuf;
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
    pub db: Database,
    pub credentials: Arc<dyn CredentialStore>,
    pub resource_dir: Option<PathBuf>,
    pub db_path: Option<PathBuf>,
    pub cache_dir: Option<PathBuf>,
    pub supervisors: SupervisorRegistry,
    pub streams: StreamManager,
    pub sessions: SessionManager,
}

impl AppState {
    pub fn new(
        db: Database,
        credentials: Arc<dyn CredentialStore>,
        resource_dir: Option<PathBuf>,
    ) -> Self {
        let streams = StreamManager::new();
        let sessions = SessionManager::new();
        let supervisors = SupervisorRegistry::new(
            db.clone(),
            credentials.clone(),
            resource_dir.clone(),
            streams.clone(),
            sessions.clone(),
            None,
        );
        Self {
            db,
            credentials,
            resource_dir,
            db_path: None,
            cache_dir: None,
            supervisors,
            streams,
            sessions,
        }
    }

    pub fn with_storage_paths(mut self, db_path: PathBuf, cache_dir: Option<PathBuf>) -> Self {
        self.db_path = Some(db_path);
        self.cache_dir = cache_dir;
        self
    }

    pub fn with_app_handle(mut self, app_handle: tauri::AppHandle) -> Self {
        self.supervisors = SupervisorRegistry::new(
            self.db.clone(),
            self.credentials.clone(),
            self.resource_dir.clone(),
            self.streams.clone(),
            self.sessions.clone(),
            Some(app_handle),
        );
        self
    }
}
