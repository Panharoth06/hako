use crate::models::{
    now_utc_rfc3339, unix_ms_to_rfc3339, AgentProcessMetrics, AppError, ConnectionState, Container,
    ContainerDetails, ContainerEnvVar, ContainerMount, ContainerNetworkAttachment, ContainerPort,
    ContainerState, ContainerStatsFrame, DockerEvent, DockerImage, DockerNetwork,
    DockerNetworkContainer, DockerVolume, DockerVolumeContainerRef, HealthStatus, HostMetricsFrame,
    ImagePullProgress, ImagePullProgressDetail, ServerInfo,
};
use crate::proto::hako::v1::{
    AgentError as ProtoAgentError, AgentInfoResponse, ContainerDetails as ProtoContainerDetails,
    ContainerPort as ProtoContainerPort, ContainerState as ProtoContainerState,
    ContainerStatsResponse, ContainerSummary, DockerEvent as ProtoDockerEvent, HealthCheckResponse,
    HostMetricsResponse, ImagePullProgress as ProtoImagePullProgress, ImageSummary,
    NetworkSummary, VolumeSummary,
};

pub fn map_agent_error(server_id: &str, err: ProtoAgentError) -> AppError {
    let mut details = std::collections::HashMap::new();
    for (k, v) in err.details {
        details.insert(k, serde_json::Value::String(v));
    }
    AppError::new(
        AppError::from_proto_code(err.code),
        err.message,
        err.retryable,
    )
    .with_server(server_id)
    .with_details(details)
}

pub fn map_health_response(
    server_id: &str,
    resp: HealthCheckResponse,
    latency_ms: Option<u64>,
) -> HealthStatus {
    let error = resp.docker_error.map(|e| map_agent_error(server_id, e));
    let state = if !resp.agent_reachable {
        ConnectionState::AgentUnavailable
    } else if !resp.docker_reachable {
        ConnectionState::DockerUnavailable
    } else {
        ConnectionState::Connected
    };
    let agent_metrics = resp.agent_metrics.map(|m| AgentProcessMetrics {
        rss_bytes: m.rss_bytes,
        cpu_percent: m.cpu_percent,
        memory_limit_bytes: m.memory_limit_bytes,
        goroutines: m.goroutines,
    });

    HealthStatus {
        server_id: server_id.to_string(),
        state,
        agent_reachable: resp.agent_reachable,
        docker_reachable: resp.docker_reachable,
        latency_ms,
        agent_metrics,
        error,
        checked_at: if resp.checked_at_unix_ms > 0 {
            unix_ms_to_rfc3339(resp.checked_at_unix_ms)
        } else {
            now_utc_rfc3339()
        },
    }
}

pub fn map_server_info(server_id: &str, resp: AgentInfoResponse) -> ServerInfo {
    ServerInfo {
        server_id: server_id.to_string(),
        hostname: resp.hostname,
        os_name: resp.os_name,
        architecture: resp.architecture,
        docker_version: resp.docker_version,
        agent_version: resp.agent_version,
        uptime_seconds: resp.uptime_seconds,
        cpu_cores: resp.cpu_cores,
        memory_total_bytes: resp.memory_total_bytes,
    }
}

pub fn map_container_state(raw: i32) -> ContainerState {
    match ProtoContainerState::try_from(raw).unwrap_or(ProtoContainerState::Unspecified) {
        ProtoContainerState::Running => ContainerState::Running,
        ProtoContainerState::Paused => ContainerState::Paused,
        ProtoContainerState::Exited => ContainerState::Exited,
        ProtoContainerState::Created => ContainerState::Created,
        ProtoContainerState::Restarting => ContainerState::Restarting,
        ProtoContainerState::Dead | ProtoContainerState::Unspecified => ContainerState::Dead,
    }
}

pub fn map_port(p: ProtoContainerPort) -> ContainerPort {
    ContainerPort {
        private_port: p.private_port,
        public_port: (p.public_port > 0).then_some(p.public_port),
        protocol: if p.protocol.is_empty() {
            "tcp".to_string()
        } else {
            p.protocol
        },
        ip: (!p.ip.is_empty()).then_some(p.ip),
    }
}

