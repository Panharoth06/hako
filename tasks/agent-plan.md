# Implementation Plan: Protobuf Contracts & Ultra-Lightweight Go Agent (Milestone 1)

> Task checklist: [tasks/agent-todo.md](./agent-todo.md)  
> Architecture specification: [TechincalArchitecture.md](../TechincalArchitecture.md) (v1.2)  
> Engineering guardrails: [AGENTS.md](../AGENTS.md)

---

## Overview

Build the proto-first `dockview.v1` contract layer (`proto/dockview/v1/` + root `Makefile`) and the ultra-lightweight static Go agent (`agent/`) for remote Linux Docker hosts. The agent runs from a single static binary (`-tags grpcnotrace -ldflags="-s -w" -trimpath`) in either ephemeral SSH `--stdio` mode or persistent `systemd` TLS 1.3 / mTLS `serve` mode (`:9443`), communicating with Docker Engine exclusively over the local Unix socket and reading host metrics directly from Linux `/proc` and `syscall.Statfs`.

Per project scope decisions, this Milestone 1 plan:
- Defines the full `dockview.v1` `.proto` surface up front (aligned with [desktop/src/types/ipc.ts](../desktop/src/types/ipc.ts)) so Rust (`desktop/src-tauri/`) and Go (`agent/`) never drift.
- Implements **MVP-first handlers** in `agent/`: `EnrollmentService`, `SystemService` (info, health, host metrics), `ContainerService` (list, inspect, lifecycle actions, live logs, and bounded `StreamContainerStats`), and `TerminalService` (interactive PTY exec).
- Stubs `ImageService`, `VolumeService`, `NetworkService`, `StreamDockerEvents`, and `HostCommandService` (disabled by default) as `codes.Unimplemented` / `PermissionDenied` until Milestone 2.

---

## Architecture Decisions

- **Proto-First Single Source of Truth:** All Go (`agent/internal/gen/`) and future Rust (`desktop/src-tauri/` via `tonic-build`) stubs compile from `proto/dockview/v1/*.proto` via `make proto` (`protoc` + `protoc-gen-go` + `protoc-gen-go-grpc`; never `buf`).
- **Zero Heavy SDK Bloat:** Exclude `github.com/docker/docker/client` and `gopsutil`. Implement a slim typed Docker Engine REST client using Go stdlib `net/http` over `net.Dial("unix", socketPath)` (supporting `/var/run/docker.sock` and rootless `$XDG_RUNTIME_DIR/docker.sock`) plus raw `Upgrade: tcp` for interactive exec TTY attachment.
- **Strict Memory & Binary Budget:** Enforce `debug.SetMemoryLimit(36 << 20)` and `GOGC=50` defaults (respecting `GOMEMLIMIT`/`GOGC` overrides), `MemoryMax=50M` in `systemd`, tuned gRPC HTTP/2 window/buffer sizes (`64 KB` windows, `8 KB` read/write buffers), `sync.Pool` 8 KB buffers, minimal fixed JSON structs (zero `map[string]any`), and zero in-memory log/metric ring buffers.
- **Lazy Telemetry & Coalesced Fan-Out:** A central Metrics & Stats Hub starts `/proc` sampling only while at least one subscriber is active, runs `StreamContainerStats` through a bounded worker pool (max 8 concurrent Docker stats calls), and delivers frames over size-1 coalescing (drop-oldest) channels.
- **Dual Transport & Security Boundary:**
  - `--stdio`: wraps `os.Stdin`/`os.Stdout` as `net.Conn`, skips mTLS (SSH already authenticated the user), and exits cleanly on `stdin` `io.EOF`.
  - `serve`: listens with TLS 1.3 (`tls.RequestClientCert` + gRPC `credentials.NewTLS`, validating `CertificateVerify` handshake signature) and enforces certificate validity + pinning + RBAC (`viewer`, `operator`, `admin`, `host_admin`) inside gRPC unary/stream interceptors against `authorized_clients.json`, restricting unauthenticated access strictly to rate-limited `EnrollmentService.Enroll`.
- **Testable Without a Live Linux Kernel:** Inject procfs/statfs readers behind interfaces and test Docker HTTP/streaming/exec flows against a mock Unix-socket server (`net.Listen("unix", ...)`), supplemented by a Linux container E2E test via local Docker Desktop (`alpine:3.21`).

---

## Task List

### Phase 1: Proto-First Contracts & Agent Foundation
- [x] Task 1: Define `dockview.v1` Protobuf contracts and root `Makefile` codegen
- [x] Task 2: Scaffold `agent/` Go module, config, memory guardrails, and CLI skeleton

