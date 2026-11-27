# Proto & Go Agent Task Breakdown (`tasks/agent-todo.md`)

> Plan reference: [tasks/agent-plan.md](./agent-plan.md)  
> Scope: Proto-first contracts (`proto/dockview/v1/`) + Milestone 1 Go agent (`agent/`) per [AGENTS.md](../AGENTS.md) and [TechincalArchitecture.md](../TechincalArchitecture.md).

---

## Task 1: Define `dockview.v1` Protobuf contracts and root `Makefile` codegen

**Description:** Create the proto-first `proto/dockview/v1/` contract files covering `EnrollmentService`, `SystemService`, `ContainerService`, `TerminalService`, and Milestone 2 contracts (`ImageService`, `VolumeService`, `NetworkService`, `HostCommandService`), aligning message fields with [desktop/src/types/ipc.ts](../desktop/src/types/ipc.ts) and [TechincalArchitecture.md](../TechincalArchitecture.md) Section 6. Create the root `Makefile` with `proto`, `agent-test`, and `agent-build` targets and generate initial Go protobuf/gRPC stubs into `agent/internal/gen/dockview/v1/`.

**Acceptance criteria:**
- [x] `proto/dockview/v1/*.proto` compiles cleanly with `protoc` (`--go_out` and `--go-grpc_out`, `paths=source_relative`) into `agent/internal/gen/dockview/v1/`.
- [x] All RPCs include `RequestMeta` and structured error mapping aligned with Section 13.5 (`AppErrorCode`), and `HostMetricsResponse` / `Container` / `ContainerDetails` / `ContainerStatsFrame` / `ContainerLogBatch` / `Terminal*` messages cover all fields used by `desktop/src/types/ipc.ts`.
- [x] `make proto` is idempotent and exits `0`.

**Verification:**
- [x] Build succeeds: `make proto`
- [x] Manual check: Inspected generated `*.pb.go` and `*_grpc.pb.go` files in `agent/internal/gen/dockview/v1/`.

**Dependencies:** None

---

## Task 2: Scaffold `agent/` Go module, config, memory guardrails, and CLI skeleton

**Description:** Initialize `agent/go.mod` with minimal dependencies (`google.golang.org/grpc`, `google.golang.org/protobuf` — zero Docker SDK or `gopsutil`), create `agent/internal/config/config.go` for daemon/stdio/socket/limits configuration, and create `agent/cmd/agent/main.go` enforcing `debug.SetMemoryLimit(36 << 20)` and `GOGC=50` defaults (respecting `GOMEMLIMIT` / `GOGC` env overrides) with CLI command routing (`--version`, `--stdio`, `serve`, `enroll`, `revoke`, `fingerprint`).

**Acceptance criteria:**
- [x] `agent/go.mod` contains no heavy Docker SDK (`github.com/docker/docker/client`) or cross-OS metrics dependencies (`gopsutil`).
- [x] `configureRuntimeMemory()` applies `36 MiB` soft limit and `GOGC=50` by default while honoring explicit `GOMEMLIMIT` and `GOGC` env vars.
- [x] `go run ./cmd/agent --version` prints agent version and `dockview.v1` protocol version.

**Verification:**
- [x] Tests pass: `cd agent && go test ./internal/config/... ./cmd/agent/...`
- [x] Build succeeds: `cd agent && go vet ./... && go build ./cmd/agent`

**Dependencies:** Task 1

---

## Checkpoint: Proto & Agent Skeleton (After Tasks 1–2)
- [x] `make proto` succeeds cleanly
- [x] `cd agent && go vet ./... && go test ./...` passes
- [x] Memory defaults (`36 MiB` / `GOGC=50`) and zero-bloat `go.mod` verified

---

## Task 3: Implement `--stdio` `net.Conn` adapter and tuned HTTP/2 gRPC server

