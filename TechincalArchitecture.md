# Remote Docker Management Platform
## Technical Architecture & Implementation Specification

**Version:** 1.2  
**Status:** Updated Architecture Specification  
**Application Type:** Cross-platform Desktop Application  
**Deployment Model:** Local-first, Hybrid Agent-based (SSH Auto-Bootstrap + Direct mTLS)

---

## 1. Project Overview

### 1.1 Objective

Build a cross-platform desktop application that enables users to monitor and manage Docker environments on remote Linux servers without requiring a centralized cloud management platform.

The desktop application communicates with an **ultra-lightweight Go agent** on each remote server using a **hybrid transport model**:
- **SSH Mode (Zero-Setup Default):** Discovers hosts from the user's local `~/.ssh/config` (supporting keys, `ssh-agent`, and `ProxyJump`), automatically deploys the tiny static Go agent on first connect, and tunnels gRPC over SSH (`--stdio`).
- **Direct mTLS Mode (Persistent Daemon):** Connects directly over TCP/mTLS (`:9443`) to a `systemd`-managed agent for environments where SSH access is disabled or multi-user RBAC is required.

The application provides a unified interface for managing multiple remote Docker servers.

### 1.2 Core Objectives

- Monitor remote server health and resource utilization.
- Discover and manage Docker containers.
- Manage Docker images, volumes, and networks.
- Start, stop, restart, and inspect containers.
- Access live container logs.
- Execute interactive commands inside containers.
- Monitor Docker events.
- Execute explicitly authorized host-level administrative operations.
- Manage multiple remote servers from one desktop application via `~/.ssh/config` discovery or direct mTLS enrollment.
- Operate without a mandatory cloud service or centralized backend.

### 1.3 Non-Goals

The initial release will not include:

- Kubernetes orchestration.
- Cloud-based server management.
- Multi-tenant SaaS functionality.
- General-purpose interactive SSH shell management (SSH is used solely as an authenticated bootstrap and RPC tunnel for the Docker agent).
- Remote desktop functionality.
- Automated infrastructure provisioning.
- Full Docker Compose project deployment management.
- Container image registry hosting.

These capabilities may be considered in future releases.

---

## 2. Technology Stack

| Component | Technology | Responsibility |
|---|---|---|
| Desktop framework | Tauri 2 | Native application runtime |
| Frontend | Vue 3 | Application interface |
| Language | TypeScript | Frontend type safety |
| Frontend build | Vite | Development and bundling |
| UI styling | Tailwind CSS | Design system |
| UI components | shadcn-vue | Reusable components |
| Desktop backend | Rust | Local application core & SSH/gRPC client |
| Remote agent | Go | Ultra-lightweight remote server operations |
| RPC framework | gRPC | Desktop-agent communication |
| Serialization | Protocol Buffers | Communication contracts |
| Transport security | SSH (keys / `ssh-agent`) & TLS 1.3 / mTLS | Authentication and encryption |
| Database | SQLite | Local application persistence |
| Database access | SQLx | Rust database integration |
| Container interface | Slim Docker Engine HTTP/Unix client | Minimal-footprint Docker management |
| Host metrics | Direct Linux `/proc` & `statfs` readers | Zero-bloat system monitoring |
| Interactive terminal | xterm.js | Terminal interface |
| Charts | Apache ECharts | Resource visualization |
| Logging | tracing / slog | Application and agent logging |

### 2.1 Architectural Technology Decisions

**Tauri 2 + Vue 3**

The frontend handles presentation and user interaction. Tauri provides native application capabilities and a secure bridge between Vue and Rust.

**Rust desktop core**

Rust owns:
- `~/.ssh/config` discovery and SSH tunnel/bootstrap lifecycle.
- Server connection management.
- gRPC client lifecycle (over SSH `--stdio` stream or mTLS TCP).
- Certificate and credential handling.
- SQLite persistence.
- Local stream/event distribution (`Channel<T>`).
- Native application integration.

**Go remote agent**

Go provides:
- Ultra-lightweight static binary (`CGO_ENABLED=0`, stripped, zero heavy SDK bloat) for fast SSH auto-upload.
- Dual transport support (`--stdio` for ephemeral SSH tunneling; `serve` for persistent mTLS daemon).
- Direct Docker Unix socket HTTP integration.
- On-demand, lazy metric collection.
- Streaming RPC handlers.
- Cross-compilation for `linux/amd64` and `linux/arm64`.

The initial agent target is Linux with Docker Engine.

---

## 3. High-Level Architecture

### 3.1 Architecture Diagram

```mermaid
flowchart TB
    subgraph Desktop["User Machine - Desktop Application"]
        UI["Vue 3 + TypeScript"]
        TAURI["Tauri 2 Runtime"]
        CORE["Rust Application Core"]
        DB[("SQLite")]
        KEYCHAIN["OS Credential Store"]
        SSHCFG["~/.ssh/config + ssh-agent"]

        UI <-->|Tauri IPC / Channels| TAURI
        TAURI <--> CORE
        CORE <--> DB
        CORE <--> KEYCHAIN
        CORE <--> SSHCFG
    end

    subgraph ServerA["Remote Server A (SSH Zero-Setup Mode)"]
        SSHD_A["OpenSSH Server"]
        AGENT_A["Go Agent (--stdio)"]
        DOCKER_A["Docker Unix Socket"]

        SSHD_A <-->|stdin/stdout| AGENT_A
        AGENT_A --> DOCKER_A
    end

    subgraph ServerB["Remote Server B (Direct mTLS Daemon Mode)"]
        AGENT_B["Go Agent (systemd :9443)"]
        DOCKER_B["Docker Unix Socket"]

        AGENT_B --> DOCKER_B
    end

    CORE <-->|gRPC over SSH Channel| SSHD_A
    CORE <-->|gRPC over mTLS| AGENT_B
```

### 3.2 Connection Model

The application supports two direct, serverless connection models using the exact same `dockview.v1` gRPC protocol:

```text
Mode A (SSH Zero-Setup):
Desktop App --[SSH + ProxyJump + ssh-agent]--> sshd --> dockview-agent --stdio --> Docker Socket

Mode B (Direct mTLS Daemon):
Desktop App --[TLS 1.3 + Client Cert :9443]--> dockview-agent serve --> Docker Socket
```

There is no mandatory central API server. Each desktop installation independently manages its server connections.

### 3.3 Network Requirements

**Mode A — SSH Transport (Zero-Setup Default):**

| Parameter | Value |
|---|---|
| Protocol | TCP (SSH, default port 22 or `~/.ssh/config`) |
| Tunneling | `ProxyJump` / bastion hosts supported automatically |
| Agent listener | None (`--stdio` over SSH exec channel) |
| Authentication | SSH keys / `ssh-agent` / hardware keys |
| Server setup | Automatic binary upload on first connect |

**Mode B — Direct mTLS Daemon Transport:**