pub fn map_container_summary(c: ContainerSummary) -> Container {
    Container {
        id: c.id,
        name: c.name,
        image: c.image,
        state: map_container_state(c.state),
        status: c.status,
        cpu_percent: c.cpu_percent,
        memory_used_bytes: c.memory_used_bytes,
        memory_limit_bytes: c.memory_limit_bytes,
        ports: c.ports.into_iter().map(map_port).collect(),
        created_at: unix_ms_to_rfc3339(c.created_at_unix_ms),
        compose_project: (!c.compose_project.is_empty()).then_some(c.compose_project),
        compose_service: (!c.compose_service.is_empty()).then_some(c.compose_service),
    }
}

pub fn map_container_details(d: ProtoContainerDetails) -> ContainerDetails {
    ContainerDetails {
        id: d.id,
        name: d.name,
        image: d.image,
        state: map_container_state(d.state),
        status: d.status,
        created_at: unix_ms_to_rfc3339(d.created_at_unix_ms),
        started_at: (d.started_at_unix_ms > 0).then(|| unix_ms_to_rfc3339(d.started_at_unix_ms)),
        command: d.command,
        entrypoint: d.entrypoint,
        working_dir: d.working_dir,
        restart_policy: d.restart_policy,
        ports: d.ports.into_iter().map(map_port).collect(),
        mounts: d
            .mounts
            .into_iter()
            .map(|m| ContainerMount {
                mount_type: m.r#type,
                source: m.source,
                destination: m.destination,
                mode: m.mode,
                rw: m.rw,
            })
            .collect(),
        networks: d
            .networks
            .into_iter()
            .map(|n| ContainerNetworkAttachment {
                network_name: n.network_name,
                ip_address: n.ip_address,
                gateway: n.gateway,
                mac_address: n.mac_address,
            })
            .collect(),
        env: d
            .env
            .into_iter()
            .map(|e| ContainerEnvVar {
                key: e.key,
                value: e.value,
                sensitive: e.sensitive,
            })
            .collect(),
        labels: d.labels,
    }
}

pub fn map_host_metrics(server_id: &str, f: HostMetricsResponse) -> HostMetricsFrame {
    let has_agent_telemetry =
        f.agent_rss_bytes > 0 || f.agent_memory_limit_bytes > 0 || f.agent_goroutines > 0;
    HostMetricsFrame {
        server_id: server_id.to_string(),
        timestamp: unix_ms_to_rfc3339(f.timestamp_unix_ms),
        cpu_percent: f.cpu_percent,
        load_avg1: f.load_avg_1,
        load_avg5: f.load_avg_5,
        load_avg15: f.load_avg_15,
        memory_used_bytes: f.memory_used_bytes,
        memory_total_bytes: f.memory_total_bytes,
        swap_used_bytes: f.swap_used_bytes,
        swap_total_bytes: f.swap_total_bytes,
        disk_used_bytes: f.disk_used_bytes,
        disk_total_bytes: f.disk_total_bytes,
        network_rx_bytes_per_sec: f.network_rx_bytes_per_sec,
        network_tx_bytes_per_sec: f.network_tx_bytes_per_sec,
        agent_rss_bytes: (f.agent_rss_bytes > 0).then_some(f.agent_rss_bytes),
        agent_cpu_percent: has_agent_telemetry.then_some(f.agent_cpu_percent),
        agent_memory_limit_bytes: (f.agent_memory_limit_bytes > 0)
            .then_some(f.agent_memory_limit_bytes),
        agent_goroutines: (f.agent_goroutines > 0).then_some(f.agent_goroutines),
    }
}

pub fn map_container_stats(f: ContainerStatsResponse) -> ContainerStatsFrame {
    ContainerStatsFrame {
        container_id: f.container_id,
        timestamp: unix_ms_to_rfc3339(f.timestamp_unix_ms),
        cpu_percent: f.cpu_percent,
        memory_used_bytes: f.memory_used_bytes,
        memory_limit_bytes: f.memory_limit_bytes,
        network_rx_bytes_per_sec: f.network_rx_bytes_per_sec,
        network_tx_bytes_per_sec: f.network_tx_bytes_per_sec,
        block_read_bytes_per_sec: f.block_read_bytes_per_sec,
        block_write_bytes_per_sec: f.block_write_bytes_per_sec,
    }
}

pub fn map_image_summary(img: ImageSummary) -> DockerImage {
    DockerImage {
        id: img.id,
        repo_tags: img.repo_tags,
        repo_digests: img.repo_digests,
        size_bytes: img.size_bytes,
        created_at: unix_ms_to_rfc3339(img.created_at_unix_ms),
        containers_count: img.containers_count,
        container_names: img.container_names,
        dangling: img.dangling,
        architecture: (!img.architecture.is_empty()).then_some(img.architecture),
        os: (!img.os.is_empty()).then_some(img.os),
        labels: img.labels,
    }
}