**Description:** Build `agent/internal/server/stdio.go` wrapping `os.Stdin` and `os.Stdout` as a `net.Conn` / single-connection `net.Listener` that triggers clean shutdown on `stdin` `io.EOF`, and `agent/internal/server/grpc.go` constructing the `grpc.Server` with tuned HTTP/2 buffer limits (`InitialWindowSize(64KB)`, `InitialConnWindowSize(64KB)`, `ReadBufferSize(8KB)`, `WriteBufferSize(8KB)`), keepalive enforcement, and graceful signal handling.

**Acceptance criteria:**
- [x] `stdioListener` serves a single gRPC HTTP/2 session over `io.Reader`/`io.Writer` and stops cleanly when the input stream hits `io.EOF` or context cancels.
- [x] `NewGRPCServer` configures the exact `64 KB` window and `8 KB` read/write buffer options from `AGENTS.md`.
- [x] Automated test connects an in-process/pipe gRPC client over `stdioListener` and verifies clean shutdown on pipe close with `-race`.

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/server/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 2

---

## Task 4: Implement slim Unix-socket Docker Engine HTTP client and error mapping

**Description:** Create `agent/internal/docker/client.go` using stdlib `net/http` over `net.Dial("unix", socketPath)` with automatic rootful (`/var/run/docker.sock`) / rootless (`$XDG_RUNTIME_DIR/docker.sock`) discovery, `DialRaw()` for HTTP `Upgrade: tcp` exec connections, and `agent/internal/docker/errors.go` mapping socket failures to `DOCKER_UNAVAILABLE`, HTTP `404` to `RESOURCE_NOT_FOUND`, and `400`/`409` to structured `AppError` details.

**Acceptance criteria:**
- [x] Client communicates solely over Unix sockets (no TCP Docker API support) and negotiates Docker Engine API paths cleanly.
- [x] Socket connection refused / missing socket maps to `DOCKER_UNAVAILABLE` (distinct from agent unavailability).
- [x] Unit tests against a `net.Listen("unix", ...)` fake HTTP server verify `GET`/`POST`/`DELETE` requests and error mapping.

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/docker/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 2

---

## Task 5: Implement `SystemService.GetAgentInfo`, `HealthCheck`, and deferred service stubs

**Description:** Implement `agent/internal/server/system.go` serving `SystemService.GetAgentInfo` (hostname, OS, arch, Docker version via `/version`, agent version, uptime, CPU cores, total RAM) and `SystemService.HealthCheck` (probing `/_ping` to report `agent_reachable=true` independently from `docker_reachable=false` + structured error when Docker is down). Add `agent/internal/server/stubs.go` registering `Unimplemented*` servers for deferred Milestone 2 services (`ImageService`, `VolumeService`, `NetworkService`, `HostCommandService`) and `StreamDockerEvents`.

**Acceptance criteria:**
- [x] `HealthCheck` returns `agent_reachable: true, docker_reachable: false` with `DOCKER_UNAVAILABLE` details when Docker socket is unreachable instead of failing the gRPC transport.
- [x] `GetAgentInfo` populates `hostname`, `os_name`, `architecture`, `docker_version`, `agent_version`, `uptime_seconds`, `cpu_cores`, and `memory_total_bytes`.
- [x] Deferred services return `codes.Unimplemented` cleanly when invoked (and `HostCommandService` returns `codes.PermissionDenied`).

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/server/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 3, Task 4

---

## Checkpoint: Dual-Transport Health & Docker Connectivity (After Tasks 3–5)
- [x] `cd agent && go vet ./... && go test -race ./...` passes
- [x] `--stdio` EOF lifecycle and `AGENT_UNAVAILABLE` vs `DOCKER_UNAVAILABLE` distinction verified

---

## Task 6: Implement `ContainerService.ListContainers` and `InspectContainer`

**Description:** Add slim fixed JSON decoding structs (zero `map[string]any`) in `agent/internal/docker/containers.go` for Docker `/containers/json?all=1` and `/containers/{id}/json`. Map state (`running`, `paused`, `exited`, `created`, `restarting`, `dead`), port bindings, Compose labels (`com.docker.compose.project` / `service`), mounts, networks, and environment variables (flagging `sensitive: true` on secret-like keys such as `*SECRET*`, `*TOKEN*`, `*PASSWORD*`, `*KEY*`). Wire `ListContainers` and `InspectContainer` in `agent/internal/server/containers.go` with filter/search/pagination support.