| Parameter | Value |
|---|---|
| Protocol | TCP (default port `9443`) |
| Transport | HTTP/2 over TLS 1.3 |
| Authentication | Mutual TLS (`authorized_clients.json` + RBAC) |
| Server setup | `systemd` service + one-time enrollment token |
| Inbound SSH | Not required |

**Networking note:** Mode A works behind NAT/bastions wherever SSH reaches; Mode B requires direct TCP reachability to port `9443` (public IP, firewall rule, or VPN).

---

## 4. Component Architecture

### 4.1 Desktop Application

The desktop application consists of four primary layers.

#### Presentation Layer

Vue 3 handles:

- Navigation.
- Dashboard rendering.
- Server selection.
- Container management.
- Terminal interaction.
- Log visualization.
- Resource charts.
- User preferences.

#### Tauri IPC Layer

Provides a controlled interface between Vue and Rust.

Example commands:

```text
server_add
server_remove
server_connect
server_disconnect
container_list
container_start
container_stop
container_restart
container_inspect
terminal_open
terminal_write
terminal_resize
terminal_close
```

Commands should use typed request and response structures.

#### Application Core

Rust is responsible for:

- Connection registry.
- gRPC client management.
- RPC timeout and retry policies.
- Certificate management.
- SQLite repositories.
- Event subscriptions.
- Local state management.

#### Infrastructure Layer

Contains:

- gRPC transport.
- SQLite.
- OS credential store.
- Filesystem operations.
- Native notifications.
- Application logging.

### 4.2 Remote Agent

The Go agent is installed independently on each remote server.

Its responsibilities:

1. Authenticate desktop clients.
2. Expose Docker management RPCs.
3. Collect host metrics.
4. Retrieve Docker information.
5. Stream container logs.
6. Stream Docker events.
7. Manage interactive container execution.
8. Enforce operation authorization.
9. Maintain agent health information.
10. Record relevant security audit events.

The agent should not depend on a central backend.

---

## 5. Go Agent Architecture

### 5.1 Repository & Internal Modules

The repository uses a **proto-first monorepo** layout so Go and Rust always build from the same versioned contracts:

```text
dockview/
├── proto/dockview/v1/          # Single source of truth (.proto contracts via buf/protoc)
├── agent/                      # Standalone Go module (static Linux binary)
└── desktop/                    # Tauri 2 (Rust src-tauri/) + Vue 3 / TypeScript / Vite
```

Go agent internal structure:

```text
agent/
├── cmd/
│   └── agent/
│       └── main.go
│
├── internal/
│   ├── server/
│   │   ├── grpc.go
│   │   ├── stdio.go            # Bidirectional stdin/stdout net.Conn adapter for SSH mode
│   │   ├── interceptors.go
│   │   └── health.go
│   │
│   ├── security/
│   │   ├── tls.go
│   │   ├── enrollment.go
│   │   ├── authentication.go
│   │   ├── authorization.go
│   │   └── certificates.go
│   │
│   ├── docker/
│   │   ├── client.go
│   │   ├── containers.go
│   │   ├── images.go
│   │   ├── volumes.go
│   │   ├── networks.go
│   │   ├── stats.go
│   │   ├── logs.go
│   │   └── events.go
│   │
│   ├── metrics/
│   │   ├── hub.go
│   │   ├── collector.go
│   │   ├── cpu.go
│   │   ├── memory.go
│   │   ├── disk.go
│   │   ├── network.go
│   │   └── system.go
│   │
│   ├── terminal/
│   │   ├── session.go
│   │   ├── exec.go
│   │   └── resize.go
│   │
│   ├── executor/
│   │   ├── policy.go
│   │   └── command.go
│   │
│   ├── audit/
│   │   └── logger.go
│   │
│   ├── gen/                    # Generated Go protobuf & gRPC stubs
│   └── config/
│       └── config.go
│
├── configs/
├── deployments/
└── go.mod
```

### 5.2 Docker Engine Integration (Slim Unix-Socket Client)

To keep the Go binary minimal for instant SSH auto-upload (target **~6–10 MB** static binary, **~2–4 MB** compressed), avoid pulling the full `github.com/docker/docker/client` SDK and its heavy transitive dependency tree (`opentelemetry`, `containerd`, `distribution`).

Instead, implement a **slim, typed Docker Engine REST client** directly over Go's stdlib `net/http` + `net.Dial("unix", "/var/run/docker.sock")`:

```go
transport := &http.Transport{
    DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
        return (&net.Dialer{}).DialContext(ctx, "unix", socketPath)
    },
}
httpClient := &http.Client{Transport: transport}
```

For interactive exec (`ContainerExecAttach`) and raw streaming, dial the Unix socket directly and send an HTTP `Upgrade: tcp` request, giving zero-copy piping with minimal memory overhead.

The agent communicates with Docker exclusively through its local Unix socket (supporting both rootful `/var/run/docker.sock` and rootless `$XDG_RUNTIME_DIR/docker.sock`). Never expose Docker's unauthenticated TCP API.

### 5.3 Container Operations

Implement the following operations:

| Operation | Docker API capability |
|---|---|
| List containers | ContainerList |
| Inspect container | ContainerInspect |
| Start | ContainerStart |
| Stop | ContainerStop |
| Restart | ContainerRestart |
| Pause | ContainerPause |
| Unpause | ContainerUnpause |
| Remove | ContainerRemove |
| Container stats | ContainerStats |
| Container logs | ContainerLogs |
| Execute command | ContainerExecCreate |
| Attach execution | ContainerExecAttach |
| Resize terminal | ContainerExecResize |

### 5.4 Image Management

Implement:

- ImageList
- ImageInspect
- ImagePull
- ImageRemove
- ImageTag
- ImagePrune

Image pulls must support progress streaming.

### 5.5 Volume Management

Implement:

- VolumeList
- VolumeInspect
- VolumeCreate
- VolumeRemove
- VolumePrune

Volume removal must require confirmation because it can cause permanent data loss.

### 5.6 Network Management

Implement:

- NetworkList
- NetworkInspect
- NetworkCreate
- NetworkRemove
- NetworkConnect
- NetworkDisconnect

### 5.7 Host Metrics Collection

To keep binary size and syscalls minimal on Linux, read host telemetry directly from Linux `/proc` and `syscall.Statfs` (or strictly scoped `gopsutil/v4` Linux subpackages without cross-OS bloat).

Collect:

| Metric | Source |
|---|---|
| CPU usage & core count | `/proc/stat` |
| Memory & swap utilization | `/proc/meminfo` |
| Disk usage | `syscall.Statfs` |
| Disk I/O | `/proc/diskstats` |
| Network traffic | `/proc/net/dev` |
| Load average | `/proc/loadavg` |
| Uptime & OS info | `/proc/uptime`, `/etc/os-release`, `uname` |

Suggested default collection intervals:

| Metric | Interval |
|---|---|
| CPU | 2 seconds |
| Memory | 5 seconds |
| Disk usage | 30 seconds |
| Disk I/O | 5 seconds |
| Network | 5 seconds |
| System information | 60 seconds |

