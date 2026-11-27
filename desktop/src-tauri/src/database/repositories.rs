use crate::models::{
    now_utc_rfc3339, PinnedCertificate, Server, ServerInfo, TransportMode, UserPreferences,
};
use sqlx::{Row, SqlitePool};

const PREFERENCES_KEY: &str = "user_preferences";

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
        let db_path = dir.path().join("dockview-test.sqlite");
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

        let listed = db.list_servers().await.expect("list_servers");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].transport_mode, TransportMode::Mtls);

        let prefs = db.get_preferences().await.expect("default prefs");
        assert_eq!(prefs.theme, "system");
        let mut updated = prefs.clone();
        updated.theme = "dark".to_string();
        db.set_preferences(&updated).await.expect("set_preferences");
        assert_eq!(db.get_preferences().await.expect("get_preferences").theme, "dark");

        // Deleting server must cascade to metadata, certificates, and audit history
        assert!(db.delete_server("srv-1").await.expect("delete_server"));
        assert!(db.list_pinned_certificates().await.expect("certs").is_empty());
        assert!(db
            .get_server_metadata("srv-1")
            .await
            .expect("meta")
            .is_none());
    }
}