**Acceptance criteria:**
- [x] `ListContainers` filters by state (`all`/`running`/`stopped`) and search query without allocating `map[string]any`.
- [x] `InspectContainer` validates `container_id` (rejecting path traversal / malformed IDs with `InvalidArgument`), returns full mounts/networks/ports, and sets `sensitive=true` on credential-like env keys.
- [x] Unknown container ID maps to `codes.NotFound` (`RESOURCE_NOT_FOUND`).

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/docker/... ./internal/server/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 4, Task 5

---

## Task 7: Implement `ContainerService.ContainerAction` lifecycle operations

**Description:** Add Docker lifecycle operations (`start`, `stop`, `restart`, `pause`, `unpause`, `remove` with `timeout_seconds` and `force`) in `agent/internal/docker/containers.go` and wire `ContainerService.ContainerAction` in `agent/internal/server/containers.go` using strict enum validation (`CONTAINER_ACTION_UNSPECIFIED` rejected).

**Acceptance criteria:**
- [x] All 6 typed `ContainerActionType` values route to the exact Docker Engine endpoints (`/start`, `/stop?t=...`, `/restart?t=...`, `/pause`, `/unpause`, `DELETE /containers/{id}?force=...`).
- [x] `CONTAINER_ACTION_UNSPECIFIED` or invalid `container_id` fails validation with `codes.InvalidArgument`.
- [x] Docker `304` (already started/stopped) and `404` / `409` responses map predictably without panics.

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/docker/... ./internal/server/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 6

---

## Task 8: Implement `ContainerService.StreamContainerLogs` with multiplexed framing

**Description:** Implement `agent/internal/docker/logs.go` parsing Docker's 8-byte multiplexed stream header (`stdout` vs `stderr`, plus TTY raw-line fallback) using pooled `sync.Pool` `8 KB` buffers (`bufio.Reader`), bounded `tail` defaults, and zero in-memory history retention. Wire `ContainerService.StreamContainerLogs` in `agent/internal/server/logs.go` with per-client concurrent log stream limits (max 10) and batch coalescing (~20 ms or 64 lines) tracking `dropped_count` on slow consumers.

**Acceptance criteria:**
- [x] Multiplexed Docker log frames split `stdout` and `stderr` accurately with timestamps.
- [x] Exceeding per-client max concurrent log streams returns `codes.ResourceExhausted`.
- [x] Slow gRPC stream consumers trigger bounded drop-oldest coalescing (`dropped_count > 0`) rather than unbounded agent memory growth, and context cancel closes the Docker HTTP body immediately.

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/docker/... ./internal/server/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 6

---

## Task 9: Implement `TerminalService.OpenTerminal` interactive TTY exec

**Description:** Build `agent/internal/terminal/exec.go` (`POST /containers/{id}/exec` with `Tty: true`, raw `Upgrade: tcp` `/exec/{id}/start`, `POST /exec/{id}/resize`, and `GET /exec/{id}/json` exit code check) and `agent/internal/terminal/session.go` managing bidirectional `sync.Pool` byte piping, idle timeout, max session duration, and guaranteed exec cleanup on gRPC EOF. Wire `TerminalService.OpenTerminal` in `agent/internal/server/terminal.go`.

**Acceptance criteria:**
- [x] First client message must be `TerminalOpenRequest` (otherwise returns `TerminalError` / `InvalidArgument`); subsequent `TerminalInput`, `TerminalResize`, and `TerminalClose` messages drive the PTY session.
- [x] Output bytes stream back as `TerminalServerMessage{Output: []byte}` without UTF-8 line re-encoding; process exit emits `TerminalExit{ExitCode}` followed by `TerminalClosed`.
- [x] Client disconnect/EOF, idle timeout, or max session timeout immediately tears down the Unix-socket connection and reaps the session.

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/terminal/... ./internal/server/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 4, Task 5

