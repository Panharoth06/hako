# Task Checklist: Phase B — Milestone 2 (Images, Volumes, Networks & Docker Events)

> Plan: [tasks/milestone2-plan.md](./milestone2-plan.md)

---

## Phase 1: Go Agent Docker Operations & gRPC Handlers

- [x] **Task 1: Slim Docker REST operations (`agent/internal/docker/`)**
  - [x] `images.go`: `ValidateImageID`, `ParseImageReference`, `ListImages`, `InspectImage`, `PullImage` (NDJSON progress + error frame handling), `TagImage`, `RemoveImage`, `PruneImages`
  - [x] `volumes.go`: `ValidateVolumeName`, `ListVolumes`, `InspectVolume`, `CreateVolume`, `RemoveVolume`, `PruneVolumes` (with container mount correlation for `in_use_by`)
  - [x] `networks.go`: `ValidateNetworkID`, `ValidateNetworkName`, `ListNetworks`, `InspectNetwork`, `CreateNetwork` (with CIDR/IP validation), `RemoveNetwork`, `ConnectNetwork`, `DisconnectNetwork`
  - [x] `events.go`: `StreamEvents` (`GET /events` NDJSON filtered to `container`, `image`, `volume`, `network`) using pooled `bufio.Reader`

- [x] **Task 2: gRPC Servers, RBAC & Wiring (`agent/internal/server/` & `agent/cmd/agent/`)**
  - [x] `server/images.go`: `ImageServiceServer` implementation
  - [x] `server/volumes.go`: `VolumeServiceServer` implementation
  - [x] `server/networks.go`: `NetworkServiceServer` implementation
  - [x] `server/system.go`: Implement `StreamDockerEvents`
  - [x] `server/stubs.go`: Keep only `HostCommandService` stub (`codes.PermissionDenied`)
  - [x] `server/interceptors.go`: Extend `extractTarget` for Milestone 2 requests
  - [x] `cmd/agent/main.go`: Register `ImageService`, `VolumeService`, and `NetworkService`

- [x] **Task 3: Go Agent Tests**
  - [x] `docker/resources_test.go`: Mock Unix-socket HTTP tests for images, volumes, networks, events, reference parsing, and input validation
  - [x] `server/resources_test.go`: gRPC handler tests for `ImageService`, `VolumeService`, `NetworkService`, `StreamDockerEvents`, and RBAC enforcement (`VIEWER` vs `ADMIN`)

## Phase 2: Rust Tauri Core Models, Mappers & Commands

- [x] **Task 4: Rust Models & Proto Mappers**
  - [x] `desktop/src-tauri/src/models/mod.rs`: Add `DockerImage`, `ImagePullProgress`, `ImagePullProgressDetail`, `ImagePruneResult`, `DockerVolume`, `DockerVolumeContainerRef`, `VolumeCreateConfig`, `VolumePruneResult`, `DockerNetwork`, `DockerNetworkContainer`, `NetworkCreateConfig`, `DockerEvent`
  - [x] `desktop/src-tauri/src/grpc/client.rs`: Add `map_image_summary`, `map_image_pull_progress`, `map_volume_summary`, `map_network_summary`, `map_docker_event` + unit tests

- [x] **Task 5: Tauri Commands & Registration**
  - [x] `desktop/src-tauri/src/commands/images.rs`: `image_list`, `image_inspect`, `image_pull`, `image_pull_cancel`, `image_tag`, `image_remove`, `image_prune`
  - [x] `desktop/src-tauri/src/commands/volumes.rs`: `volume_list`, `volume_inspect`, `volume_create`, `volume_remove`, `volume_prune`
  - [x] `desktop/src-tauri/src/commands/networks.rs`: `network_list`, `network_inspect`, `network_create`, `network_remove`, `network_connect`, `network_disconnect`
  - [x] `desktop/src-tauri/src/commands/events.rs`: `docker_events_start`, `docker_events_stop`
  - [x] Remove `desktop/src-tauri/src/commands/deferred.rs`, update `commands/mod.rs` and `lib.rs`

## Phase 3: Frontend `imagePullCancel` Bridge & Tests

- [x] **Task 6: Frontend `imagePullCancel` Integration**
  - [x] `desktop/src/services/tauri/client.ts`: Add `imagePullCancel(sessionId)` to `DockviewIpcClient` and `createTauriBridgeClient` (`invoke('image_pull_cancel', { sessionId })`)
  - [x] `desktop/src/services/tauri/mockAdapter.ts`: Implement `imagePullCancel(sessionId)`
  - [x] `desktop/src/composables/useImages.ts`: Track `activePullSessionId` and call `imagePullCancel` on cancellation (including early cancellation before `imagePull` resolves)
  - [x] `desktop/tests/tauri-bridge.spec.ts` & `desktop/tests/images-view.spec.ts`: Verify `imagePullCancel` bridge invocation and early/active pull cancellation

## Phase 4: Verification Gates

- [x] **Task 7: Agent Version Bump, Build & Test Verification**
  - [x] Bump `AgentVersion` (`agent/internal/config/config.go`) and `EXPECTED_AGENT_VERSION` (`desktop/src-tauri/src/ssh/bootstrap.rs`) to `"0.2.0"`
  - [x] `cd agent && go vet ./... && go test -race ./...`
  - [x] `make agent-build` (verify static `linux/amd64` and `linux/arm64` `.xz` archives `< 4 MB`)
  - [x] `cd desktop/src-tauri && cargo check && cargo test`
  - [x] `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test && pnpm --dir desktop build`
