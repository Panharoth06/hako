use crate::models::{
    now_utc_rfc3339, unix_ms_to_rfc3339, ContainerLogEntry, ContainerStatsFrame, DockerEvent,
    HostMetricsFrame, PinnedCertificate, Server, ServerInfo, StorageSummary, TransportMode,
    UserPreferences,
};
use sqlx::{Row, SqlitePool};
use std::path::Path;

const PREFERENCES_KEY: &str = "user_preferences";
pub const HOST_METRICS_RETENTION_MS: i64 = 60 * 60 * 1000;
const MAX_HOST_METRICS_HISTORY_ROWS: i64 = 3600;
const MAX_CONTAINER_STATS_HISTORY_ROWS: i64 = 3600;
pub const DEFAULT_RETENTION_DAYS: u32 = 7;
pub const DOCKER_EVENTS_RETENTION_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const MAX_DOCKER_EVENTS_HISTORY_ROWS: i64 = 200;
const MAX_CONTAINER_LOGS_PER_CONTAINER: i64 = 25_000;

pub fn retention_ms_from_days(days: u32) -> i64 {
    i64::from(days.clamp(1, 365)) * 24 * 60 * 60 * 1000
}

fn dir_size_bytes(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0_u64;
    for entry in entries.flatten() {
        let p = entry.path();
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                total = total.saturating_add(meta.len());
            } else if meta.is_dir() {
                total = total.saturating_add(dir_size_bytes(&p));
            }
        }
    }
    total
}

fn sqlite_bundle_bytes(db_path: &Path) -> u64 {
    let mut total = std::fs::metadata(db_path).map(|m| m.len()).unwrap_or(0);
    for suffix in ["-wal", "-shm"] {
        let sidecar_path = format!("{}{}", db_path.display(), suffix);
        total = total.saturating_add(std::fs::metadata(&sidecar_path).map(|m| m.len()).unwrap_or(0));
    }
    total
}

#[derive(Clone)]
pub struct Database {
    pool: SqlitePool,
}