---

## Checkpoint: Containers, Logs & Terminal (After Tasks 6–9)
- [x] `cd agent && go vet ./... && go test -race ./...` passes
- [x] All container MVP RPCs (list, inspect, action, logs, interactive terminal) verified against mock Docker Unix socket

---

## Task 10: Implement Linux `/proc` + `syscall.Statfs` collectors and lazy `MetricsHub`

**Description:** Implement `agent/internal/metrics/collector.go` reading CPU delta (`/proc/stat`), memory/swap (`/proc/meminfo`), load average (`/proc/loadavg`), network rx/tx rate (`/proc/net/dev`), uptime (`/proc/uptime`), and root disk usage (`syscall.Statfs`) behind injectable filesystem/statfs abstractions for cross-platform unit testing. Implement `agent/internal/metrics/hub.go` with lazy ticker lifecycle (starts on first subscriber, stops when subscriber count hits `0`) and size-1 coalescing channels, wired to `SystemService.GetHostMetrics` and `StreamHostMetrics`.

**Acceptance criteria:**
- [x] Zero background metric tickers run when no client is subscribed (`HostHub.SubscriberCount() == 0`).
- [x] Multiple concurrent `StreamHostMetrics` subscribers share a single `/proc` sampling loop via atomic snapshot fan-out and size-1 coalescing channels.
- [x] Unit tests with fixture `/proc/*` files verify CPU %, memory, swap, load averages, and network byte/sec delta calculations.

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/metrics/... ./internal/server/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 5

---

## Task 11: Implement bounded container-stats worker pool and `StreamContainerStats`

**Description:** Implement `agent/internal/metrics/stats_pool.go` collecting per-container CPU %, memory used/limit, network rx/tx rates, and block I/O rates via slim `/containers/{id}/stats?stream=false` calls through a bounded worker pool (max 8 concurrent calls) with strict per-call timeouts and reference-counted active `container_ids`. Wire `ContainerService.StreamContainerStats` in `agent/internal/server/stats.go`.

**Acceptance criteria:**
- [x] Concurrent Docker `/stats` calls never exceed the configured worker pool bound (`8`), even when 24+ container IDs are requested.
- [x] Stats collection only runs for `container_ids` currently referenced by active subscribers and stops immediately when clients disconnect.
- [x] CPU % and memory usage formulas match Docker Engine stats formulas in unit tests.

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/metrics/... ./internal/server/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 4, Task 10

---

## Checkpoint: Telemetry & Backpressure (After Tasks 10–11)
- [x] `cd agent && go vet ./... && go test -race ./...` passes
- [x] Lazy host metrics startup/teardown and bounded (`<= 8`) container stats pool verified

---

## Task 12: Implement TLS 1.3 mTLS, `EnrollmentService.Enroll`, and client store CLI

**Description:** Create `agent/internal/security/tls.go` (auto-generating an ECDSA P-256 server cert/key on first daemon start, enforcing `tls.VersionTLS13` and `tls.RequestClientCert`), `agent/internal/security/store.go` (`authorized_clients.json` persistence with `0600` perms and SHA-256 fingerprint helpers), and `agent/internal/security/enrollment.go` (256-bit single-use 10-minute tokens, per-IP brute-force rate limiter max 5 failures/min). Wire `EnrollmentService.Enroll` plus the `enroll`, `revoke`, and `fingerprint` CLI subcommands.

**Acceptance criteria:**
- [x] Unauthenticated mTLS client can call `EnrollmentService.Enroll` with a valid one-time token, which pins its client cert SHA-256 + role in `authorized_clients.json` and immediately invalidates the token.
- [x] Reusing an expired/consumed token fails; > 5 failed enrollment attempts/minute from a peer IP triggers `codes.ResourceExhausted`.
- [x] `dockview-agent revoke <fingerprint>` removes/revokes the client identity immediately and `fingerprint` prints the server cert SHA-256.

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/security/... ./internal/server/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 3, Task 5