pub fn map_image_pull_progress(server_id: &str, p: ProtoImagePullProgress) -> ImagePullProgress {
    let progress_detail = (p.current > 0 || p.total > 0).then_some(ImagePullProgressDetail {
        current: p.current,
        total: p.total,
    });
    ImagePullProgress {
        status: p.status,
        id: (!p.id.is_empty()).then_some(p.id),
        progress_detail,
        done: p.done,
        error: p.error.map(|e| map_agent_error(server_id, e)),
    }
}

pub fn map_volume_summary(v: VolumeSummary) -> DockerVolume {
    DockerVolume {
        name: v.name,
        driver: v.driver,
        mountpoint: v.mountpoint,
        scope: v.scope,
        created_at: unix_ms_to_rfc3339(v.created_at_unix_ms),
        in_use_by: v
            .in_use_by
            .into_iter()
            .map(|r| DockerVolumeContainerRef {
                id: r.id,
                name: r.name,
                destination: r.destination,
                rw: r.rw,
            })
            .collect(),
        size_bytes: (v.size_bytes > 0).then_some(v.size_bytes),
        labels: v.labels,
    }
}

pub fn map_network_summary(n: NetworkSummary) -> DockerNetwork {
    DockerNetwork {
        id: n.id,
        name: n.name,
        driver: n.driver,
        scope: n.scope,
        internal: n.internal,
        is_built_in: n.is_built_in,
        subnet: (!n.subnet.is_empty()).then_some(n.subnet),
        gateway: (!n.gateway.is_empty()).then_some(n.gateway),
        created_at: unix_ms_to_rfc3339(n.created_at_unix_ms),
        containers: n
            .containers
            .into_iter()
            .map(|c| DockerNetworkContainer {
                container_id: c.container_id,
                container_name: c.container_name,
                ipv4_address: c.ipv4_address,
                mac_address: c.mac_address,
            })
            .collect(),
        labels: n.labels,
    }
}

