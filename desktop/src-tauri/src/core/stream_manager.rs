use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

struct StreamEntry {
    server_id: String,
    cancel: CancellationToken,
    handle: JoinHandle<()>,
}

#[derive(Clone, Default)]
pub struct StreamManager {
    entries: Arc<Mutex<HashMap<String, StreamEntry>>>,
}

impl StreamManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(
        &self,
        server_id: &str,
        prefix: &str,
        cancel: CancellationToken,
        handle: JoinHandle<()>,
    ) -> String {
        let session_id = format!("{prefix}-{}", uuid::Uuid::new_v4());
        self.register_with_id(session_id.clone(), server_id, cancel, handle);
        session_id
    }

    pub fn register_with_id(
        &self,
        session_id: String,
        server_id: &str,
        cancel: CancellationToken,
        handle: JoinHandle<()>,
    ) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.insert(
                session_id,
                StreamEntry {
                    server_id: server_id.to_string(),
                    cancel,
                    handle,
                },
            );
        }
    }

    pub fn finish(&self, session_id: &str) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.remove(session_id);
        }
    }

    pub fn stop(&self, session_id: &str) -> bool {
        let removed = self
            .entries
            .lock()
            .ok()
            .and_then(|mut g| g.remove(session_id));
        if let Some(entry) = removed {
            entry.cancel.cancel();
            entry.handle.abort();
            true
        } else {
            false
        }
    }

    pub fn stop_for_server(&self, server_id: &str) {
        let to_stop: Vec<StreamEntry> = if let Ok(mut guard) = self.entries.lock() {
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, e)| e.server_id == server_id)
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| guard.remove(&k)).collect()
        } else {
            Vec::new()
        };

        for entry in to_stop {
            entry.cancel.cancel();
            entry.handle.abort();
        }
    }

    pub fn active_count(&self) -> usize {
        self.entries.lock().map(|g| g.len()).unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn registers_and_stops_streams_by_session_and_server() {
        let mgr = StreamManager::new();
        let c1 = CancellationToken::new();
        let c1_clone = c1.clone();
        let h1 = tokio::spawn(async move {
            c1_clone.cancelled().await;
        });

        let c2 = CancellationToken::new();
        let c2_clone = c2.clone();
        let h2 = tokio::spawn(async move {
            c2_clone.cancelled().await;
        });

        let id1 = mgr.register("srv-1", "logs", c1, h1);
        let id2 = mgr.register("srv-1", "metrics", c2, h2);
        assert_eq!(mgr.active_count(), 2);

        assert!(mgr.stop(&id1));
        assert_eq!(mgr.active_count(), 1);
        assert!(!mgr.stop(&id1));

        mgr.stop_for_server("srv-1");
        assert_eq!(mgr.active_count(), 0);
        let _ = id2;
    }
}