### Checkpoint: Proto & Agent Skeleton (After Tasks 1–2)
- [x] `make proto` regenerates `agent/internal/gen/dockview/v1/` cleanly with zero drift
- [x] `cd agent && go vet ./... && go test ./...` passes

### Phase 2: Dual Transport, Slim Docker Client & Health
- [x] Task 3: Implement `--stdio` `net.Conn` adapter and tuned HTTP/2 gRPC server
- [x] Task 4: Implement slim Unix-socket Docker Engine HTTP client and error mapping
- [x] Task 5: Implement `SystemService.GetAgentInfo`, `HealthCheck`, and deferred service stubs

### Checkpoint: Dual-Transport Health & Docker Connectivity (After Tasks 3–5)
- [x] `--stdio` shuts down cleanly on `stdin` EOF with zero leaked goroutines
- [x] `HealthCheck` distinguishes healthy Docker vs `DOCKER_UNAVAILABLE`

### Phase 3: Container Lifecycle, Live Logs & Interactive Terminal
- [x] Task 6: Implement `ContainerService.ListContainers` and `InspectContainer`
- [x] Task 7: Implement `ContainerService.ContainerAction` (`start`/`stop`/`restart`/`pause`/`unpause`/`remove`)
- [x] Task 8: Implement `ContainerService.StreamContainerLogs` with multiplexed framing and `dropped_count`
- [x] Task 9: Implement `TerminalService.OpenTerminal` with Docker exec TTY attach, resize, and cleanup

### Checkpoint: Containers, Logs & Terminal (After Tasks 6–9)
- [x] Mock Unix-socket integration tests cover listing, inspect, lifecycle actions, log batching, and bidirectional PTY exec
- [x] `cd agent && go vet ./... && go test -race ./...` passes

### Phase 4: Lazy Host Metrics & Bounded Container Stats Hub
- [x] Task 10: Implement Linux `/proc` + `syscall.Statfs` collectors and lazy `MetricsHub`
- [x] Task 11: Implement bounded container-stats worker pool and `StreamContainerStats`

### Checkpoint: Telemetry & Backpressure (After Tasks 10–11)
- [x] Samplers start lazily on first subscriber and stop when subscriber count hits zero
- [x] Coalescing channels drop oldest frames under slow consumers without blocking workers

### Phase 5: mTLS Security, RBAC, Audit & Packaging
- [x] Task 12: Implement TLS 1.3 mTLS, `EnrollmentService.Enroll`, and `enroll`/`revoke`/`fingerprint` CLI
- [x] Task 13: Implement gRPC RBAC interceptors and structured `slog` audit logger
- [x] Task 14: Add hardened `systemd` unit, static cross-build size checks, and Linux container E2E test script

### Checkpoint: Milestone 1 Go Agent Complete (After Tasks 12–14)
- [x] `make proto && make agent-test && make agent-build` passes cleanly
- [ ] `linux/amd64` and `linux/arm64` static binaries are `< 10 MB` (`< 4 MB` gzipped) — **measured on Go 1.27.4 + `google.golang.org/grpc v1.71.0` (`-tags grpcnotrace`):** `amd64` `12.73 MB` raw / `4.86 MB` `.gz` / `3.74 MB` `.xz`; `arm64` `11.86 MB` raw / `4.38 MB` `.gz` / `3.18 MB` `.xz` (bare hello-world `grpc.NewServer()` on Go 1.27.4 is `9.87 MB` raw)
- [x] `desktop/` frontend checks (`pnpm --dir desktop typecheck && pnpm --dir desktop test`) remain green

---

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Binary exceeds `< 10 MB` raw / `< 4 MB` gzipped on Go 1.27 + `grpc` | Medium | Enabled `-tags grpcnotrace` and generated `.xz` archives (`3.74 MB` amd64 / `3.18 MB` arm64, both `< 4 MB`); UPX or alternative RPC framing can reduce raw size if `< 10 MB` uncompressed is strictly required. |
| Schema drift between `.proto`, Go agent, and UI (`types/ipc.ts`) | High | Aligned `.proto` messages directly with `desktop/src/types/ipc.ts` fields up front and generated Go stubs via `make proto`. |
| Docker `exec` or log streams leak goroutines on client disconnect | Medium | Tied every Unix-socket `net.Conn` and HTTP stream to request `context.Context`, closed underlying connections on cancel/EOF, and verified with `-race`. |
| macOS dev host lacks native Linux `/proc` | Low | Abstracted `/proc` root path and `Statfs` behind interfaces with Linux fixture files for `go test`, plus verified `e2e-linux.sh` inside `alpine:3.21`. |