Intervals must be configurable. **Lazy initialization:** in `--stdio` mode, do not spawn background metric tickers unless a client subscribes to host metrics.

### 5.8 Shared Metrics & Container Stats Hub

Collect per-container metrics:

- CPU usage.
- Memory usage.
- Memory limit.
- Memory percentage.
- Network RX/TX.
- Block I/O.
- Container state.

Do **not** open one unbounded Docker `ContainerStats(stream=true)` call per container or multiply OS metric polling per connected desktop client. Instead, route all telemetry through a central **Metrics & Stats Hub**:

1. **Host Metrics Fan-Out:** A single background sampler per configured interval (started lazily on first subscriber, stopped when subscriber count hits zero) writes the latest immutable host snapshot to an atomic pointer; `StreamHostMetrics` subscribers read snapshots without duplicating `/proc` reads.
2. **On-Demand Container Stats Registry:** Track reference-counted subscriptions keyed by active `(client_id, container_id_set)` so stats are collected **only** for containers currently visible or pinned in an active UI view.
3. **Bounded Worker Pool:** Collect container stats via a bounded worker pool (e.g., max 8 concurrent Docker stats calls) with strict per-call timeouts and context cancellation.
4. **Coalesced Backpressure:** Deliver stats and host metrics to each subscriber via a size-1 coalescing (drop-oldest) channel so slow clients never backpressure the collector.

### 5.9 Agent Execution Modes & Lifecycle

Compile one static binary (`CGO_ENABLED=0`, `-ldflags="-s -w"`, `-trimpath`) supporting two transport modes:

- **`dockview-agent --stdio` (SSH Ephemeral Mode):**
  - Wraps `os.Stdin` / `os.Stdout` as a `net.Conn` for the gRPC HTTP/2 server (zero open TCP ports, zero TLS overhead inside the SSH tunnel).
  - Bypasses mTLS because SSH already authenticated the session; logs to `stderr` or syslog.
  - Exits cleanly as soon as `stdin` hits EOF (desktop closed or SSH dropped), leaving **zero** lingering background processes or memory on the server.
- **`dockview-agent serve` (Direct mTLS Daemon Mode):**
  - Runs as a hardened `systemd` service (`NoNewPrivileges=true`, `ProtectSystem=strict`, `PrivateTmp=true`, scoped `ReadWritePaths=/var/lib/dockview-agent`) listening on TCP `:9443`.
  - Starts automatically after reboot and restarts after unexpected failures.
  - Exposes independent health status distinguishing **Agent healthy** vs. **Docker daemon reachable**.
  - Supports graceful shutdown (draining active gRPC streams and closing Docker exec sessions), log rotation, controlled configuration reload, and protocol capability negotiation.

### 5.10 Memory Budget & GC Tuning (12–40 MB Typical, 50 MB Hard Ceiling)

To keep the Go agent consistently within **12–40 MB RSS** under normal load and strictly bounded under a **50 MB hard ceiling**, enforce the following runtime and allocation rules:

- **Go GC & Memory Ceiling:** Set `debug.SetMemoryLimit(36 << 20)` (`36 MiB` soft runtime limit, leaving headroom for stacks/runtime pages under the 50 MB RSS ceiling) and `GOGC=50` (overridable via `GOMEMLIMIT` / `GOGC` env vars), plus `MemoryMax=50M` in the `systemd` unit for daemon mode.
- **Slim Docker JSON Structs:** Decode Docker REST responses into minimal fixed structs containing only required fields (skipping large unused nested fields like `GraphDriver` or full `Config` during `ListContainers`), avoiding `map[string]any` allocations.
- **Buffer Pooling:** Reuse `bufio.Reader` and `io.CopyBuffer` chunks (`4–8 KB`) via `sync.Pool` for container logs, stats parsing, and `exec` streams.
- **Tuned gRPC / HTTP/2 Buffers:** Configure `grpc.InitialWindowSize(64 * 1024)`, `grpc.InitialConnWindowSize(64 * 1024)`, `grpc.ReadBufferSize(8 * 1024)`, and `grpc.WriteBufferSize(8 * 1024)` to prevent multi-MB per-stream frame buffering.
- **Stateless Streaming:** Store zero log history or metric ring buffers on the agent; stream directly through bounded channels and let the desktop hold history.

---

## 6. Communication Protocol

### 6.1 Protocol Selection

Use gRPC with Protocol Buffers generated from `proto/dockview/v1/` (via `buf`/`protoc` for Go and `tonic-build`/`prost` for Rust).

Reasons:

- Strongly typed, versioned communication contracts.
- HTTP/2 multiplexing over a single connection per server.
- True bidirectional streaming for interactive terminals.
- Efficient binary serialization.
- Streaming Docker logs, pull progress, stats, and events.

Use Tauri's Rust backend as the gRPC client. Vue must never connect directly to the agent.

### 6.2 Protocol Definitions

Split the `dockview.v1` contract into focused services covering the full capability surface:

```protobuf
syntax = "proto3";

package dockview.v1;

service EnrollmentService {
  rpc Enroll(EnrollRequest) returns (EnrollResponse);
}

service SystemService {
  rpc GetAgentInfo(AgentInfoRequest) returns (AgentInfoResponse);
  rpc HealthCheck(HealthCheckRequest) returns (HealthCheckResponse);
  rpc GetHostMetrics(HostMetricsRequest) returns (HostMetricsResponse);
  rpc StreamHostMetrics(HostMetricsRequest) returns (stream HostMetricsResponse);
  rpc StreamDockerEvents(DockerEventsRequest) returns (stream DockerEvent);
}

service ContainerService {
  rpc ListContainers(ContainerListRequest) returns (ContainerListResponse);
  rpc InspectContainer(ContainerInspectRequest) returns (ContainerInspectResponse);
  rpc ContainerAction(ContainerActionRequest) returns (ContainerActionResponse);
  rpc StreamContainerStats(ContainerStatsRequest) returns (stream ContainerStatsResponse);
  rpc StreamContainerLogs(ContainerLogsRequest) returns (stream ContainerLogBatch);
}

service ImageService {
  rpc ListImages(ImageListRequest) returns (ImageListResponse);
  rpc InspectImage(ImageInspectRequest) returns (ImageInspectResponse);
  rpc PullImage(ImagePullRequest) returns (stream ImagePullProgress);
  rpc TagImage(ImageTagRequest) returns (ImageTagResponse);
  rpc RemoveImage(ImageRemoveRequest) returns (ImageRemoveResponse);
  rpc PruneImages(ImagePruneRequest) returns (ImagePruneResponse);
}

service VolumeService {
  rpc ListVolumes(VolumeListRequest) returns (VolumeListResponse);
  rpc InspectVolume(VolumeInspectRequest) returns (VolumeInspectResponse);
  rpc CreateVolume(VolumeCreateRequest) returns (VolumeCreateResponse);
  rpc RemoveVolume(VolumeRemoveRequest) returns (VolumeRemoveResponse);
  rpc PruneVolumes(VolumePruneRequest) returns (VolumePruneResponse);
}

service NetworkService {
  rpc ListNetworks(NetworkListRequest) returns (NetworkListResponse);
  rpc InspectNetwork(NetworkInspectRequest) returns (NetworkInspectResponse);
  rpc CreateNetwork(NetworkCreateRequest) returns (NetworkCreateResponse);
  rpc RemoveNetwork(NetworkRemoveRequest) returns (NetworkRemoveResponse);
  rpc ConnectNetwork(NetworkConnectRequest) returns (NetworkConnectResponse);
  rpc DisconnectNetwork(NetworkDisconnectRequest) returns (NetworkDisconnectResponse);
}

service TerminalService {
  rpc OpenTerminal(stream TerminalClientMessage) returns (stream TerminalServerMessage);
}

service HostCommandService {
  rpc ExecuteHostCommand(HostCommandRequest) returns (HostCommandResponse);
}
```

