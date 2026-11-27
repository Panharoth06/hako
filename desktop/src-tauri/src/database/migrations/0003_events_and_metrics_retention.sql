ALTER TABLE host_metrics_history
    ADD COLUMN recorded_at_ms INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_host_metrics_history_server_recorded
    ON host_metrics_history(server_id, recorded_at_ms ASC);

CREATE TABLE IF NOT EXISTS docker_events_history (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    server_name TEXT NOT NULL,
    event_type TEXT NOT NULL,
    action TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    recorded_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_docker_events_history_recorded
    ON docker_events_history(recorded_at_ms DESC, seq DESC);

CREATE INDEX IF NOT EXISTS idx_docker_events_history_server_recorded
    ON docker_events_history(server_id, recorded_at_ms DESC, seq DESC);
