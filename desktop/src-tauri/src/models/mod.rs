pub mod error;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub use error::{AppError, AppErrorCode, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TransportMode {
    Ssh,
    Mtls,
}

impl TransportMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            TransportMode::Ssh => "ssh",
            TransportMode::Mtls => "mtls",
        }
    }

    pub fn from_db(s: &str) -> Result<Self, String> {
        match s {
            "ssh" => Ok(TransportMode::Ssh),
            "mtls" => Ok(TransportMode::Mtls),
            other => Err(format!("unknown transport_mode: {other}")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ConnectionState {
    Disconnected,
    Connecting,
    Authenticating,
    Connected,
    Degraded,
    Reconnecting,
    CertificateInvalid,
    Unauthorized,
    AgentUnavailable,
    DockerUnavailable,
    ConnectionTimeout,
}

impl ConnectionState {
    pub fn as_str(&self) -> &'static str {
        match self {
            ConnectionState::Disconnected => "DISCONNECTED",
            ConnectionState::Connecting => "CONNECTING",
            ConnectionState::Authenticating => "AUTHENTICATING",
            ConnectionState::Connected => "CONNECTED",
            ConnectionState::Degraded => "DEGRADED",
            ConnectionState::Reconnecting => "RECONNECTING",
            ConnectionState::CertificateInvalid => "CERTIFICATE_INVALID",
            ConnectionState::Unauthorized => "UNAUTHORIZED",
            ConnectionState::AgentUnavailable => "AGENT_UNAVAILABLE",
            ConnectionState::DockerUnavailable => "DOCKER_UNAVAILABLE",
            ConnectionState::ConnectionTimeout => "CONNECTION_TIMEOUT",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshHostEntry {
    pub alias: String,
    pub host_name: String,
    pub user: String,
    pub port: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub identity_file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub proxy_jump: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshServerConfig {
    pub name: String,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub ssh_host_alias: Option<String>,
    pub ssh_user: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MtlsEnrollConfig {
    pub name: String,
    pub host: String,
    pub port: u16,
    pub token: String,
    pub expected_fingerprint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    pub name: String,
    pub transport_mode: TransportMode,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub ssh_host_alias: Option<String>,
    #[serde(default)]
    pub ssh_user: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    pub id: String,
    pub name: String,
    pub transport_mode: TransportMode,
    pub host: String,
    pub port: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_host_alias: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub certificate_id: Option<String>,
    pub enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub server_id: String,
    pub hostname: String,
    pub os_name: String,
    pub architecture: String,
    pub docker_version: String,
    pub agent_version: String,
    pub uptime_seconds: i64,
    pub cpu_cores: u32,
    pub memory_total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProcessMetrics {
    pub rss_bytes: u64,
    pub cpu_percent: f64,
    pub memory_limit_bytes: u64,
    pub goroutines: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthStatus {
    pub server_id: String,
    pub state: ConnectionState,
    pub agent_reachable: bool,
    pub docker_reachable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latency_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_metrics: Option<AgentProcessMetrics>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<AppError>,
    pub checked_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionStatus {
    pub server_id: String,
    pub state: ConnectionState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<AppError>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContainerState {
    Running,
    Paused,
    Exited,
    Created,
    Restarting,
    Dead,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerPort {
    pub private_port: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_port: Option<u32>,
    pub protocol: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ip: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: ContainerState,
    pub status: String,
    pub cpu_percent: f64,
    pub memory_used_bytes: u64,
    pub memory_limit_bytes: u64,
    pub ports: Vec<ContainerPort>,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compose_project: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compose_service: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerFilters {
    #[serde(default)]
    pub state: Option<String>,
    #[serde(default)]
    pub search: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerMount {
    #[serde(rename = "type")]
    pub mount_type: String,
    pub source: String,
    pub destination: String,
    pub mode: String,
    pub rw: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerNetworkAttachment {
    pub network_name: String,
    pub ip_address: String,
    pub gateway: String,
    pub mac_address: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerEnvVar {
    pub key: String,
    pub value: String,
    pub sensitive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerDetails {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: ContainerState,
    pub status: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    pub command: Vec<String>,
    pub entrypoint: Vec<String>,
    pub working_dir: String,
    pub restart_policy: String,
    pub ports: Vec<ContainerPort>,
    pub mounts: Vec<ContainerMount>,
    pub networks: Vec<ContainerNetworkAttachment>,
    pub env: Vec<ContainerEnvVar>,
    pub labels: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerImage {
    pub id: String,
    pub repo_tags: Vec<String>,
    pub repo_digests: Vec<String>,
    pub size_bytes: u64,
    pub created_at: String,
    pub containers_count: u32,
    pub container_names: Vec<String>,
    pub dangling: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub architecture: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub os: Option<String>,
    pub labels: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagePullProgressDetail {
    pub current: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagePullProgress {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress_detail: Option<ImagePullProgressDetail>,
    pub done: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<AppError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagePruneResult {
    pub deleted_ids: Vec<String>,
    pub reclaimed_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerVolumeContainerRef {
    pub id: String,
    pub name: String,
    pub destination: String,
    pub rw: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerVolume {
    pub name: String,
    pub driver: String,
    pub mountpoint: String,
    pub scope: String,
    pub created_at: String,
    pub in_use_by: Vec<DockerVolumeContainerRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    pub labels: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeCreateConfig {
    pub name: String,
    pub driver: String,
    #[serde(default)]
    pub labels: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumePruneResult {
    pub deleted_names: Vec<String>,
    pub reclaimed_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerNetworkContainer {
    pub container_id: String,
    pub container_name: String,
    pub ipv4_address: String,
    pub mac_address: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerNetwork {
    pub id: String,
    pub name: String,
    pub driver: String,
    pub scope: String,
    pub internal: bool,
    pub is_built_in: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subnet: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gateway: Option<String>,
    pub created_at: String,
    pub containers: Vec<DockerNetworkContainer>,
    pub labels: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkCreateConfig {
    pub name: String,
    pub driver: String,
    #[serde(default)]
    pub subnet: Option<String>,
    #[serde(default)]
    pub gateway: Option<String>,
    #[serde(default)]
    pub internal: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerEvent {
    pub id: String,
    pub server_id: String,
    pub server_name: String,
    #[serde(rename = "type")]
    pub event_type: String,
    pub action: String,
    pub actor_name: String,
    pub actor_id: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerStatsFrame {
    pub container_id: String,
    pub timestamp: String,
    pub cpu_percent: f64,
    pub memory_used_bytes: u64,
    pub memory_limit_bytes: u64,
    pub network_rx_bytes_per_sec: f64,
    pub network_tx_bytes_per_sec: f64,
    pub block_read_bytes_per_sec: f64,
    pub block_write_bytes_per_sec: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostMetricsFrame {
    pub server_id: String,
    pub timestamp: String,
    pub cpu_percent: f64,
    pub load_avg1: f64,
    pub load_avg5: f64,
    pub load_avg15: f64,
    pub memory_used_bytes: u64,
    pub memory_total_bytes: u64,
    pub swap_used_bytes: u64,
    pub swap_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub disk_total_bytes: u64,
    pub network_rx_bytes_per_sec: f64,
    pub network_tx_bytes_per_sec: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_rss_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_cpu_percent: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_memory_limit_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_goroutines: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogRequest {
    pub server_id: String,
    pub container_id: String,
    #[serde(default)]
    pub tail: Option<u32>,
    #[serde(default)]
    pub follow: Option<bool>,
    #[serde(default)]
    pub timestamps: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerLogEntry {
    pub timestamp: String,
    pub stream: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerLogBatch {
    pub session_id: String,
    pub entries: Vec<ContainerLogEntry>,
    pub dropped_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalConfig {
    pub server_id: String,
    pub container_id: String,
    #[serde(default)]
    pub command: Option<Vec<String>>,
    #[serde(default)]
    pub user: Option<String>,
    pub cols: u32,
    pub rows: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalDimensions {
    pub cols: u32,
    pub rows: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum TerminalStreamEvent {
    Output { data: Vec<u8> },
    Exit {
        #[serde(rename = "exitCode")]
        exit_code: i32,
    },
    Error { error: AppError },
    Closed,
}

fn default_metrics_timeline_minutes() -> u32 {
    1
}

fn default_reconnect_on_startup() -> bool {
    true
}

fn default_retention_days() -> u32 {
    7
}

fn default_background_container_stats() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPreferences {
    pub theme: String,
    pub accent: String,
    pub ui_font_scale: u32,
    pub density: String,
    pub reduced_motion: bool,
    pub high_contrast: bool,
    pub terminal_theme: String,
    pub metrics_interval_seconds: u32,
    #[serde(default = "default_metrics_timeline_minutes")]
    pub metrics_timeline_minutes: u32,
    pub log_tail_cap: u32,
    pub terminal_font_size: u32,
    #[serde(default = "default_reconnect_on_startup")]
    pub reconnect_on_startup: bool,
    #[serde(default = "default_background_container_stats")]
    pub background_container_stats: bool,
    #[serde(default)]
    pub last_selected_server_id: Option<String>,
    #[serde(default)]
    pub last_connected_server_ids: Vec<String>,
    #[serde(default = "default_retention_days")]
    pub events_retention_days: u32,
    #[serde(default = "default_retention_days")]
    pub logs_retention_days: u32,
}

impl Default for UserPreferences {
    fn default() -> Self {
        Self {
            theme: "system".to_string(),
            accent: "monochrome".to_string(),
            ui_font_scale: 100,
            density: "default".to_string(),
            reduced_motion: false,
            high_contrast: false,
            terminal_theme: "auto".to_string(),
            metrics_interval_seconds: 2,
            metrics_timeline_minutes: 1,
            log_tail_cap: 2000,
            terminal_font_size: 13,
            reconnect_on_startup: true,
            background_container_stats: true,
            last_selected_server_id: None,
            last_connected_server_ids: Vec::new(),
            events_retention_days: 7,
            logs_retention_days: 7,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageSummary {
    pub db_path: String,
    pub db_bytes: u64,
    pub cache_bytes: u64,
    pub total_bytes: u64,
    pub events_count: u64,
    pub events_bytes: u64,
    pub logs_count: u64,
    pub logs_bytes: u64,
    pub metrics_count: u64,
    pub metrics_bytes: u64,
    pub stats_count: u64,
    pub stats_bytes: u64,
    pub history_count: u64,
    pub history_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinnedCertificate {
    pub id: String,
    pub server_id: String,
    pub server_name: String,
    pub host: String,
    pub server_fingerprint_sha256: String,
    pub client_fingerprint_sha256: String,
    pub role: String,
    pub enrolled_at: String,
}

pub fn now_utc_rfc3339() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn unix_ms_to_rfc3339(ms: i64) -> String {
    if ms <= 0 {
        return now_utc_rfc3339();
    }
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|dt| dt.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        .unwrap_or_else(now_utc_rfc3339)
}