impl Database {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    pub async fn insert_server(&self, server: &Server) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            INSERT INTO servers (
                id, name, transport_mode, host, port,
                ssh_host_alias, ssh_user, certificate_id,
                enabled, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
            "#,
        )
        .bind(&server.id)
        .bind(&server.name)
        .bind(server.transport_mode.as_str())
        .bind(&server.host)
        .bind(i64::from(server.port))
        .bind(&server.ssh_host_alias)
        .bind(&server.ssh_user)
        .bind(&server.certificate_id)
        .bind(if server.enabled { 1_i64 } else { 0_i64 })
        .bind(&server.created_at)
        .bind(&server.updated_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_servers(&self) -> Result<Vec<Server>, sqlx::Error> {
        let rows = sqlx::query(
            r#"
            SELECT id, name, transport_mode, host, port,
                   ssh_host_alias, ssh_user, certificate_id,
                   enabled, created_at, updated_at
            FROM servers
            ORDER BY created_at ASC, name ASC
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        rows.into_iter()
            .map(|row| row_to_server(&row))
            .collect()
    }

    pub async fn get_server(&self, server_id: &str) -> Result<Option<Server>, sqlx::Error> {
        let row = sqlx::query(
            r#"
            SELECT id, name, transport_mode, host, port,
                   ssh_host_alias, ssh_user, certificate_id,
                   enabled, created_at, updated_at
            FROM servers
            WHERE id = ?1
            "#,
        )
        .bind(server_id)
        .fetch_optional(&self.pool)
        .await?;

        match row {
            Some(r) => Ok(Some(row_to_server(&r)?)),
            None => Ok(None),
        }
    }

    pub async fn delete_server(&self, server_id: &str) -> Result<bool, sqlx::Error> {
        let res = sqlx::query("DELETE FROM servers WHERE id = ?1")
            .bind(server_id)
            .execute(&self.pool)
            .await?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn upsert_server_metadata(&self, info: &ServerInfo) -> Result<(), sqlx::Error> {
        let now = now_utc_rfc3339();
        sqlx::query(
            r#"
            INSERT INTO server_metadata (
                server_id, hostname, agent_version, docker_version,
                os_name, architecture, uptime_seconds, cpu_cores,
                memory_total_bytes, last_seen_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(server_id) DO UPDATE SET
                hostname = excluded.hostname,
                agent_version = excluded.agent_version,
                docker_version = excluded.docker_version,
                os_name = excluded.os_name,
                architecture = excluded.architecture,
                uptime_seconds = excluded.uptime_seconds,
                cpu_cores = excluded.cpu_cores,
                memory_total_bytes = excluded.memory_total_bytes,
                last_seen_at = excluded.last_seen_at
            "#,
        )
        .bind(&info.server_id)
        .bind(&info.hostname)
        .bind(&info.agent_version)
        .bind(&info.docker_version)
        .bind(&info.os_name)
        .bind(&info.architecture)
        .bind(info.uptime_seconds)
        .bind(i64::from(info.cpu_cores))
        .bind(info.memory_total_bytes as i64)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn get_server_metadata(
        &self,
        server_id: &str,
    ) -> Result<Option<ServerInfo>, sqlx::Error> {
        let row = sqlx::query(
            r#"
            SELECT server_id, hostname, agent_version, docker_version,
                   os_name, architecture, uptime_seconds, cpu_cores,
                   memory_total_bytes
            FROM server_metadata
            WHERE server_id = ?1
            "#,
        )
        .bind(server_id)
        .fetch_optional(&self.pool)
        .await?;

        Ok(row.map(|r| ServerInfo {
            server_id: r.get("server_id"),
            hostname: r.get("hostname"),
            os_name: r.get("os_name"),
            architecture: r.get("architecture"),
            docker_version: r.get("docker_version"),
            agent_version: r.get("agent_version"),
            uptime_seconds: r.get("uptime_seconds"),
            cpu_cores: r.get::<i64, _>("cpu_cores").max(0) as u32,
            memory_total_bytes: r.get::<i64, _>("memory_total_bytes").max(0) as u64,
        }))
    }

    pub async fn record_connection_event(
        &self,
        server_id: &str,
        status: &str,
        error_message: Option<&str>,
    ) -> Result<(), sqlx::Error> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = now_utc_rfc3339();
        sqlx::query(
            r#"
            INSERT INTO connection_history (
                id, server_id, status, connected_at, disconnected_at, error_message
            ) VALUES (?1, ?2, ?3, ?4, NULL, ?5)
            "#,
        )
        .bind(&id)
        .bind(server_id)
        .bind(status)
        .bind(&now)
        .bind(error_message)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn record_audit(
        &self,
        server_id: &str,
        operation: &str,
        resource_id: &str,
        result: &str,
    ) -> Result<(), sqlx::Error> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = now_utc_rfc3339();
        sqlx::query(
            r#"
            INSERT INTO audit_history (
                id, server_id, operation, resource_id, result, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            "#,
        )
        .bind(&id)
        .bind(server_id)
        .bind(operation)
        .bind(resource_id)
        .bind(result)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn insert_pinned_certificate(
        &self,
        cert: &PinnedCertificate,
    ) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            INSERT INTO pinned_certificates (
                id, server_id, server_name, host,
                server_fingerprint_sha256, client_fingerprint_sha256,
                role, enrolled_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            ON CONFLICT(server_id) DO UPDATE SET
                id = excluded.id,
                server_name = excluded.server_name,
                host = excluded.host,
                server_fingerprint_sha256 = excluded.server_fingerprint_sha256,
                client_fingerprint_sha256 = excluded.client_fingerprint_sha256,
                role = excluded.role,
                enrolled_at = excluded.enrolled_at
            "#,
        )
        .bind(&cert.id)
        .bind(&cert.server_id)
        .bind(&cert.server_name)
        .bind(&cert.host)
        .bind(&cert.server_fingerprint_sha256)
        .bind(&cert.client_fingerprint_sha256)
        .bind(&cert.role)
        .bind(&cert.enrolled_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_pinned_certificates(&self) -> Result<Vec<PinnedCertificate>, sqlx::Error> {
        let rows = sqlx::query(
            r#"
            SELECT id, server_id, server_name, host,
                   server_fingerprint_sha256, client_fingerprint_sha256,
                   role, enrolled_at
            FROM pinned_certificates
            ORDER BY enrolled_at DESC
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .into_iter()
            .map(|r| PinnedCertificate {
                id: r.get("id"),
                server_id: r.get("server_id"),
                server_name: r.get("server_name"),
                host: r.get("host"),
                server_fingerprint_sha256: r.get("server_fingerprint_sha256"),
                client_fingerprint_sha256: r.get("client_fingerprint_sha256"),
                role: r.get("role"),
                enrolled_at: r.get("enrolled_at"),
            })
            .collect())
    }

    pub async fn get_preferences(&self) -> Result<UserPreferences, sqlx::Error> {
        let row = sqlx::query("SELECT value FROM preferences WHERE key = ?1")
            .bind(PREFERENCES_KEY)
            .fetch_optional(&self.pool)
            .await?;

        match row {
            Some(r) => {
                let raw: String = r.get("value");
                serde_json::from_str::<UserPreferences>(&raw)
                    .map_err(|err| sqlx::Error::Decode(Box::new(err)))
            }
            None => Ok(UserPreferences::default()),
        }
    }

    pub async fn set_preferences(&self, prefs: &UserPreferences) -> Result<(), sqlx::Error> {
        let now = now_utc_rfc3339();
        let json =
            serde_json::to_string(prefs).map_err(|err| sqlx::Error::Encode(Box::new(err)))?;
        sqlx::query(
            r#"
            INSERT INTO preferences (key, value, updated_at)
            VALUES (?1, ?2, ?3)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at
            "#,
        )
        .bind(PREFERENCES_KEY)
        .bind(json)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn insert_host_metric_and_prune(
        &self,
        frame: &HostMetricsFrame,
        timestamp_unix_ms: i64,
        recorded_at_ms: i64,
        cutoff_ms: i64,
    ) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            INSERT INTO host_metrics_history (
                server_id, timestamp_unix_ms, recorded_at_ms, timestamp, cpu_percent,
                load_avg1, load_avg5, load_avg15,
                memory_used_bytes, memory_total_bytes,
                swap_used_bytes, swap_total_bytes,
                disk_used_bytes, disk_total_bytes,
                network_rx_bytes_per_sec, network_tx_bytes_per_sec
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
            "#,
        )
        .bind(&frame.server_id)
        .bind(timestamp_unix_ms)
        .bind(recorded_at_ms)
        .bind(&frame.timestamp)
        .bind(frame.cpu_percent)
        .bind(frame.load_avg1)
        .bind(frame.load_avg5)
        .bind(frame.load_avg15)
        .bind(frame.memory_used_bytes as i64)
        .bind(frame.memory_total_bytes as i64)
        .bind(frame.swap_used_bytes as i64)
        .bind(frame.swap_total_bytes as i64)
        .bind(frame.disk_used_bytes as i64)
        .bind(frame.disk_total_bytes as i64)
        .bind(frame.network_rx_bytes_per_sec)
        .bind(frame.network_tx_bytes_per_sec)
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            DELETE FROM host_metrics_history
            WHERE server_id = ?1 AND recorded_at_ms < ?2
            "#,
        )
        .bind(&frame.server_id)
        .bind(cutoff_ms)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    pub async fn list_host_metrics_history(
        &self,
        server_id: &str,
        cutoff_ms: i64,
    ) -> Result<Vec<HostMetricsFrame>, sqlx::Error> {
        sqlx::query(
            r#"
            DELETE FROM host_metrics_history
            WHERE server_id = ?1 AND recorded_at_ms < ?2
            "#,
        )
        .bind(server_id)
        .bind(cutoff_ms)
        .execute(&self.pool)
        .await?;

        let rows = sqlx::query(
            r#"
            SELECT server_id, timestamp, cpu_percent,
                   load_avg1, load_avg5, load_avg15,
                   memory_used_bytes, memory_total_bytes,
                   swap_used_bytes, swap_total_bytes,
                   disk_used_bytes, disk_total_bytes,
                   network_rx_bytes_per_sec, network_tx_bytes_per_sec
            FROM (
                SELECT id, server_id, timestamp_unix_ms, timestamp, cpu_percent,
                       load_avg1, load_avg5, load_avg15,
                       memory_used_bytes, memory_total_bytes,
                       swap_used_bytes, swap_total_bytes,
                       disk_used_bytes, disk_total_bytes,
                       network_rx_bytes_per_sec, network_tx_bytes_per_sec
                FROM host_metrics_history
                WHERE server_id = ?1 AND recorded_at_ms >= ?2
                ORDER BY recorded_at_ms DESC, id DESC
                LIMIT ?3
            )
            ORDER BY timestamp_unix_ms ASC, id ASC
            "#,
        )
        .bind(server_id)
        .bind(cutoff_ms)
        .bind(MAX_HOST_METRICS_HISTORY_ROWS)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .into_iter()
            .map(|r| HostMetricsFrame {
                server_id: r.get("server_id"),
                timestamp: r.get("timestamp"),
                cpu_percent: r.get("cpu_percent"),
                load_avg1: r.get("load_avg1"),
                load_avg5: r.get("load_avg5"),
                load_avg15: r.get("load_avg15"),
                memory_used_bytes: r.get::<i64, _>("memory_used_bytes").max(0) as u64,
                memory_total_bytes: r.get::<i64, _>("memory_total_bytes").max(0) as u64,
                swap_used_bytes: r.get::<i64, _>("swap_used_bytes").max(0) as u64,
                swap_total_bytes: r.get::<i64, _>("swap_total_bytes").max(0) as u64,
                disk_used_bytes: r.get::<i64, _>("disk_used_bytes").max(0) as u64,
                disk_total_bytes: r.get::<i64, _>("disk_total_bytes").max(0) as u64,
                network_rx_bytes_per_sec: r.get("network_rx_bytes_per_sec"),
                network_tx_bytes_per_sec: r.get("network_tx_bytes_per_sec"),
                agent_rss_bytes: None,
                agent_cpu_percent: None,
                agent_memory_limit_bytes: None,
                agent_goroutines: None,
            })
            .collect())
    }

    pub async fn insert_docker_event_and_prune(
        &self,
        event: &DockerEvent,
        recorded_at_ms: i64,
        cutoff_ms: i64,
    ) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            INSERT INTO docker_events_history (
                id, server_id, server_name, event_type,
                action, actor_name, actor_id, timestamp, recorded_at_ms
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            "#,
        )
        .bind(&event.id)
        .bind(&event.server_id)
        .bind(&event.server_name)
        .bind(&event.event_type)
        .bind(&event.action)
        .bind(&event.actor_name)
        .bind(&event.actor_id)
        .bind(&event.timestamp)
        .bind(recorded_at_ms)
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            DELETE FROM docker_events_history
            WHERE recorded_at_ms < ?1
            "#,
        )
        .bind(cutoff_ms)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    pub async fn list_docker_events_history(
        &self,
        server_id: Option<&str>,
        cutoff_ms: i64,
        limit: i64,
    ) -> Result<Vec<DockerEvent>, sqlx::Error> {
        sqlx::query("DELETE FROM docker_events_history WHERE recorded_at_ms < ?1")
            .bind(cutoff_ms)
            .execute(&self.pool)
            .await?;

        let capped = limit.clamp(1, MAX_DOCKER_EVENTS_HISTORY_ROWS);
        let rows = match server_id {
            Some(sid) => {
                sqlx::query(
                    r#"
                    SELECT id, server_id, server_name, event_type, action, actor_name, actor_id, timestamp
                    FROM (
                        SELECT id, server_id, server_name, event_type, action, actor_name, actor_id, timestamp, recorded_at_ms, seq
                        FROM (
                            SELECT id, server_id, server_name, event_type, action, actor_name, actor_id, timestamp, recorded_at_ms, seq
                            FROM docker_events_history
                            WHERE server_id = ?1 AND recorded_at_ms >= ?2
                            ORDER BY recorded_at_ms DESC, seq DESC
                            LIMIT ?3
                        )
                        UNION
                        SELECT id, server_id, server_name, event_type, action, actor_name, actor_id, timestamp, recorded_at_ms, seq
                        FROM (
                            SELECT id, server_id, server_name, event_type, action, actor_name, actor_id, timestamp, recorded_at_ms, seq
                            FROM docker_events_history
                            WHERE server_id = ?1 AND recorded_at_ms >= ?2
                              AND LOWER(action) NOT LIKE 'exec\_%' ESCAPE '\'
                            ORDER BY recorded_at_ms DESC, seq DESC
                            LIMIT ?3
                        )
                    )
                    ORDER BY recorded_at_ms DESC, seq DESC
                    "#,
                )
                .bind(sid)
                .bind(cutoff_ms)
                .bind(capped)
                .fetch_all(&self.pool)
                .await?
            }
            None => {
                sqlx::query(
                    r#"
                    SELECT id, server_id, server_name, event_type, action, actor_name, actor_id, timestamp
                    FROM (
                        SELECT id, server_id, server_name, event_type, action, actor_name, actor_id, timestamp, recorded_at_ms, seq
                        FROM (
                            SELECT id, server_id, server_name, event_type, action, actor_name, actor_id, timestamp, recorded_at_ms, seq
                            FROM docker_events_history
                            WHERE recorded_at_ms >= ?1
                            ORDER BY recorded_at_ms DESC, seq DESC
                            LIMIT ?2
                        )
                        UNION
                        SELECT id, server_id, server_name, event_type, action, actor_name, actor_id, timestamp, recorded_at_ms, seq
                        FROM (
                            SELECT id, server_id, server_name, event_type, action, actor_name, actor_id, timestamp, recorded_at_ms, seq
                            FROM docker_events_history
                            WHERE recorded_at_ms >= ?1
                              AND LOWER(action) NOT LIKE 'exec\_%' ESCAPE '\'
                            ORDER BY recorded_at_ms DESC, seq DESC
                            LIMIT ?2
                        )
                    )
                    ORDER BY recorded_at_ms DESC, seq DESC
                    "#,
                )
                .bind(cutoff_ms)
                .bind(capped)
                .fetch_all(&self.pool)
                .await?
            }
        };

        Ok(rows
            .into_iter()
            .map(|r| DockerEvent {
                id: r.get("id"),
                server_id: r.get("server_id"),
                server_name: r.get("server_name"),
                event_type: r.get("event_type"),
                action: r.get("action"),
                actor_name: r.get("actor_name"),
                actor_id: r.get("actor_id"),
                timestamp: r.get("timestamp"),
            })
            .collect())
    }

    pub async fn insert_container_stat_and_prune(
        &self,
        server_id: &str,
        frame: &ContainerStatsFrame,
        timestamp_unix_ms: i64,
        recorded_at_ms: i64,
        cutoff_ms: i64,
    ) -> Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            INSERT INTO container_stats_history (
                server_id, container_id, timestamp_unix_ms, recorded_at_ms, timestamp,
                cpu_percent, memory_used_bytes, memory_limit_bytes,
                network_rx_bytes_per_sec, network_tx_bytes_per_sec,
                block_read_bytes_per_sec, block_write_bytes_per_sec
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            "#,
        )
        .bind(server_id)
        .bind(&frame.container_id)
        .bind(timestamp_unix_ms)
        .bind(recorded_at_ms)
        .bind(&frame.timestamp)
        .bind(frame.cpu_percent)
        .bind(frame.memory_used_bytes as i64)
        .bind(frame.memory_limit_bytes as i64)
        .bind(frame.network_rx_bytes_per_sec)
        .bind(frame.network_tx_bytes_per_sec)
        .bind(frame.block_read_bytes_per_sec)
        .bind(frame.block_write_bytes_per_sec)
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "DELETE FROM container_stats_history WHERE server_id = ?1 AND container_id = ?2 AND recorded_at_ms < ?3",
        )
        .bind(server_id)
        .bind(&frame.container_id)
        .bind(cutoff_ms)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    pub async fn list_container_stats_history(
        &self,
        server_id: &str,
        container_id: &str,
        cutoff_ms: i64,
    ) -> Result<Vec<ContainerStatsFrame>, sqlx::Error> {
        sqlx::query(
            "DELETE FROM container_stats_history WHERE server_id = ?1 AND container_id = ?2 AND recorded_at_ms < ?3",
        )
        .bind(server_id)
        .bind(container_id)
        .bind(cutoff_ms)
        .execute(&self.pool)
        .await?;

        let rows = sqlx::query(
            r#"
            SELECT container_id, timestamp, cpu_percent, memory_used_bytes, memory_limit_bytes,
                   network_rx_bytes_per_sec, network_tx_bytes_per_sec,
                   block_read_bytes_per_sec, block_write_bytes_per_sec
            FROM (
                SELECT id, container_id, timestamp_unix_ms, timestamp, cpu_percent,
                       memory_used_bytes, memory_limit_bytes,
                       network_rx_bytes_per_sec, network_tx_bytes_per_sec,
                       block_read_bytes_per_sec, block_write_bytes_per_sec
                FROM container_stats_history
                WHERE server_id = ?1 AND container_id = ?2 AND recorded_at_ms >= ?3
                ORDER BY timestamp_unix_ms DESC, id DESC
                LIMIT ?4
            )
            ORDER BY timestamp_unix_ms ASC, id ASC
            "#,
        )
        .bind(server_id)
        .bind(container_id)
        .bind(cutoff_ms)
        .bind(MAX_CONTAINER_STATS_HISTORY_ROWS)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .into_iter()
            .map(|r| ContainerStatsFrame {
                container_id: r.get("container_id"),
                timestamp: r.get("timestamp"),
                cpu_percent: r.get("cpu_percent"),
                memory_used_bytes: r.get::<i64, _>("memory_used_bytes").max(0) as u64,
                memory_limit_bytes: r.get::<i64, _>("memory_limit_bytes").max(0) as u64,
                network_rx_bytes_per_sec: r.get("network_rx_bytes_per_sec"),
                network_tx_bytes_per_sec: r.get("network_tx_bytes_per_sec"),
                block_read_bytes_per_sec: r.get("block_read_bytes_per_sec"),
                block_write_bytes_per_sec: r.get("block_write_bytes_per_sec"),
            })
            .collect())
    }

    pub async fn insert_container_logs_and_prune(
        &self,
        server_id: &str,
        container_id: &str,
        entries: &[ContainerLogEntry],
        recorded_at_ms: i64,
        cutoff_ms: i64,
    ) -> Result<(), sqlx::Error> {
        if entries.is_empty() {
            return Ok(());
        }
        let mut tx = self.pool.begin().await?;
        for entry in entries {
            sqlx::query(
                r#"
                INSERT INTO container_logs_history (
                    server_id, container_id, timestamp, stream, message, recorded_at_ms
                )
                SELECT ?1, ?2, ?3, ?4, ?5, ?6
                WHERE NOT EXISTS (
                    SELECT 1 FROM container_logs_history
                    WHERE server_id = ?1
                      AND container_id = ?2
                      AND timestamp = ?3
                      AND stream = ?4
                      AND message = ?5
                )
                "#,
            )
            .bind(server_id)
            .bind(container_id)
            .bind(&entry.timestamp)
            .bind(&entry.stream)
            .bind(&entry.message)
            .bind(recorded_at_ms)
            .execute(&mut *tx)
            .await?;
        }

        sqlx::query("DELETE FROM container_logs_history WHERE recorded_at_ms < ?1")
            .bind(cutoff_ms)
            .execute(&mut *tx)
            .await?;

        sqlx::query(
            r#"
            DELETE FROM container_logs_history
            WHERE server_id = ?1 AND container_id = ?2
              AND id NOT IN (
                  SELECT id FROM container_logs_history
                  WHERE server_id = ?1 AND container_id = ?2
                  ORDER BY id DESC
                  LIMIT ?3
              )
            "#,
        )
        .bind(server_id)
        .bind(container_id)
        .bind(MAX_CONTAINER_LOGS_PER_CONTAINER)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;
        Ok(())
    }

    pub async fn list_container_logs_history(
        &self,
        server_id: &str,
        container_id: &str,
        cutoff_ms: i64,
        limit: i64,
    ) -> Result<Vec<ContainerLogEntry>, sqlx::Error> {
        sqlx::query("DELETE FROM container_logs_history WHERE recorded_at_ms < ?1")
            .bind(cutoff_ms)
            .execute(&self.pool)
            .await?;

        let capped = limit.clamp(1, MAX_CONTAINER_LOGS_PER_CONTAINER);
        let rows = sqlx::query(
            r#"
            SELECT timestamp, stream, message
            FROM (
                SELECT id, timestamp, stream, message
                FROM container_logs_history
                WHERE server_id = ?1 AND container_id = ?2 AND recorded_at_ms >= ?3
                ORDER BY id DESC
                LIMIT ?4
            )
            ORDER BY id ASC
            "#,
        )
        .bind(server_id)
        .bind(container_id)
        .bind(cutoff_ms)
        .bind(capped)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .into_iter()
            .map(|r| ContainerLogEntry {
                timestamp: r.get("timestamp"),
                stream: r.get("stream"),
                message: r.get("message"),
            })
            .collect())
    }

    pub async fn prune_expired_history(
        &self,
        events_cutoff_ms: i64,
        logs_cutoff_ms: i64,
        metrics_cutoff_ms: i64,
    ) -> Result<(), sqlx::Error> {
        let events_cutoff_iso = unix_ms_to_rfc3339(events_cutoff_ms);
        sqlx::query("DELETE FROM docker_events_history WHERE recorded_at_ms < ?1")
            .bind(events_cutoff_ms)
            .execute(&self.pool)
            .await?;
        sqlx::query("DELETE FROM audit_history WHERE created_at < ?1")
            .bind(&events_cutoff_iso)
            .execute(&self.pool)
            .await?;
        sqlx::query("DELETE FROM connection_history WHERE connected_at < ?1")
            .bind(&events_cutoff_iso)
            .execute(&self.pool)
            .await?;
        sqlx::query("DELETE FROM container_logs_history WHERE recorded_at_ms < ?1")
            .bind(logs_cutoff_ms)
            .execute(&self.pool)
            .await?;
        sqlx::query("DELETE FROM host_metrics_history WHERE recorded_at_ms < ?1")
            .bind(metrics_cutoff_ms)
            .execute(&self.pool)
            .await?;
        sqlx::query("DELETE FROM container_stats_history WHERE recorded_at_ms < ?1")
            .bind(metrics_cutoff_ms)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn get_storage_summary(
        &self,
        db_path: Option<&Path>,
        cache_dir: Option<&Path>,
    ) -> Result<StorageSummary, sqlx::Error> {
        let db_bytes = db_path.map(sqlite_bundle_bytes).unwrap_or(0);
        let cache_bytes = cache_dir
            .filter(|dir| {
                db_path
                    .and_then(|db| db.parent())
                    .map(|parent| parent != *dir)
                    .unwrap_or(true)
            })
            .map(dir_size_bytes)
            .unwrap_or(0);

        let (events_count, events_bytes): (i64, i64) = sqlx::query_as(
            "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(server_id) + LENGTH(server_name) + LENGTH(event_type) + LENGTH(action) + LENGTH(actor_name) + LENGTH(actor_id) + LENGTH(timestamp) + 16), 0) FROM docker_events_history",
        )
        .fetch_one(&self.pool)
        .await?;

        let (logs_count, logs_bytes): (i64, i64) = sqlx::query_as(
            "SELECT COUNT(*), COALESCE(SUM(LENGTH(server_id) + LENGTH(container_id) + LENGTH(timestamp) + LENGTH(stream) + LENGTH(message) + 16), 0) FROM container_logs_history",
        )
        .fetch_one(&self.pool)
        .await?;

        let (metrics_count, metrics_bytes): (i64, i64) = sqlx::query_as(
            "SELECT COUNT(*), COALESCE(SUM(LENGTH(server_id) + LENGTH(timestamp) + 96), 0) FROM host_metrics_history",
        )
        .fetch_one(&self.pool)
        .await?;

        let (stats_count, stats_bytes): (i64, i64) = sqlx::query_as(
            "SELECT COUNT(*), COALESCE(SUM(LENGTH(server_id) + LENGTH(container_id) + LENGTH(timestamp) + 72), 0) FROM container_stats_history",
        )
        .fetch_one(&self.pool)
        .await?;

        let (audit_count, audit_bytes): (i64, i64) = sqlx::query_as(
            "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(server_id) + LENGTH(operation) + LENGTH(resource_id) + LENGTH(result) + LENGTH(created_at)), 0) FROM audit_history",
        )
        .fetch_one(&self.pool)
        .await?;

        let (conn_count, conn_bytes): (i64, i64) = sqlx::query_as(
            "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(server_id) + LENGTH(status) + LENGTH(connected_at) + COALESCE(LENGTH(error_message), 0)), 0) FROM connection_history",
        )
        .fetch_one(&self.pool)
        .await?;

        let total_bytes = db_bytes.saturating_add(cache_bytes);
        Ok(StorageSummary {
            db_path: db_path
                .map(|p| p.display().to_string())
                .unwrap_or_else(|| "hako.sqlite".to_string()),
            db_bytes,
            cache_bytes,
            total_bytes,
            events_count: events_count.max(0) as u64,
            events_bytes: events_bytes.max(0) as u64,
            logs_count: logs_count.max(0) as u64,
            logs_bytes: logs_bytes.max(0) as u64,
            metrics_count: metrics_count.max(0) as u64,
            metrics_bytes: metrics_bytes.max(0) as u64,
            stats_count: stats_count.max(0) as u64,
            stats_bytes: stats_bytes.max(0) as u64,
            history_count: (audit_count + conn_count).max(0) as u64,
            history_bytes: (audit_bytes + conn_bytes).max(0) as u64,
        })
    }

    pub async fn compact_database(&self) -> Result<(), sqlx::Error> {
        let _ = sqlx::query("PRAGMA wal_checkpoint(TRUNCATE);")
            .execute(&self.pool)
            .await;
        sqlx::query("VACUUM;").execute(&self.pool).await?;
        Ok(())
    }

    pub async fn clear_telemetry_cache(
        &self,
        db_path: Option<&Path>,
        cache_dir: Option<&Path>,
    ) -> Result<(), sqlx::Error> {
        sqlx::query("DELETE FROM host_metrics_history")
            .execute(&self.pool)
            .await?;
        sqlx::query("DELETE FROM container_stats_history")
            .execute(&self.pool)
            .await?;

        if let Some(dir) = cache_dir {
            let db_parent = db_path.and_then(|db| db.parent());
            if db_parent != Some(dir) {
                if let Ok(entries) = std::fs::read_dir(dir) {
                    for entry in entries.flatten() {
                        let p = entry.path();
                        if p.is_dir() {
                            let _ = std::fs::remove_dir_all(p);
                        } else {
                            let _ = std::fs::remove_file(p);
                        }
                    }
                }
            }
        }

        self.compact_database().await?;
        Ok(())
    }

    pub async fn clear_stored_history(&self, scope: &str) -> Result<(), sqlx::Error> {
        match scope {
            "events" => {
                sqlx::query("DELETE FROM docker_events_history")
                    .execute(&self.pool)
                    .await?;
                sqlx::query("DELETE FROM audit_history")
                    .execute(&self.pool)
                    .await?;
                sqlx::query("DELETE FROM connection_history")
                    .execute(&self.pool)
                    .await?;
            }
            "logs" => {
                sqlx::query("DELETE FROM container_logs_history")
                    .execute(&self.pool)
                    .await?;
            }
            _ => {
                sqlx::query("DELETE FROM docker_events_history")
                    .execute(&self.pool)
                    .await?;
                sqlx::query("DELETE FROM container_logs_history")
                    .execute(&self.pool)
                    .await?;
                sqlx::query("DELETE FROM audit_history")
                    .execute(&self.pool)
                    .await?;
                sqlx::query("DELETE FROM connection_history")
                    .execute(&self.pool)
                    .await?;
            }
        }
        self.compact_database().await?;
        Ok(())
    }
}

fn row_to_server(row: &sqlx::sqlite::SqliteRow) -> Result<Server, sqlx::Error> {
    let mode_raw: String = row.get("transport_mode");
    let transport_mode = TransportMode::from_db(&mode_raw)
        .map_err(|msg| sqlx::Error::Decode(Box::new(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            msg,
        ))))?;

    let port_i64: i64 = row.get("port");
    let enabled_i64: i64 = row.get("enabled");

    Ok(Server {
        id: row.get("id"),
        name: row.get("name"),
        transport_mode,
        host: row.get("host"),
        port: u16::try_from(port_i64).unwrap_or(22),
        ssh_host_alias: row.get("ssh_host_alias"),
        ssh_user: row.get("ssh_user"),
        certificate_id: row.get("certificate_id"),
        enabled: enabled_i64 != 0,
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::init_pool;
    use tempfile::tempdir;

    #[tokio::test]
    async fn sqlite_wal_fk_and_crud_cascade() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join("hako-test.sqlite");
        let pool = init_pool(&db_path).await.expect("init_pool");
        let db = Database::new(pool.clone());

        let journal_mode: String = sqlx::query_scalar("PRAGMA journal_mode;")
            .fetch_one(&pool)
            .await
            .expect("journal_mode");
        assert_eq!(journal_mode.to_lowercase(), "wal");

        let fk: i64 = sqlx::query_scalar("PRAGMA foreign_keys;")
            .fetch_one(&pool)
            .await
            .expect("foreign_keys");
        assert_eq!(fk, 1);

        let now = now_utc_rfc3339();
        let srv = Server {
            id: "srv-1".to_string(),
            name: "prod".to_string(),
            transport_mode: TransportMode::Mtls,
            host: "10.0.0.1".to_string(),
            port: 9443,
            ssh_host_alias: None,
            ssh_user: None,
            certificate_id: Some("cert-1".to_string()),
            enabled: true,
            created_at: now.clone(),
            updated_at: now.clone(),
        };
        db.insert_server(&srv).await.expect("insert_server");

        let info = ServerInfo {
            server_id: "srv-1".to_string(),
            hostname: "prod-box".to_string(),
            os_name: "Ubuntu 24.04".to_string(),
            architecture: "x86_64".to_string(),
            docker_version: "27.1.0".to_string(),
            agent_version: "0.1.0".to_string(),
            uptime_seconds: 3600,
            cpu_cores: 4,
            memory_total_bytes: 8_589_934_592,
        };
        db.upsert_server_metadata(&info).await.expect("upsert_metadata");

        let cert = PinnedCertificate {
            id: "cert-1".to_string(),
            server_id: "srv-1".to_string(),
            server_name: "prod".to_string(),
            host: "10.0.0.1:9443".to_string(),
            server_fingerprint_sha256: "a".repeat(64),
            client_fingerprint_sha256: "b".repeat(64),
            role: "admin".to_string(),
            enrolled_at: now,
        };
        db.insert_pinned_certificate(&cert).await.expect("insert_cert");
        db.record_audit("srv-1", "container_start", "ctr-1", "ok")
            .await
            .expect("record_audit");

        let base_ms = 1_700_000_000_000_i64;
        let old_frame = HostMetricsFrame {
            server_id: "srv-1".to_string(),
            timestamp: "2023-11-14T21:00:00.000Z".to_string(),
            cpu_percent: 12.5,
            load_avg1: 0.4,
            load_avg5: 0.3,
            load_avg15: 0.2,
            memory_used_bytes: 1024,
            memory_total_bytes: 4096,
            swap_used_bytes: 0,
            swap_total_bytes: 0,
            disk_used_bytes: 2048,
            disk_total_bytes: 8192,
            network_rx_bytes_per_sec: 100.0,
            network_tx_bytes_per_sec: 50.0,
            agent_rss_bytes: None,
            agent_cpu_percent: None,
            agent_memory_limit_bytes: None,
            agent_goroutines: None,
        };
        let recent_frame = HostMetricsFrame {
            timestamp: "2023-11-14T22:13:20.000Z".to_string(),
            cpu_percent: 24.5,
            ..old_frame.clone()
        };
        db.insert_host_metric_and_prune(
            &old_frame,
            // Simulate remote server clock skewed 1 year behind local recorded_at_ms
            base_ms - 365 * 24 * 60 * 60 * 1000,
            base_ms - HOST_METRICS_RETENTION_MS - 1_000,
            base_ms - HOST_METRICS_RETENTION_MS - 60_000,
        )
        .await
        .expect("insert_old_metric");
        db.insert_host_metric_and_prune(
            &recent_frame,
            base_ms - 365 * 24 * 60 * 60 * 1000 + 60_000,
            base_ms,
            base_ms - HOST_METRICS_RETENTION_MS,
        )
        .await
        .expect("insert_recent_metric");

        let history = db
            .list_host_metrics_history("srv-1", base_ms - HOST_METRICS_RETENTION_MS)
            .await
            .expect("list_host_metrics_history");
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].cpu_percent, 24.5);

        let evt = DockerEvent {
            id: "evt-1".to_string(),
            server_id: "srv-1".to_string(),
            server_name: "prod".to_string(),
            event_type: "container".to_string(),
            action: "start".to_string(),
            actor_name: "api".to_string(),
            actor_id: "ctr-1".to_string(),
            timestamp: "2023-11-14T22:13:20.000Z".to_string(),
        };
        db.insert_docker_event_and_prune(&evt, base_ms, base_ms - DOCKER_EVENTS_RETENTION_MS)
            .await
            .expect("insert_docker_event");
        let events = db
            .list_docker_events_history(None, base_ms - DOCKER_EVENTS_RETENTION_MS, 20)
            .await
            .expect("list_docker_events_history");
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].actor_name, "api");

