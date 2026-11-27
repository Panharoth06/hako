use crate::models::{AppError, AppErrorCode, AppResult};
use crate::proto::dockview::v1::{
    terminal_client_message::Payload as ClientPayload, TerminalClientMessage, TerminalClose,
    TerminalInput, TerminalResize,
};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

struct TerminalSessionEntry {
    server_id: String,
    outbound_tx: mpsc::Sender<TerminalClientMessage>,
    cancel: CancellationToken,
    handle: JoinHandle<()>,
}

#[derive(Clone, Default)]
pub struct SessionManager {
    sessions: Arc<Mutex<HashMap<String, TerminalSessionEntry>>>,
}

impl SessionManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(
        &self,
        server_id: &str,
        outbound_tx: mpsc::Sender<TerminalClientMessage>,
        cancel: CancellationToken,
        handle: JoinHandle<()>,
    ) -> String {
        let session_id = format!("term-{}", uuid::Uuid::new_v4());
        if let Ok(mut guard) = self.sessions.lock() {
            guard.insert(
                session_id.clone(),
                TerminalSessionEntry {
                    server_id: server_id.to_string(),
                    outbound_tx,
                    cancel,
                    handle,
                },
            );
        }
        session_id
    }

    pub async fn send_input(&self, session_id: &str, data: Vec<u8>) -> AppResult<()> {
        let tx = self.get_sender(session_id)?;
        tx.send(TerminalClientMessage {
            payload: Some(ClientPayload::Input(TerminalInput { data })),
        })
        .await
        .map_err(|_| {
            AppError::new(
                AppErrorCode::StreamInterrupted,
                "Terminal session is no longer active",
                false,
            )
        })
    }

    pub async fn resize(&self, session_id: &str, cols: u32, rows: u32) -> AppResult<()> {
        let tx = self.get_sender(session_id)?;
        tx.send(TerminalClientMessage {
            payload: Some(ClientPayload::Resize(TerminalResize { cols, rows })),
        })
        .await
        .map_err(|_| {
            AppError::new(
                AppErrorCode::StreamInterrupted,
                "Terminal session is no longer active",
                false,
            )
        })
    }

    pub async fn close(&self, session_id: &str) {
        let entry = self
            .sessions
            .lock()
            .ok()
            .and_then(|mut g| g.remove(session_id));

        if let Some(entry) = entry {
            let _ = entry
                .outbound_tx
                .send(TerminalClientMessage {
                    payload: Some(ClientPayload::Close(TerminalClose {})),
                })
                .await;
            entry.cancel.cancel();
            entry.handle.abort();
        }
    }

    pub fn close_for_server(&self, server_id: &str) {
        let entries: Vec<TerminalSessionEntry> = if let Ok(mut guard) = self.sessions.lock() {
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, e)| e.server_id == server_id)
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| guard.remove(&k)).collect()
        } else {
            Vec::new()
        };

        for entry in entries {
            entry.cancel.cancel();
            entry.handle.abort();
        }
    }

    fn get_sender(&self, session_id: &str) -> AppResult<mpsc::Sender<TerminalClientMessage>> {
        let guard = self.sessions.lock().map_err(|_| {
            AppError::operation_failed("Terminal session registry lock poisoned", false)
        })?;
        guard
            .get(session_id)
            .map(|e| e.outbound_tx.clone())
            .ok_or_else(|| {
                AppError::new(
                    AppErrorCode::ResourceNotFound,
                    format!("Terminal session '{session_id}' not found"),
                    false,
                )
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn routes_input_resize_and_close_messages() {
        let mgr = SessionManager::new();
        let (tx, mut rx) = mpsc::channel(8);
        let cancel = CancellationToken::new();
        let c2 = cancel.clone();
        let handle = tokio::spawn(async move {
            c2.cancelled().await;
        });

        let sid = mgr.register("srv-1", tx, cancel, handle);
        mgr.send_input(&sid, b"ls\n".to_vec())
            .await
            .expect("send_input");
        mgr.resize(&sid, 120, 40).await.expect("resize");
        mgr.close(&sid).await;

        assert!(matches!(
            rx.recv().await.and_then(|m| m.payload),
            Some(ClientPayload::Input(_))
        ));
        assert!(matches!(
            rx.recv().await.and_then(|m| m.payload),
            Some(ClientPayload::Resize(_))
        ));
        assert!(matches!(
            rx.recv().await.and_then(|m| m.payload),
            Some(ClientPayload::Close(_))
        ));
    }
}