All RPCs include `RequestMeta` (request ID, client timestamp) and return structured errors mapped to the standard categories in [Section 13.5](#135-error-model). List RPCs support pagination and explicit filter parameters.

### 6.3 Container Actions

Use a typed enum instead of passing arbitrary Docker operation strings.

```protobuf
enum ContainerActionType {
  CONTAINER_ACTION_UNSPECIFIED = 0;
  CONTAINER_START = 1;
  CONTAINER_STOP = 2;
  CONTAINER_RESTART = 3;
  CONTAINER_PAUSE = 4;
  CONTAINER_UNPAUSE = 5;
  CONTAINER_REMOVE = 6;
}

message ContainerActionRequest {
  string container_id = 1;
  ContainerActionType action = 2;
  int64 timeout_seconds = 3;
  bool force = 4;
}
```

The agent must validate every action and enforce authorization before invoking Docker.

### 6.4 Interactive Terminal Protocol

Use a **true bidirectional streaming RPC** (`stream TerminalClientMessage` / `stream TerminalServerMessage`).

Message types:

```protobuf
message TerminalOpenRequest {
  string container_id = 1;
  repeated string command = 2;
  string user = 3;
  uint32 cols = 4;
  uint32 rows = 5;
}

message TerminalInput {
  bytes data = 1;
}

message TerminalResize {
  uint32 cols = 1;
  uint32 rows = 2;
}

message TerminalClose {}

message TerminalExit {
  int32 exit_code = 1;
}

message TerminalError {
  string code = 1;
  string message = 2;
}

message TerminalClientMessage {
  oneof payload {
    TerminalOpenRequest open = 1;
    TerminalInput input = 2;
    TerminalResize resize = 3;
    TerminalClose close = 4;
  }
}

message TerminalServerMessage {
  oneof payload {
    bytes output = 1;
    TerminalExit exit = 2;
    TerminalError error = 3;
    TerminalClose closed = 4;
  }
}
```

The first message sent by the client must be `TerminalOpenRequest`; subsequent messages carry `TerminalInput`, `TerminalResize`, or `TerminalClose`.

Terminal functionality uses Docker `ContainerExecCreate` + `ContainerExecAttach` (TTY mode) + `ContainerExecResize` rather than SSH.

Requirements:

- Interactive shell support.
- Raw byte `stdout`/`stderr` forwarding (TTY multiplexed).
- Terminal resize.
- Exit code reporting.
- Immediate exec process cancellation on stream EOF/disconnect.
- Idle timeout.
- Maximum session duration.
- Proper cleanup after disconnect (reaping orphaned shells).

Do not enable privileged containers or host namespaces by default.

### 6.5 Streaming Protocols

Use server streaming for:

- Host metrics (`StreamHostMetrics`).
- Container statistics (`StreamContainerStats` for explicit `container_ids`).
- Container logs (`StreamContainerLogs` returning batched `ContainerLogBatch` entries with bounded `tail` defaults).
- Image pull progress (`PullImage`).
- Docker events (`StreamDockerEvents`).

Use bidirectional streaming for:

- Interactive terminals (`OpenTerminal`).

Enforce flow control, per-client stream limits (e.g., max 10 concurrent log streams), cancellation, reconnect handling, and bounded ring/coalescing buffers.

---

## 7. Connection and Enrollment

### 7.1 Connection & Enrollment Modes

#### 7.1A SSH Zero-Setup Mode (`~/.ssh/config` Discovery & Auto-Bootstrap)

1. Desktop parses `~/.ssh/config` (and included config files) to list configured host aliases, `HostName`, `User`, `Port`, `IdentityFile`, and `ProxyJump` settings.
2. User selects a host from the list (or enters a custom `user@host`)—no server pre-installation or firewall port changes required.
3. Desktop opens an SSH session using the user's `ssh-agent` / SSH keys / `ProxyJump` configuration (supporting `known_hosts` verification).
4. Desktop runs a lightweight probe (`uname -m` and `~/.cache/dockview/dockview-agent --version`) on the remote host.
5. If missing or outdated, desktop uploads the compressed static `dockview-agent` binary (for `amd64` or `arm64`) to `~/.cache/dockview/dockview-agent`, verifies its SHA-256 checksum, and sets `chmod 700`.
6. Desktop executes `dockview-agent --stdio` inside an SSH exec channel and wraps the channel's `stdin`/`stdout` as a `tokio::io::{AsyncRead, AsyncWrite}` stream for `tonic` gRPC.
7. Because SSH already authenticated the Linux user, mTLS is skipped on `--stdio`; `HostCommandService` remains disabled by default unless explicitly opted in.

#### 7.1B Direct mTLS Daemon Enrollment (No-SSH / RBAC Mode)

To avoid a chicken-and-egg TLS failure before a desktop's client certificate is trusted, the daemon listener uses **TLS 1.3 with `tls.VerifyClientCertIfGiven`** and enforces the authentication boundary inside gRPC unary and stream interceptors:

1. User installs `dockview-agent` on the server as a `systemd` service; the agent generates its own server keypair/certificate (or loads user-provided TLS certs).
2. User runs `dockview-agent enroll --role <role>` on the server, which generates a high-entropy, short-lived, single-use enrollment token and prints both the **enrollment token** and the **agent server certificate SHA-256 fingerprint** (or a single pairing URI).
3. In the desktop app, the user adds the server (host, port, token, and expected server fingerprint).
4. Desktop generates a local ECDSA P-256 client keypair/certificate (stored in the OS credential store, never SQLite).
5. Desktop connects via TLS 1.3 and verifies the server certificate's SHA-256 fingerprint out-of-band (TOFU + explicit user confirmation on mismatch).
6. Desktop calls `EnrollmentService.Enroll` with the enrollment token and its client certificate/public key (rate-limited, e.g. max 5 failed attempts/minute).
7. Agent validates the token, records the client certificate SHA-256 fingerprint and assigned RBAC role in `authorized_clients.json`, and invalidates the one-time token.
8. Desktop pins the server certificate fingerprint in the OS credential store and persists the server profile in SQLite.
9. All subsequent RPCs on non-enrollment services (`SystemService`, `ContainerService`, `ImageService`, `VolumeService`, `NetworkService`, `TerminalService`, `HostCommandService`) require a verified mTLS peer leaf certificate present and active in `authorized_clients.json`.

### 7.2 Certificate Management

Use an explicit pin-based trust model (no shared static certificates across installations):

- Each agent has its own server certificate; its SHA-256 fingerprint is pinned by the desktop in the OS credential store.
- Each desktop installation generates its own ECDSA P-256 client certificate (private key stored in the OS Keychain, never in SQLite).
- Client certificates can be revoked immediately by the agent administrator (`dockview-agent revoke <fingerprint>`), which rejects new RPCs and terminates active streams for that identity.
- Agent server certificates can be rotated with explicit fingerprint re-verification or signed CA continuity.
- Certificate fingerprints can be inspected in both the desktop UI and agent CLI.

A one-time enrollment token must have an expiration time (e.g., 10 minutes), single-use enforcement, brute-force rate limiting, and cryptographic entropy (>= 128 bits).

### 7.3 Connection States

```text
DISCONNECTED
    |
    v
CONNECTING
    |
    v
AUTHENTICATING
    |
    v
CONNECTED
    |
    v
DEGRADED
    |
    v
RECONNECTING
    |
    v
CONNECTED
```

Also support:

- CERTIFICATE_INVALID
- UNAUTHORIZED
- AGENT_UNAVAILABLE
- DOCKER_UNAVAILABLE
- CONNECTION_TIMEOUT

The UI must distinguish an unavailable agent from an unavailable Docker daemon.

---

## 8. Security Architecture

Security is a primary requirement because the agent controls the Docker daemon and potentially the host system.

### 8.1 Threat Model

Consider:

- Unauthorized remote clients.
- Compromised desktop installations.
- Compromised server agents.
- Network interception.
- Certificate theft.
- Malicious container images.
- Destructive Docker operations.
- Arbitrary host command execution.
- Terminal session hijacking.

### 8.2 Transport Security

Requirements:

- TLS 1.3.
- Mutual TLS.
- Certificate verification.
- Certificate rotation.
- Revocation.
- Secure randomness.
- No plaintext credentials in configuration files.

### 8.3 Authorization

Implement agent-side RBAC.

Initial roles:

| Role | Permissions |
|---|---|
| Viewer | Read metrics, containers and logs |
| Operator | Viewer + start, stop and restart |
| Administrator | Full Docker management |
| Host Administrator | Host command execution and privileged administration |

Authorization must be enforced by the agent, not merely by the frontend.

### 8.4 Host Command Execution

Host-level command execution is a separate privileged capability.

It must not be implemented as an unrestricted shell exposed to every authenticated desktop client.

Initial policy:

- Disabled by default.
- Requires `Host Administrator` client role.
- Configured via a root-owned policy file (`/etc/dockview-agent/policy.yaml`).
- Direct process invocation (`exec.CommandContext`) with **no shell interpolation** (never `sh -c`).
- Executable path allowlisting (with optional SHA-256 verification) and regex-validated arguments.
- Execution timeout and bounded output size limit.
- Mandatory pre- and post-execution audit logging.
- Separate permission from Docker container operations.

For unrestricted host administration, require an explicit opt-in configuration and treat it as root-equivalent remote access.

### 8.5 Docker Socket Security

Access to `/var/run/docker.sock` is effectively root-equivalent on a typical rootful Docker installation.

Therefore:

- Protect the socket.
- Never expose it over public TCP.
- Do not give the agent more host access than necessary.
- Consider rootless Docker where operationally appropriate.
- Run the agent with dedicated service identity where feasible.
- Understand that membership in the Docker group still grants highly privileged access.

### 8.6 Audit Logging

Record:

- Client identity.
- Server identity.
- Operation.
- Target container or resource.
- Timestamp.
- Operation result.
- Failure reason.
- Session identifier.
- Source information available to the agent.

Do not record terminal passwords, private keys, or sensitive environment variables.

---

## 9. Local Database Design

Use SQLite for desktop persistence.

The database stores application state, not remote container data as the authoritative source.

### 9.1 Schema

#### servers

| Column | Type | Description |
|---|---|---|
| id | TEXT | UUID |
| name | TEXT | Display name |
| transport_mode | TEXT | `"ssh"` or `"mtls"` |
| host | TEXT | Hostname or IP |
| port | INTEGER | SSH or mTLS agent port |
| ssh_host_alias | TEXT | Optional `~/.ssh/config` Host alias |
| ssh_user | TEXT | Optional SSH username |
| certificate_id | TEXT | Credential reference (for `mtls` mode) |
| enabled | BOOLEAN | Connection enabled |
| created_at | DATETIME | Creation time |
| updated_at | DATETIME | Last update |

#### server_metadata

| Column | Type | Description |
|---|---|---|
| server_id | TEXT | Server reference |
| agent_version | TEXT | Agent version |
| docker_version | TEXT | Docker version |
| os_name | TEXT | Operating system |
| architecture | TEXT | CPU architecture |
| last_seen_at | DATETIME | Last successful connection |

#### connection_history

| Column | Type | Description |
|---|---|---|
| id | TEXT | UUID |
| server_id | TEXT | Server reference |
| status | TEXT | Connection state |
| connected_at | DATETIME | Start time |
| disconnected_at | DATETIME | End time |
| error_message | TEXT | Failure reason |

#### preferences

| Column | Type | Description |
|---|---|---|
| key | TEXT | Preference key |
| value | TEXT | Serialized value |
| updated_at | DATETIME | Update time |

#### pinned_resources

| Column | Type | Description |
|---|---|---|
| id | TEXT | UUID |
| server_id | TEXT | Server reference |
| resource_type | TEXT | Container/image/etc. |
| resource_id | TEXT | Remote resource ID |
| created_at | DATETIME | Creation time |

#### audit_history

| Column | Type | Description |
|---|---|---|
| id | TEXT | UUID |
| server_id | TEXT | Server reference |
| operation | TEXT | Operation |
| resource_id | TEXT | Target resource |
| result | TEXT | Success/failure |
| created_at | DATETIME | Timestamp |

### 9.2 Database Rules

- Use foreign keys.
- Use migrations.
- Enable WAL mode.
- Use parameterized SQL.
- Store timestamps in UTC.
- Do not store private keys directly in SQLite.
- Store credential references instead.
- Apply retention policies to historical data.
- Do not treat cached container metadata as authoritative.

### 9.3 Metrics Persistence

Use an in-memory ring buffer for live chart data.

Persist optional historical metrics locally.

Suggested retention:

- High-resolution metrics: 24 hours.
- Aggregated metrics: 30 days.
- Connection history: 90 days.
- Audit history: configurable.

These are initial defaults, not mandatory limits.

---

## 10. Frontend Architecture

### 10.1 Vue Project Structure

```text
desktop/src/
├── assets/
├── components/
│   ├── layout/
│   ├── navigation/
│   ├── dashboard/
│   ├── servers/
│   ├── containers/
│   ├── terminal/
│   ├── logs/
│   └── charts/
│
├── composables/
│   ├── useServers.ts
│   ├── useContainers.ts
│   ├── useMetrics.ts
│   ├── useTerminal.ts
│   └── useLogs.ts
│
├── features/
│   ├── dashboard/
│   ├── servers/
│   ├── containers/
│   ├── images/
│   ├── volumes/
│   ├── networks/
│   ├── terminal/
│   ├── monitoring/
│   └── settings/
│
├── stores/
│   ├── server.ts
│   ├── connection.ts
│   └── preferences.ts
│
├── services/
│   └── tauri/
│
├── types/
├── router/
├── layouts/
└── app.vue
```

### 10.2 Frontend Rules

- Use Vue 3 Composition API.
- Use `<script setup lang="ts">`.
- Strict TypeScript.
- Avoid `any`.
- Use typed IPC interfaces and Tauri v2 `Channel<T>` callbacks for per-session streams.
- Use Pinia only for low-frequency shared application state.
- Use composables for feature-specific behavior and stream lifecycle management.
- Keep business logic out of components.
- Use virtualized lists (e.g., `@tanstack/vue-virtual`) for large container/image/log collections (100+ items).
- Cancel streams (`logs_stop`, `terminal_close`, stats unsubscribe) when components unmount.

### 10.3 State Management

Recommended stores:

**Server Store**
- Registered servers.
- Selected server.
- Server metadata.
- Server connection status.

**Connection Store**
- Active RPC connection states.
- Connection errors (`AGENT_UNAVAILABLE` vs. `DOCKER_UNAVAILABLE`).
- Reconnection state.

**Preferences Store**
- Theme.
- Refresh intervals.
- Default terminal settings.
- Dashboard preferences.

Keep high-frequency data out of reactive Pinia stores: `xterm.js` owns the terminal buffer directly, and metrics/logs composables manage bounded non-reactive or shallow ring buffers.

---

## 11. UI / UX Specification

### 11.1 Design Direction

Design the application as a minimal, professional infrastructure management tool.

Design references:

- Docker Desktop: container management concepts.
- Linear: navigation and interaction patterns.
- Raycast: desktop-native workflow.
- Grafana: metrics visualization.

The interface should support dark and light themes.

### 11.2 Main Navigation

```text
Application
│
├── Overview
│
├── Servers
│   ├── All Servers
│   ├── Connected
│   └── Disconnected
│
├── Docker
│   ├── Containers
│   ├── Images
│   ├── Volumes
│   └── Networks
│
├── Monitoring
│   ├── Host Metrics
│   ├── Container Metrics
│   └── Events
│
├── Terminal
│
├── Logs
│
└── Settings
    ├── General
    ├── Appearance
    ├── Security
    ├── Certificates
    └── About
```

### 11.3 Overview Dashboard

Display:

- Total registered servers.
- Connected servers.
- Disconnected servers.
- Total running containers.
- Total stopped containers.
- Aggregate CPU utilization.
- Aggregate memory utilization.
- Recent Docker events.
- Server health status.

Aggregated metrics must indicate which servers are unavailable or excluded.

### 11.4 Server Details

Each server page should include:

**Summary**
- Hostname.
- Operating system.
- CPU architecture.
- Docker version.
- Agent version.
- Uptime.
- Connection status.

**Resources**
- CPU utilization.
- Memory utilization.
- Disk usage.
- Network traffic.

**Docker**
- Containers.
- Images.
- Volumes.
- Networks.

**Events**
- Docker lifecycle events.
- Recent management actions.

### 11.5 Container Explorer

Recommended columns:

| Column | Description |
|---|---|
| Name | Container name |
| Image | Image name |
| Status | Running/stopped |
| State | Container state |
| CPU | Current utilization |
| Memory | Current utilization |
| Created | Creation time |
| Actions | Available operations |

Support:

- Search.
- Filtering.
- Sorting.
- Bulk selection.
- Context menu.
- Container inspection drawer.

Destructive bulk operations should require explicit confirmation.

### 11.6 Container Detail

Tabs:

1. Overview.
2. Logs.
3. Terminal.
4. Statistics.
5. Inspect.

Show resource charts and relevant container configuration.

Sensitive environment variables must be masked by default.

### 11.7 Terminal

Use xterm.js.

Features:

- Interactive container shell.
- Terminal resizing.
- Session status.
- Copy and paste.
- Multiple terminal tabs.
- Session termination.
- Command output streaming.

Host terminal access should be a separately permissioned feature.

### 11.8 Responsive Desktop Layout

The application should adapt to:

- macOS.
- Windows.
- Linux.
- Different display sizes.

Optimize for desktop rather than mobile.

---

## 12. Tauri and Rust Integration

### 12.1 Rust Core Modules

```text
desktop/src-tauri/src/
├── main.rs
├── lib.rs
├── build.rs                    # tonic-build codegen from proto/dockview/v1/
│
├── commands/
│   ├── servers.rs
│   ├── containers.rs
│   ├── images.rs
│   ├── volumes.rs
│   ├── networks.rs
│   ├── terminal.rs
│   └── metrics.rs
│
├── core/
│   ├── connection_supervisor.rs # Per-server tokio actor & reconnect state machine
│   ├── stream_manager.rs        # Bounded stream registry & coalescing buffers
│   └── session_manager.rs
│
├── ssh/
│   ├── config_parser.rs         # ~/.ssh/config host discovery (ProxyJump, IdentityFile)
│   ├── bootstrap.rs             # Remote arch check & compressed agent upload
│   └── tunnel.rs                # SSH exec --stdio AsyncRead/AsyncWrite stream for tonic
│
├── grpc/
│   ├── client.rs
│   ├── transport.rs             # tonic SSH-stdio & TLS 1.3 mTLS connectors
│   └── streams.rs
│
├── database/
│   ├── connection.rs
│   ├── migrations/
│   └── repositories/
│
├── security/
│   ├── credentials.rs           # OS Keychain integration (keyring crate)
│   └── certificates.rs          # ECDSA P-256 generation & server cert pinning
│
└── models/
```

### 12.2 IPC Contract

Vue communicates with Rust through typed Tauri commands (and `tauri::ipc::Channel` for streams).

Example:

```typescript
interface Container {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
}

async function listContainers(
  serverId: string
): Promise<Container[]> {
  return invoke("container_list", {
    serverId
  });
}
```

Rust translates validated commands into typed gRPC calls on the server's `tonic` channel.

### 12.3 Stream & Event Distribution

Use **Tauri v2 `Channel<T>`** for scoped per-session streams (terminal output, container logs, image pull progress, host/container metrics) and reserve global Tauri events for low-frequency lifecycle notifications (e.g., server connection state transitions):

```text
Remote Agent (gRPC Stream)
    |
    v
Rust Stream Actor (coalesce ~16-33 ms or 16 KB)
    |
    v
Tauri v2 Channel<T> (scoped per session)
    |
    v
Vue Composable -> xterm.js / ECharts / Virtual List
```

Rules:

- Coalesce high-frequency log entries and terminal chunks in Rust before crossing the IPC boundary to avoid flooding the WebView main thread.
- Send terminal output bytes directly (`Uint8Array` / raw bytes) to `xterm.js` without per-line JSON string re-encoding.
- Use unique session IDs and cancel the underlying gRPC stream immediately when a channel drops or the UI calls stop/close.
- Never expose arbitrary gRPC method invocation to the frontend.

---

## 13. API Contract

The application exposes a consistent typed interface between Vue and Rust.

### 13.1 Server Commands

| Command | Input | Output |
|---|---|---|
| `ssh_hosts_discover` | None | SshHostEntry[] |
| `server_add_ssh` | SshServerConfig | Server |
| `server_enroll` | Host + Port + Token + ExpectedFingerprint | Server |
| `server_add` | ServerConfig | Server |
| `server_remove` | ServerId | Result |
| `server_connect` | ServerId | ConnectionStatus |
| `server_disconnect` | ServerId | Result |
| `server_list` | None | Server[] |
| `server_health` | ServerId | HealthStatus |
| `server_info` | ServerId | ServerInfo |

### 13.2 Container Commands

| Command | Input | Output |
|---|---|---|
| `container_list` | ServerId + Filters | Container[] |
| `container_inspect` | ServerId + ContainerId | ContainerDetails |
| `container_start` | ServerId + ContainerId | Result |
| `container_stop` | ServerId + ContainerId | Result |
| `container_restart` | ServerId + ContainerId | Result |
| `container_pause` | ServerId + ContainerId | Result |
| `container_unpause` | ServerId + ContainerId | Result |
| `container_remove` | ServerId + ContainerId + Force | Result |
| `container_stats_start` | ServerId + ContainerIds + `Channel<ContainerStatsFrame>` | SessionId |
| `container_stats_stop` | SessionId | Result |

### 13.3 Log Commands

| Command | Input | Output |
|---|---|---|
| `logs_start` | LogRequest + `Channel<ContainerLogBatch>` | SessionId |
| `logs_stop` | SessionId | Result |

Stream payload delivered over `Channel<ContainerLogBatch>`:

```typescript
interface ContainerLogEntry {
  timestamp: string;
  stream: "stdout" | "stderr";
  message: string;
}

interface ContainerLogBatch {
  sessionId: string;
  entries: ContainerLogEntry[];
  droppedCount: number;
}
```

### 13.4 Terminal Commands

| Command | Input | Output |
|---|---|---|
| `terminal_open` | TerminalConfig + `Channel<TerminalStreamEvent>` | SessionId |
| `terminal_write` | SessionId + Data (`Uint8Array`) | Result |
| `terminal_resize` | SessionId + Dimensions | Result |
| `terminal_close` | SessionId | Result |

`TerminalStreamEvent` variants:

- `output` (`Uint8Array` chunk)
- `exit` (`exitCode`)
- `error` (`AppError`)
- `closed`

### 13.5 Error Model

Use structured errors.

```typescript
interface AppError {
  code: string;
  message: string;
  serverId?: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}
```

Standard error categories:

- CONNECTION_FAILED
- AUTHENTICATION_FAILED
- CERTIFICATE_INVALID
- PERMISSION_DENIED
- DOCKER_UNAVAILABLE
- RESOURCE_NOT_FOUND
- OPERATION_FAILED
- OPERATION_TIMEOUT
- STREAM_INTERRUPTED
- INVALID_REQUEST

---

## 14. Performance and Reliability

### 14.1 Connection Management

- Run one dedicated `tokio` Connection Supervisor actor per registered server.
- Reuse a single HTTP/2 gRPC connection per server (`tonic::transport::Channel`).
- Use exponential backoff with jitter on reconnect.
- Support explicit cancellation.
- Implement HTTP/2 keepalive pings and stale connection detection.
- Bound concurrent streaming sessions per client and per server.

### 14.2 Resource Management

- Collect container stats on-demand via the agent's bounded worker pool and coalescing channels—never open unbounded `ContainerStats` streams.
- Limit concurrent log streams and enforce default `tail` caps.
- Coalesce terminal/log IPC batches in Rust (~16–33 ms or 16 KB) and use Tauri v2 `Channel<T>`.
- Virtualize long container/log lists in Vue.
- Limit historical metric storage via retention pruning.
- Clean up abandoned terminal sessions immediately on gRPC stream EOF or idle timeout.

### 14.3 Initial Performance Targets

These are engineering targets to validate through benchmarking.

| Area | Target |
|---|---|
| Application startup | Under 3 seconds on reference hardware |
| Server connection | Under 3 seconds on a healthy LAN |
| SSH agent first-connect bootstrap | Fast one-time upload (< 4 MB compressed binary) |
| Container listing | Under 2 seconds for 100 containers |
| Metrics refresh | Configurable, default 2–5 seconds |
| Terminal interaction | Low-latency interactive streaming |
| Idle desktop memory | Target under 200 MB |
| Agent binary size | Under 10 MB static (`CGO_ENABLED=0 -ldflags="-s -w"`) |
| Agent memory (RSS) | **12–40 MB typical** under active use; **50 MB hard ceiling** (`GOMEMLIMIT` + `systemd` `MemoryMax=50M`) |

Performance will vary with hardware, network latency, Docker workload, and metric collection configuration.

---

## 15. Testing Strategy

### 15.1 Unit Tests

Go:
- Docker operation handlers.
- Metrics calculations.
- Authorization policies.
- Certificate validation.
- Configuration parsing.

Rust:
- Database repositories.
- Connection lifecycle.
- Credential handling.
- RPC error mapping.

Vue:
- Components.
- Stores.
- Composables.
- IPC integration.

### 15.2 Integration Tests

Test against real Docker Engine instances.

Scenarios:

- Agent registration.
- mTLS authentication.
- Container listing.
- Container lifecycle.
- Image listing.
- Volume inspection.
- Live logs.
- Terminal streaming.
- Host metrics.
- Connection loss and recovery.

### 15.3 Security Tests

- Invalid certificate.
- Revoked certificate.
- Expired certificate.
- Unauthorized RPC.
- Unauthorized container action.
- Host execution disabled.
- Malformed protobuf payload.
- Excessive stream requests.
- Terminal session timeout.
- Agent resource exhaustion.

### 15.4 Platform Tests

Desktop:
- macOS Apple Silicon.
- macOS Intel where supported.
- Windows x64.
- Windows ARM64 where supported.
- Linux x64.
- Linux ARM64 where supported.

Remote agent:
- Ubuntu LTS.
- Debian.
- Other Linux distributions after validation.

---

## 16. Build and Distribution

### 16.1 Desktop Distribution

Use Tauri bundling.

Expected outputs:

| Platform | Package |
|---|---|
| macOS | DMG / APP |
| Windows | MSI / NSIS installer |
| Linux | AppImage / DEB / RPM |

Sign desktop binaries where platform requirements demand it.

Provide checksums and release signatures.

### 16.2 Agent Distribution

Build minimal static Go binaries (`CGO_ENABLED=0`, `-ldflags="-s -w"`, `-trimpath`) targeting under 10 MB uncompressed (< 4 MB compressed for SSH auto-bootstrap).

Expected targets:

- `linux/amd64`
- `linux/arm64`

Package agent distribution in two forms:

- **Embedded/Bundled Compressed Binaries (SSH Mode):** Shipped with or fetched by the desktop app (with SHA-256 verification) for automatic deployment to `~/.cache/dockview/dockview-agent` on first SSH connect.
- **Standalone Server Package (Daemon Mode):** Binary, `systemd` service, configuration file, certificate initialization, enrollment command, and uninstallation script.

### 16.3 Agent Updates

Initial release:

- Manual agent upgrade.
- Version compatibility checking.

Future releases:

- Signed update manifest.
- Verified binary downloads.
- Controlled updates.
- Rollback support.

Never execute an agent update without verifying its authenticity.

---

## 17. Implementation Roadmap

### Phase 1 — Desktop Foundation

Deliverables:
- Tauri 2 project.
- Vue 3 frontend.
- Navigation.
- Design system.
- SQLite initialization.
- Server profile CRUD.
- OS credential integration.

Acceptance criteria:
- Desktop application runs on all target development platforms.
- Server profiles persist after restart.
- Credentials are not stored in plaintext.

### Phase 2 — Ultra-Lightweight Go Agent Foundation

Deliverables:
- Slim Go agent (`CGO_ENABLED=0`, zero heavy Docker SDK bloat).
- Dual transport: `--stdio` (SSH) and `serve` (`systemd` + TLS 1.3).
- Direct Unix-socket Docker HTTP client + `/proc` host metrics reader.
- gRPC server and health endpoint.

Acceptance criteria:
- Static binary builds under 10 MB (< 4 MB compressed).
- Agent runs cleanly in `--stdio` mode and exits on EOF.
- Agent returns Docker and system information.

### Phase 3 — Hybrid Connection (SSH Auto-Bootstrap + Direct mTLS)

Deliverables:
- `~/.ssh/config` host discovery and SSH auto-bootstrap (`--stdio` tunnel).
- mTLS certificate enrollment and fingerprint verification.
- Rust `tonic` gRPC client supporting both SSH stream and mTLS connectors.
- Connection supervisor, status states, and reconnection handling.

Acceptance criteria:
- Users can pick a host from `~/.ssh/config` and connect without manual server setup.
- Direct mTLS daemon connections reject invalid/revoked certificates.
- Multiple remote servers (mixed SSH and mTLS) can be managed concurrently.

### Phase 4 — Docker Management

Deliverables:
- Container listing.
- Container inspection.
- Container lifecycle actions.
- Image management.
- Volume management.
- Network management.

Acceptance criteria:
- Users can manage Docker resources through the desktop UI.
- Unauthorized operations are rejected by the agent.

### Phase 5 — Monitoring

Deliverables:
- Host metrics.
- Container statistics.
- Historical charts.
- Docker events.
- Server health overview.

Acceptance criteria:
- Multiple servers can be monitored.
- Metrics refresh without manual page reload.
- Connection failures are clearly displayed.

### Phase 6 — Logs and Terminal

Deliverables:
- Live container logs.
- Interactive container terminal.
- Terminal resizing.
- Session management.
- Stream cancellation.

Acceptance criteria:
- Interactive shell works without SSH.
- Terminal sessions close cleanly.
- Disconnected sessions are cleaned up.

### Phase 7 — Host Administration

Deliverables:
- Restricted host command executor.
- Permission management.
- Command auditing.
- Execution timeout.
- Explicit administrator authorization.

Acceptance criteria:
- Host execution is disabled by default.
- Only authorized operations can run.
- All executions are auditable.

### Phase 8 — Production Release

Deliverables:
- Cross-platform installers.
- Agent installation scripts.
- Signed releases.
- Security review.
- Performance testing.
- Documentation.
- Release automation.

Acceptance criteria:
- Installable desktop packages are available.
- Linux agent deployment is documented.
- Security and integration tests pass.

---

## 18. MVP Scope

The first usable release should contain only:

1. Desktop application shell.
2. `~/.ssh/config` host discovery + SSH auto-bootstrap (`--stdio`), plus direct mTLS server registration.
3. Ultra-lightweight Go agent (`< 10 MB` static binary, dual `--stdio` / `serve` mode).
4. Docker container listing.
5. Container start/stop/restart.
6. Host CPU, memory and disk monitoring.
7. Container logs.
8. Interactive container terminal.
9. Local SQLite persistence.

Defer advanced image, volume, network and host administration features until the core connection architecture is stable.

---

## 19. Architectural Decisions Summary

| Decision | Selected Approach |
|---|---|
| Application | Native desktop |
| Desktop framework | Tauri 2 |
| Frontend | Vue 3 + TypeScript |
| Desktop backend | Rust |
| Remote agent | Ultra-lightweight static Go binary (`< 10 MB`) |
| Target servers | Remote Linux Docker servers |
| Connection | Hybrid: SSH auto-bootstrap (`--stdio`) + Direct mTLS (`:9443`) |
| Central backend | Not required |
| Communication | gRPC |
| Serialization | Protocol Buffers |
| Transport | SSH (`~/.ssh/config`, `ssh-agent`, `ProxyJump`) & TLS 1.3 + mTLS |
| Docker integration | Slim HTTP/Unix-socket Docker Engine API client |
| Host metrics | Direct Linux `/proc` & `statfs` readers (lazy initialized) |
| Local database | SQLite |
| Credential storage | OS Keychain |
| Terminal | xterm.js |
| Charts | Apache ECharts |
| Authorization | SSH user identity / Agent-side RBAC (daemon mode) |
| Desktop targets | macOS, Windows, Linux |

---

## 20. Final Architectural Recommendation

The application should be designed around one core principle:

**The desktop application is the control plane. The ultra-lightweight Go agent is the execution plane. Docker Engine remains the source of truth for container state.**

The desktop application should own user interaction, `~/.ssh/config` discovery, server profiles, credentials, and connection lifecycle.

The agent should remain stateless, minimal (`< 10 MB` binary, zero heavy SDK bloat, lazy metric initialization), and own remote Docker operations, resource collection, authorization, and execution—whether launched ephemerally over SSH (`--stdio`) or running as a persistent mTLS daemon (`serve`).

Avoid introducing a cloud backend, message broker, or distributed database into the initial architecture.

Keep the protocol versioned (`dockview.v1`) so both transport modes evolve together cleanly.

The first milestone should prove three things:

1. A desktop application can pick a host from `~/.ssh/config`, auto-deploy the Go agent, and connect over SSH `--stdio` (or pair via mTLS).
2. The agent can retrieve Docker and host information with minimal memory/binary footprint.
3. The user can manage a remote container seamlessly with zero manual server setup.

Once those three capabilities work reliably, the remaining features can be developed incrementally.