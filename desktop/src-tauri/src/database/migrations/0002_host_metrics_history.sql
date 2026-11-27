CREATE TABLE IF NOT EXISTS host_metrics_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    timestamp_unix_ms INTEGER NOT NULL,
    timestamp TEXT NOT NULL,
    cpu_percent REAL NOT NULL,
    load_avg1 REAL NOT NULL,
    load_avg5 REAL NOT NULL,
    load_avg15 REAL NOT NULL,
    memory_used_bytes INTEGER NOT NULL,
    memory_total_bytes INTEGER NOT NULL,
    swap_used_bytes INTEGER NOT NULL,
    swap_total_bytes INTEGER NOT NULL,
    disk_used_bytes INTEGER NOT NULL,
    disk_total_bytes INTEGER NOT NULL,
    network_rx_bytes_per_sec REAL NOT NULL,
    network_tx_bytes_per_sec REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_host_metrics_history_server_ts
    ON host_metrics_history(server_id, timestamp_unix_ms ASC);