        // Container stats & container logs persistence + deduplication + retention pruning
        let stat_frame = ContainerStatsFrame {
            container_id: "ctr-1".to_string(),
            timestamp: "2023-11-14T22:13:20.000Z".to_string(),
            cpu_percent: 3.5,
            memory_used_bytes: 128_000,
            memory_limit_bytes: 512_000,
            network_rx_bytes_per_sec: 12.0,
            network_tx_bytes_per_sec: 8.0,
            block_read_bytes_per_sec: 0.0,
            block_write_bytes_per_sec: 4.0,
        };
        db.insert_container_stat_and_prune(
            "srv-1",
            &stat_frame,
            base_ms,
            base_ms,
            base_ms - HOST_METRICS_RETENTION_MS,
        )
        .await
        .expect("insert_container_stat");
        assert_eq!(
            db.list_container_stats_history("srv-1", "ctr-1", base_ms - HOST_METRICS_RETENTION_MS)
                .await
                .expect("list_container_stats")
                .len(),
            1
        );

        let log_batch = vec![
            ContainerLogEntry {
                timestamp: "2023-11-14T22:13:20.000Z".to_string(),
                stream: "stdout".to_string(),
                message: "ready".to_string(),
            },
            ContainerLogEntry {
                timestamp: "2023-11-14T22:13:21.000Z".to_string(),
                stream: "stderr".to_string(),
                message: "warn".to_string(),
            },
        ];
        db.insert_container_logs_and_prune(
            "srv-1",
            "ctr-1",
            &log_batch,
            base_ms,
            base_ms - retention_ms_from_days(DEFAULT_RETENTION_DAYS),
        )
        .await
        .expect("insert_logs");
        // Re-inserting same entries deduplicates
        db.insert_container_logs_and_prune(
            "srv-1",
            "ctr-1",
            &log_batch,
            base_ms,
            base_ms - retention_ms_from_days(DEFAULT_RETENTION_DAYS),
        )
        .await
        .expect("dedupe_logs");
        let logs = db
            .list_container_logs_history("srv-1", "ctr-1", 0, 100)
            .await
            .expect("list_logs");
        assert_eq!(logs.len(), 2);

