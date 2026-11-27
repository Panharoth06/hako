CREATE TABLE IF NOT EXISTS container_stats_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    container_id TEXT NOT NULL,
    timestamp_unix_ms INTEGER NOT NULL,
    recorded_at_ms INTEGER NOT NULL,
    timestamp TEXT NOT NULL,
    cpu_percent REAL NOT NULL,
    memory_used_bytes INTEGER NOT NULL,
    memory_limit_bytes INTEGER NOT NULL,
    network_rx_bytes_per_sec REAL NOT NULL,
    network_tx_bytes_per_sec REAL NOT NULL,
    block_read_bytes_per_sec REAL NOT NULL,
    block_write_bytes_per_sec REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_container_stats_history_lookup
    ON container_stats_history(server_id, container_id, recorded_at_ms ASC);

CREATE TABLE IF NOT EXISTS container_logs_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    container_id TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    stream TEXT NOT NULL,
    message TEXT NOT NULL,
    recorded_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_container_logs_history_lookup
    ON container_logs_history(server_id, container_id, recorded_at_ms ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_container_logs_history_dedupe
    ON container_logs_history(server_id, container_id, timestamp, stream);

CREATE INDEX IF NOT EXISTS idx_container_logs_history_recorded
    ON container_logs_history(recorded_at_ms ASC);

UPDATE preferences
SET value = json_set(value, '$.metricsTimelineMinutes', 1)
WHERE key = 'user_preferences'
  AND json_valid(value)
  AND json_extract(value, '$.metricsTimelineMinutes') = 15;
