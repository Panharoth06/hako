# Implementation Plan: Phase B — Milestone 2 (Images, Volumes, Networks & Docker Events)

> Task checklist: [tasks/milestone2-todo.md](./milestone2-todo.md)  
> Architecture specification: [TechincalArchitecture.md](../TechincalArchitecture.md) (v1.2)  
> Engineering guardrails: [AGENTS.md](../AGENTS.md)

---

## Overview

Complete Milestone 2 across the Go remote agent (`agent/`), Rust Tauri desktop core (`desktop/src-tauri/`), and the frontend `imagePullCancel` bridge (`desktop/src/`), replacing all Milestone 1 deferred stubs for:
1. **Image Management (`ImageService`):** `ListImages`, `InspectImage`, `PullImage` (NDJSON progress streaming + cancellation), `TagImage`, `RemoveImage`, `PruneImages`.
2. **Volume Management (`VolumeService`):** `ListVolumes`, `InspectVolume`, `CreateVolume`, `RemoveVolume`, `PruneVolumes`.
3. **Network Management (`NetworkService`):** `ListNetworks`, `InspectNetwork`, `CreateNetwork`, `RemoveNetwork`, `ConnectNetwork`, `DisconnectNetwork`.
4. **Docker Events (`SystemService.StreamDockerEvents`):** Live NDJSON Docker Engine event streaming (`container`, `image`, `volume`, `network`) over `Channel<DockerEvent>`.
5. **Frontend Pull Cancellation Bridge (`imagePullCancel`):** Wire `image_pull_cancel` from `useImages.ts` -> `DockviewIpcClient.imagePullCancel` -> Rust `StreamManager` -> gRPC stream cancellation.

`HostCommandService` remains deferred and disabled by default (`codes.PermissionDenied`).

---

## Architecture Decisions

- **No `.proto` Breaking Changes:** `proto/dockview/v1/resources.proto` and `proto/dockview/v1/system.proto` already define the full Milestone 2 RPC and message surface aligned with `desktop/src/types/ipc.ts`.
- **Slim Unix-Socket Docker REST Decoding (`agent/internal/docker/`):**
  - Decode only required fields into fixed structs (zero `map[string]any`).
  - Correlate `containers_count` / `container_names` for images and `in_use_by` (`VolumeContainerRef`) for volumes via one slim `/containers/json?all=1` fetch per list/inspect call.
  - Filter `<none>:<none>` out of image `repo_tags` and set `dangling = len(repo_tags) == 0` so dangling badges render accurately.
  - Stream `PullImage` (`POST /images/create`) and `StreamDockerEvents` (`GET /events`) using pooled `bufio.Reader` (`8 KB` `sync.Pool`) with bounded line sizes and immediate `http.Response.Body` cancellation on context cancel.
  - Validate all resource IDs, image references, volume names, network names, and optional CIDR/gateway inputs before hitting the Docker socket.
- **RBAC & Audit Continuity:**
  - `authorization.go` already enforces `VIEWER` for read/stream RPCs (`List*`, `Inspect*`, `StreamDockerEvents`) and `ADMIN` for mutating RPCs (`PullImage`, `TagImage`, `RemoveImage`, `PruneImages`, `CreateVolume`, `RemoveVolume`, `PruneVolumes`, `CreateNetwork`, `RemoveNetwork`, `ConnectNetwork`, `DisconnectNetwork`).
  - Extend `interceptors.go` `extractTarget()` to include Milestone 2 resource targets for structured `slog` audit logs.
- **Rust Tauri Core (`desktop/src-tauri/`):**
  - Add typed serde structs in `models/mod.rs` and proto mappers in `grpc/client.rs`.
  - Replace `commands/deferred.rs` with `commands/images.rs`, `commands/volumes.rs`, `commands/networks.rs`, and `commands/events.rs`.
  - Register `image_pull` and `docker_events_start` in `StreamManager` with `CancellationToken` cleanup on `image_pull_cancel`, `docker_events_stop`, channel drop, or server disconnect.
  - Record local SQLite audit entries (`state.db.record_audit`) for mutating image, volume, and network operations.
- **SSH Bootstrap Cache Invalidation (`0.2.0`):**
  - Bump `AgentVersion` in `agent/internal/config/config.go` and `EXPECTED_AGENT_VERSION` in `desktop/src-tauri/src/ssh/bootstrap.rs` from `"0.1.0"` to `"0.2.0"` so SSH auto-bootstrap replaces cached Milestone 1 binaries on remote hosts.
- **Frontend `imagePullCancel` Bridge:**
  - Add `imagePullCancel(sessionId: string): Promise<void>` to `DockviewIpcClient`, `createTauriBridgeClient`, and `createMockIpcAdapter`.
  - Track `activePullSessionId` in `useImages.ts`, handling both active cancellation and early cancellation before `imagePull(...)` resolves.

---

## Task Breakdown

### Phase 1: Go Agent Docker Operations & gRPC Handlers
- [x] Task 1: Implement slim Docker Engine client methods for images (`agent/internal/docker/images.go`), volumes (`volumes.go`), networks (`networks.go`), and events (`events.go`) with strict input validation
- [x] Task 2: Implement gRPC service handlers (`agent/internal/server/images.go`, `volumes.go`, `networks.go`, `StreamDockerEvents` in `system.go`), wire into `cmd/agent/main.go`, update `stubs.go` (`HostCommandService` only) and `interceptors.go` audit targets
- [x] Task 3: Add Go unit and mock-Unix-socket integration tests for images, volumes, networks, events, validation, and RBAC

### Phase 2: Rust Tauri Core Models, Mappers & Commands
- [x] Task 4: Add Milestone 2 typed models (`models/mod.rs`) and proto mappers (`grpc/client.rs`) with unit tests
- [x] Task 5: Replace `commands/deferred.rs` with `commands/images.rs`, `commands/volumes.rs`, `commands/networks.rs`, and `commands/events.rs`, and register all commands (including `image_pull_cancel`) in `lib.rs`

### Phase 3: Frontend `imagePullCancel` Bridge & Tests
- [x] Task 6: Add `imagePullCancel` to `desktop/src/services/tauri/client.ts`, `mockAdapter.ts`, and `composables/useImages.ts`, and add Vitest coverage in `tauri-bridge.spec.ts` and `images-view.spec.ts`

### Phase 4: Verification Gates
- [x] Task 7: Run `make agent-test`, `make agent-build` (verify binary size & `.xz` bundles), `cargo check && cargo test`, `pnpm typecheck && pnpm lint && pnpm test && pnpm build`