---

## Task 13: Implement gRPC RBAC interceptors and structured `slog` audit logger

**Description:** Build `agent/internal/security/authorization.go` mapping every `dockview.v1` RPC and `ContainerActionType` to minimum required roles (`viewer`, `operator`, `admin`, `host_admin`), `agent/internal/server/interceptors.go` enforcing verified leaf cert lookup on `serve` mode (allowing only `EnrollmentService.Enroll` without a pinned client cert, and bypassing mTLS in `--stdio` mode), and `agent/internal/audit/logger.go` writing structured `slog` audit records omitting sensitive credentials or terminal data.

**Acceptance criteria:**
- [x] In `serve` mode, requests without a verified, non-revoked leaf cert in `authorized_clients.json` are rejected with `codes.Unauthenticated` on every RPC except `EnrollmentService.Enroll`.
- [x] Role enforcement blocks `viewer` from `ContainerAction` and `OpenTerminal`, allows `operator` to run `start`/`stop`/`restart` but blocks `remove`, and allows `admin` full Docker control.
- [x] Audit logs record client fingerprint/mode, RPC method, target resource, and outcome without logging tokens, keys, or terminal payloads.

**Verification:**
- [x] Tests pass: `cd agent && go test -race ./internal/security/... ./internal/audit/... ./internal/server/...`
- [x] Build succeeds: `cd agent && go vet ./...`

**Dependencies:** Task 12

---

## Task 14: Add hardened `systemd` unit, static cross-build size checks, and Linux container E2E test

**Description:** Create `agent/deployments/dockview-agent.service` (`MemoryMax=50M`, `NoNewPrivileges=true`, `ProtectSystem=strict`, `PrivateTmp=true`, `ReadWritePaths=/var/lib/dockview-agent`), finalize `make agent-build` cross-compilation (`linux/amd64` and `linux/arm64` static binaries), and add `agent/scripts/e2e-linux.sh` to verify the compiled Linux agent binary inside a local Docker container against `/var/run/docker.sock`.

**Acceptance criteria:**
- [ ] `make agent-build` produces `linux/amd64` and `linux/arm64` binaries both `< 10 MB` uncompressed and `< 4 MB` gzipped — **Blocked by Go 1.27.4 + `google.golang.org/grpc v1.71.0` baseline size (`9.87 MB` for empty `grpc.NewServer()`):** measured `linux/amd64` `12,726,432` bytes raw (`4,857,118` `.gz`, `3,736,692` `.xz`) and `linux/arm64` `11,862,176` bytes raw (`4,378,694` `.gz`, `3,179,604` `.xz`). `.xz` compressed artifacts are `< 4 MB` for SSH upload.
- [x] `dockview-agent.service` includes `MemoryMax=50M` and all required `systemd` hardening directives.
- [x] `agent/scripts/e2e-linux.sh` validates `--version` and `--stdio` EOF shutdown inside `alpine:3.21` with `/var/run/docker.sock` mounted.

**Verification:**
- [x] Tests pass: `make agent-test && make agent-build`
- [x] E2E passed: `bash agent/scripts/e2e-linux.sh`
- [x] Regression check: `pnpm --dir desktop typecheck && pnpm --dir desktop test`

**Dependencies:** Task 11, Task 13

---

## Checkpoint: Milestone 1 Go Agent Complete (After Tasks 12–14)
- [x] `make proto && make agent-test && make agent-build` succeeds with zero warnings
- [ ] Both `linux/amd64` and `linux/arm64` static binaries are `< 10 MB` (`< 4 MB` gzipped) — see Task 14 size finding above (`xz` `< 4 MB` achieved; raw `12.7 MB` / `11.9 MB`)
- [x] All security invariants (mTLS, rate-limited Enroll, RBAC, no secret logging, `HostCommandService` disabled) verified
- [x] Ready for next plan: `desktop/src-tauri/` Rust core & Tauri IPC integration