pub fn map_docker_event(
    server_id: &str,
    server_name: &str,
    ev: ProtoDockerEvent,
) -> DockerEvent {
    let event_type = match ev.r#type.as_str() {
        "container" | "image" | "volume" | "network" => ev.r#type,
        _ => "container".to_string(),
    };
    DockerEvent {
        id: ev.id,
        server_id: server_id.to_string(),
        server_name: server_name.to_string(),
        event_type,
        action: ev.action,
        actor_name: ev.actor_name,
        actor_id: ev.actor_id,
        timestamp: unix_ms_to_rfc3339(ev.timestamp_unix_ms),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::AppErrorCode;
    use crate::proto::hako::v1::ErrorCode as ProtoErrorCode;

    #[test]
    fn maps_health_and_container_summary_accurately() {
        let down = map_health_response(
            "srv-1",
            HealthCheckResponse {
                agent_reachable: true,
                docker_reachable: false,
                agent_version: "0.1.0".to_string(),
                docker_version: String::new(),
                docker_error: Some(ProtoAgentError {
                    code: ProtoErrorCode::DockerUnavailable as i32,
                    message: "socket missing".to_string(),
                    retryable: true,
                    details: Default::default(),
                }),
                checked_at_unix_ms: 1_700_000_000_000,
                agent_metrics: Some(crate::proto::hako::v1::AgentProcessMetrics {
                    rss_bytes: 18 * 1024 * 1024,
                    cpu_percent: 0.4,
                    memory_limit_bytes: 36 * 1024 * 1024,
                    goroutines: 14,
                }),
            },
            Some(12),
        );
        assert_eq!(down.state, ConnectionState::DockerUnavailable);
        assert!(down.agent_reachable);
        assert!(!down.docker_reachable);
        assert_eq!(down.agent_metrics.as_ref().map(|m| m.goroutines), Some(14));

        let host_frame = map_host_metrics(
            "srv-1",
            HostMetricsResponse {
                timestamp_unix_ms: 1_700_000_000_000,
                cpu_percent: 25.0,
                load_avg_1: 0.5,
                load_avg_5: 0.4,
                load_avg_15: 0.3,
                memory_used_bytes: 1024,
                memory_total_bytes: 4096,
                swap_used_bytes: 0,
                swap_total_bytes: 0,
                disk_used_bytes: 2048,
                disk_total_bytes: 8192,
                network_rx_bytes_per_sec: 100.0,
                network_tx_bytes_per_sec: 50.0,
                agent_rss_bytes: 16 * 1024 * 1024,
                agent_cpu_percent: 0.25,
                agent_memory_limit_bytes: 36 * 1024 * 1024,
                agent_goroutines: 12,
            },
        );
        assert_eq!(host_frame.agent_rss_bytes, Some(16 * 1024 * 1024));
        assert_eq!(host_frame.agent_cpu_percent, Some(0.25));
        assert_eq!(host_frame.agent_goroutines, Some(12));
        assert_eq!(
            down.error.as_ref().map(|e| e.code),
            Some(AppErrorCode::DockerUnavailable)
        );

        let ctr = map_container_summary(ContainerSummary {
            id: "abc123".to_string(),
            name: "api".to_string(),
            image: "nginx:alpine".to_string(),
            state: ProtoContainerState::Running as i32,
            status: "Up 2 hours".to_string(),
            cpu_percent: 4.5,
            memory_used_bytes: 1024,
            memory_limit_bytes: 4096,
            ports: vec![ProtoContainerPort {
                private_port: 80,
                public_port: 8080,
                protocol: "tcp".to_string(),
                ip: "0.0.0.0".to_string(),
            }],
            created_at_unix_ms: 1_700_000_000_000,
            compose_project: "web".to_string(),
            compose_service: "api".to_string(),
        });
        assert_eq!(ctr.state, ContainerState::Running);
        assert_eq!(ctr.ports[0].public_port, Some(8080));
        assert_eq!(ctr.compose_project.as_deref(), Some("web"));
    }

    #[test]
    fn maps_milestone2_resources_and_events_accurately() {
        let img = map_image_summary(ImageSummary {
            id: "sha256:abc".to_string(),
            repo_tags: vec![],
            repo_digests: vec!["<none>@sha256:abc".to_string()],
            size_bytes: 1024,
            created_at_unix_ms: 1_700_000_000_000,
            containers_count: 0,
            container_names: vec![],
            dangling: true,
            architecture: "amd64".to_string(),
            os: "linux".to_string(),
            labels: Default::default(),
        });
        assert!(img.dangling);
        assert_eq!(img.architecture.as_deref(), Some("amd64"));
        assert_eq!(img.os.as_deref(), Some("linux"));

        let pull = map_image_pull_progress(
            "srv-1",
            ProtoImagePullProgress {
                status: "Downloading".to_string(),
                id: "layer1".to_string(),
                current: 50,
                total: 100,
                done: false,
                error: None,
            },
        );
        assert_eq!(pull.progress_detail.as_ref().map(|d| (d.current, d.total)), Some((50, 100)));

        let vol = map_volume_summary(VolumeSummary {
            name: "pgdata".to_string(),
            driver: "local".to_string(),
            mountpoint: "/var/lib/docker/volumes/pgdata/_data".to_string(),
            scope: "local".to_string(),
            created_at_unix_ms: 1_700_000_000_000,
            in_use_by: vec![],
            size_bytes: 0,
            labels: Default::default(),
        });
        assert_eq!(vol.size_bytes, None);

        let net = map_network_summary(NetworkSummary {
            id: "net-1".to_string(),
            name: "app-net".to_string(),
            driver: "bridge".to_string(),
            scope: "local".to_string(),
            internal: true,
            is_built_in: false,
            subnet: "172.20.0.0/16".to_string(),
            gateway: String::new(),
            created_at_unix_ms: 1_700_000_000_000,
            containers: vec![],
            labels: Default::default(),
        });
        assert_eq!(net.subnet.as_deref(), Some("172.20.0.0/16"));
        assert_eq!(net.gateway, None);

        let evt = map_docker_event(
            "srv-1",
            "prod-eu-1",
            ProtoDockerEvent {
                id: "evt-1".to_string(),
                r#type: "image".to_string(),
                action: "pull".to_string(),
                actor_name: "redis:7-alpine".to_string(),
                actor_id: "redis:7-alpine".to_string(),
                timestamp_unix_ms: 1_700_000_000_000,
            },
        );
        assert_eq!(evt.server_name, "prod-eu-1");
        assert_eq!(evt.event_type, "image");
    }
}