        let summary = db
            .get_storage_summary(Some(&db_path), None)
            .await
            .expect("storage_summary");
        assert_eq!(summary.events_count, 1);
        assert_eq!(summary.logs_count, 2);
        assert_eq!(summary.metrics_count, 1);
        assert_eq!(summary.stats_count, 1);
        assert!(summary.db_bytes > 0);

        let listed = db.list_servers().await.expect("list_servers");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].transport_mode, TransportMode::Mtls);

        let prefs = db.get_preferences().await.expect("default prefs");
        assert_eq!(prefs.theme, "system");
        assert_eq!(prefs.metrics_timeline_minutes, 1);
        assert_eq!(prefs.events_retention_days, 7);
        assert_eq!(prefs.logs_retention_days, 7);
        assert!(prefs.reconnect_on_startup);
        let mut updated = prefs.clone();
        updated.theme = "dark".to_string();
        db.set_preferences(&updated).await.expect("set_preferences");
        assert_eq!(db.get_preferences().await.expect("get_preferences").theme, "dark");

        // Clearing cache keeps logs & events intact, clearing logs empties container_logs_history
        db.clear_telemetry_cache(Some(&db_path), None)
            .await
            .expect("clear_telemetry_cache");
        let after_cache_clear = db
            .get_storage_summary(Some(&db_path), None)
            .await
            .expect("summary_after_cache_clear");
        assert_eq!(after_cache_clear.metrics_count, 0);
        assert_eq!(after_cache_clear.stats_count, 0);
        assert_eq!(after_cache_clear.logs_count, 2);

        db.clear_stored_history("logs").await.expect("clear_logs");
        assert!(db
            .list_container_logs_history("srv-1", "ctr-1", 0, 100)
            .await
            .expect("logs_cleared")
            .is_empty());

        // Deleting server must cascade to metadata, certificates, and audit history
        assert!(db.delete_server("srv-1").await.expect("delete_server"));
        assert!(db.list_pinned_certificates().await.expect("certs").is_empty());
        assert!(db
            .get_server_metadata("srv-1")
            .await
            .expect("meta")
            .is_none());
        assert!(db
            .list_host_metrics_history("srv-1", 0)
            .await
            .expect("cascaded host metrics")
            .is_empty());
        assert!(db
            .list_docker_events_history(Some("srv-1"), 0, 20)
            .await
            .expect("cascaded docker events")
            .is_empty());
    }

    #[tokio::test]
    async fn docker_events_history_preserves_lifecycle_events_beyond_exec_probe_limit() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join("hako-events.db");
        let pool = init_pool(&db_path).await.expect("init_pool");
        let db = Database::new(pool);

        let now = now_utc_rfc3339();
        let server = Server {
            id: "srv-1".to_string(),
            name: "prod".to_string(),
            transport_mode: TransportMode::Ssh,
            host: "10.0.0.1".to_string(),
            port: 22,
            ssh_host_alias: None,
            ssh_user: Some("deploy".to_string()),
            certificate_id: None,
            enabled: true,
            created_at: now.clone(),
            updated_at: now,
        };
        db.insert_server(&server).await.expect("insert_server");

        let base_ms: i64 = 1_700_000_000_000;
        let lifecycle = DockerEvent {
            id: "evt-lifecycle-1".to_string(),
            server_id: "srv-1".to_string(),
            server_name: "prod".to_string(),
            event_type: "container".to_string(),
            action: "restart".to_string(),
            actor_name: "api".to_string(),
            actor_id: "ctr-1".to_string(),
            timestamp: "2023-11-14T22:13:20.000Z".to_string(),
        };
        db.insert_docker_event_and_prune(&lifecycle, base_ms, base_ms - DOCKER_EVENTS_RETENTION_MS)
            .await
            .expect("insert_lifecycle");

        for idx in 0..30 {
            let probe = DockerEvent {
                id: format!("evt-exec-{idx}"),
                server_id: "srv-1".to_string(),
                server_name: "prod".to_string(),
                event_type: "container".to_string(),
                action: "exec_start: /bin/sh -c true".to_string(),
                actor_name: "api".to_string(),
                actor_id: "ctr-1".to_string(),
                timestamp: "2023-11-14T22:14:00.000Z".to_string(),
            };
            db.insert_docker_event_and_prune(
                &probe,
                base_ms + 1000 + idx,
                base_ms - DOCKER_EVENTS_RETENTION_MS,
            )
            .await
            .expect("insert_exec");
        }

        let all_servers = db
            .list_docker_events_history(None, base_ms - DOCKER_EVENTS_RETENTION_MS, 20)
            .await
            .expect("list_all_servers");
        assert!(all_servers
            .iter()
            .any(|e| e.id == "evt-lifecycle-1" && e.action == "restart"));
        assert_eq!(all_servers[0].id, "evt-exec-29");

        let single_server = db
            .list_docker_events_history(Some("srv-1"), base_ms - DOCKER_EVENTS_RETENTION_MS, 20)
            .await
            .expect("list_single_server");
        assert!(single_server
            .iter()
            .any(|e| e.id == "evt-lifecycle-1" && e.action == "restart"));
    }
}
