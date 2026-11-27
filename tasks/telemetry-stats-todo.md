# Task Breakdown: Agent Self-Telemetry & Continuous Container Statistics (`tasks/telemetry-stats-todo.md`)

> Plan reference: [tasks/telemetry-stats-plan.md](./telemetry-stats-plan.md)  
> Scope: Proto, Go Agent (`agent/`), Rust Core (`desktop/src-tauri/`), and Desktop UI (`desktop/src/`) per [AGENTS.md](../AGENTS.md).

---

## Task 1: Extend `system.proto` with agent self-telemetry fields and regenerate bindings

**Description:** Add an `AgentProcessMetrics` message (`rss_bytes`, `cpu_percent`, `memory_limit_bytes`, `goroutines`) to `HealthCheckResponse` and optional `agent_rss_bytes`, `agent_cpu_percent`, `agent_memory_limit_bytes`, and `agent_goroutines` fields to `HostMetricsResponse` in `proto/dockview/v1/system.proto`. Regenerate Go and Rust protobuf bindings via `make proto` and `cargo check`.

**Acceptance criteria:**
- [x] `AgentProcessMetrics` and new fields on `HealthCheckResponse` and `HostMetricsResponse` are backwards-compatible (`proto3` optional/default-zero semantics).
- [x] `make proto` regenerates `agent/internal/gen/dockview/v1/system.pb.go` cleanly.
- [x] Both `agent/` and `desktop/src-tauri/` compile with the updated generated types.

**Verification:**
- [x] Tests pass: `make agent-test`
- [x] Build succeeds: `make proto && cargo check --manifest-path desktop/src-tauri/Cargo.toml`
- [ ] Manual check: Confirm generated Go and Rust structs expose the new fields without breaking existing callers.

**Dependencies:** None

**Files likely touched:**
- `proto/dockview/v1/system.proto`
- `agent/internal/gen/dockview/v1/system.pb.go`

**Estimated scope:** Small (2 files)

---

## Task 2: Implement lazy `/proc/self` self-telemetry in Go Agent

**Description:** Add a zero-bloat self-telemetry reader in `agent/internal/metrics/` that reads `/proc/self/statm` (RSS = resident pages × page size), `/proc/self/stat` (process CPU ticks delta over wall-clock delta), `runtime.NumGoroutine()`, and `debug.SetMemoryLimit(-1)`. Wire it into `ProcCollector.Sample` and `SystemServer.HealthCheck` so it samples lazily only when polled or subscribed.

**Acceptance criteria:**
- [x] `/proc/self/statm` and `/proc/self/stat` parsing uses fixed string/field parsing with zero `map[string]any` allocations and guards against counter underflow and `dt == 0`.
- [x] `ProcCollector.Sample` populates `agent_rss_bytes`, `agent_cpu_percent`, `agent_memory_limit_bytes`, and `agent_goroutines` on `HostMetricsResponse`.
- [x] `SystemServer.HealthCheck` populates `agent_metrics` (`AgentProcessMetrics`) on `HealthCheckResponse` without spawning any background goroutines.

**Verification:**
- [x] Tests pass: `make agent-test` (unit tests using synthetic `procRoot/self/statm` and `procRoot/self/stat` fixtures)
- [x] Build succeeds: `cd agent && go vet ./...`
- [ ] Manual check: Verify `HealthCheck` and `StreamHostMetrics` return non-zero RSS/limit/goroutines and delta CPU%.

**Dependencies:** Task 1

**Files likely touched:**
- `agent/internal/metrics/self.go`
- `agent/internal/metrics/collector.go`
- `agent/internal/metrics/collector_test.go`
- `agent/internal/server/system.go`
- `agent/internal/server/system_test.go`

**Estimated scope:** Medium (5 files)

---

## Checkpoint: After Tasks 1–2
- [x] `make proto && make agent-test` passes cleanly
- [x] `cargo check --manifest-path desktop/src-tauri/Cargo.toml` passes cleanly

---

## Task 3: Map agent self-telemetry across Rust Core and TypeScript IPC

**Description:** Update `HealthStatus` and `HostMetricsFrame` in Rust (`models/mod.rs`), map the new proto fields in `grpc/client.rs`, emit `server:health-status` events from `connection_supervisor.rs` on health checks so the UI stays current every 20s, and update TypeScript IPC types, `client.ts` listener, `connection` store, and `mockAdapter.ts`.

**Acceptance criteria:**
- [x] `HealthStatus` includes optional `agentMetrics?: { rssBytes, cpuPercent, memoryLimitBytes, goroutines }` and `HostMetricsFrame` carries optional `agentRssBytes`, `agentCpuPercent`, `agentMemoryLimitBytes`, `agentGoroutines`.
- [x] `SupervisorRegistry` emits `server:health-status` whenever `probe_health` succeeds during connect or 20s health intervals, and `App.vue` updates `connectionStore.setHealth(...)`.
- [x] `mockAdapter.ts` returns realistic mock agent RSS/CPU values in `serverHealth` and `hostMetricsStart`.

**Verification:**
- [x] Tests pass: `cargo test --manifest-path desktop/src-tauri/Cargo.toml && pnpm --dir desktop test`
- [x] Build succeeds: `pnpm --dir desktop typecheck`
- [ ] Manual check: Inspect Rust mapper unit tests for populated and unset `AgentProcessMetrics`.

**Dependencies:** Task 1

**Files likely touched:**
- `desktop/src-tauri/src/models/mod.rs`
- `desktop/src-tauri/src/grpc/client.rs`
- `desktop/src-tauri/src/core/connection_supervisor.rs`
- `desktop/src/types/ipc.ts`
- `desktop/src/services/tauri/mockAdapter.ts`

**Estimated scope:** Medium (5 files)

---

## Task 4: Surface Agent RSS / 50 MiB ceiling and CPU% in Desktop UI & rebuild `agent/dist`

**Description:** Display live Agent RSS (e.g., `18.4 / 50 MiB` with `36 MiB soft` / goroutines in `!` `InfoDisclosure`) and Agent CPU % in `OverviewView` (`Host Status` / `Host & Workloads` and `Server Health`), `ServerCard.vue`, and `MonitoringView.vue`. Bump `AgentVersion` and `EXPECTED_AGENT_VERSION` to `"0.3.0"` and rebuild `agent/dist` static Linux binaries.

**Acceptance criteria:**
- [x] `OverviewView`, `ServerCard`, and `MonitoringView` display agent RSS against the 50 MiB ceiling and agent CPU % using existing design tokens (no hardcoded hex, no gradients, no hover scales).
- [x] `AgentVersion` (`agent/internal/config/config.go`) and `EXPECTED_AGENT_VERSION` (`desktop/src-tauri/src/ssh/bootstrap.rs`) match `"0.3.0"`.
- [x] `make agent-build` builds `linux/amd64` and `linux/arm64` `.xz` archives `< 4 MB`.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test && make agent-test`
- [x] Build succeeds: `make agent-build && pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Verify Overview -> Host Status, Servers card, and Monitoring summary render Agent RSS and CPU cleanly in light & dark mode.

**Dependencies:** Task 2, Task 3

**Files likely touched:**
- `desktop/src/features/dashboard/OverviewView.vue`
- `desktop/src/components/servers/ServerCard.vue`
- `desktop/src/features/monitoring/MonitoringView.vue`
- `agent/internal/config/config.go`
- `desktop/src-tauri/src/ssh/bootstrap.rs`

**Estimated scope:** Medium (5 files)

---

## Checkpoint: After Tasks 3–4
- [x] `make agent-build`, `cargo test`, `pnpm --dir desktop typecheck`, `pnpm --dir desktop lint`, and `pnpm --dir desktop test` pass
- [x] Agent self-telemetry flows end-to-end from `/proc/self` to Desktop UI

---

## Task 5: Fix `ContainerStatsPool` non-blocking polling, CPU baseline, and stale `prev` cleanup

**Description:** Update `agent/internal/metrics/stats_pool.go` to pass `stream=false&one-shot=true` to Docker Engine, fall back to agent-tracked `prevCPU`/`prevSystemCPU` when `precpu_stats` is empty, treat stale `prev` entries (`dt > 30s`) as a fresh baseline instead of emitting skewed I/O spikes, and prune entries for containers no longer polled.

**Acceptance criteria:**
- [x] Multi-container `CollectBatch` completes without 1-second-per-container Docker blocking when `one-shot=true` is supported, while preserving `precpu_stats` compatibility.
- [x] Stale `prev` entries (`dt > 30s`) reset cleanly without emitting bogus I/O spikes on stream restart; inactive IDs are pruned from `p.prev`.
- [x] Unit tests cover `one-shot=true` fallback CPU calculation, stale `prev` reset, and map pruning.

**Verification:**
- [x] Tests pass: `make agent-test`
- [x] Build succeeds: `make agent-build`
- [ ] Manual check: Stream 10+ containers and verify batch cadence stays aligned with the 2s interval and Network/Block I/O has no restart spikes.

**Dependencies:** None

**Files likely touched:**
- `agent/internal/metrics/stats_pool.go`
- `agent/internal/metrics/stats_pool_test.go`

**Estimated scope:** Small (2 files)

---

## Task 6: Fix `useContainerStats` cache & `hydratedStatsKeys` bug in `useMetrics.ts`

**Description:** Store container stats frames in a module-level bounded cache (`containerStatsHistoryByKey`, matching `hostHistoryByServer` in `useHostMetrics`) and fix `hydratedStatsKeys` so reopening `ContainerStatsTab` immediately restores retained samples and merges SQLite `containerStatsHistory` cleanly instead of starting empty.

**Acceptance criteria:**
- [x] `useContainerStats` reads/writes from module-level `containerStatsHistoryByKey` keyed by `${serverId}:${containerId}` (bounded to 1h / `MAX_HOST_METRICS_BUFFER_SAMPLES`).
- [x] Closing and reopening `ContainerStatsTab` for the same container preserves existing timeline samples and merges persisted SQLite frames without duplicate timestamps.
- [x] `clearHostMetricsHistory(serverId)` clears both host and container stats module caches for that server.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test -- metrics`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint`
- [ ] Manual check: Open container Statistics tab, navigate away, return, and verify the chart retains prior history.

**Dependencies:** None

**Files likely touched:**
- `desktop/src/composables/useMetrics.ts`
- `desktop/tests/metrics.spec.ts` (or existing metrics test file)

**Estimated scope:** Small (2 files)

---

## Task 7: Add `backgroundContainerStats` preference and `useContainerStatsMonitor` coordinator

**Description:** Add a `backgroundContainerStats` boolean preference (default `true`) across Rust (`UserPreferences` in `models/mod.rs`), TypeScript (`types/ipc.ts`, `stores/preferences.ts`), and `mockAdapter.ts`. Create `desktop/src/composables/useContainerStatsMonitor.ts` to coordinate one shared container stats stream per connected server, syncing running/paused containers and updating on Docker container lifecycle events (`start`, `stop`, `die`, `kill`, `pause`, `unpause`, `destroy`).

**Acceptance criteria:**
- [x] `backgroundContainerStats` persists in SQLite `UserPreferences` (defaults to `true` for existing DB rows).
- [x] `useContainerStatsMonitor` starts/stops per-server stats streams based on connection state and Docker events without tearing down on view navigation.
- [x] Disconnecting or removing a server cleanly stops its stats stream and clears stale active state.

**Verification:**
- [x] Tests pass: `cargo test --manifest-path desktop/src-tauri/Cargo.toml && pnpm --dir desktop test`
- [x] Build succeeds: `pnpm --dir desktop typecheck`
- [ ] Manual check: Verify unit tests cover container start/stop event stream updates and toggle disable/enable.

**Dependencies:** Task 5, Task 6

**Files likely touched:**
- `desktop/src-tauri/src/models/mod.rs`
- `desktop/src/types/ipc.ts`
- `desktop/src/stores/preferences.ts`
- `desktop/src/services/tauri/mockAdapter.ts`
- `desktop/src/composables/useContainerStatsMonitor.ts`

**Estimated scope:** Medium (5 files)

---

## Task 8: Wire app-level container stats into views and Settings -> General

**Description:** Mount `useContainerStatsMonitor` in `App.vue`, switch `OverviewView.vue`, `ContainersView.vue`, and `ContainerStatsTab.vue` to consume the shared live cache + SQLite history (falling back cleanly to on-demand single-container streaming if `backgroundContainerStats` is disabled), and add the `Background container stats` toggle in `SettingsView.vue` -> General.

**Acceptance criteria:**
- [x] Connected servers continuously collect stats for all running/paused containers regardless of active route/tab; opening any container's Statistics tab shows the existing rolling window immediately.
- [x] When `backgroundContainerStats` is toggled off in Settings -> General, background fleet collection stops and `ContainersView` / `ContainerStatsTab` fall back to view-scoped streaming.
- [x] Zero duplicate streams per server when navigating between Overview, Containers, and Container Detail.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop build`
- [ ] Manual check: Connect to a server, browse Logs/Images/Monitoring for 60s, then click any running container's Statistics tab and verify a full 1m timeline is immediately visible.

**Dependencies:** Task 7

**Files likely touched:**
- `desktop/src/App.vue`
- `desktop/src/features/dashboard/OverviewView.vue`
- `desktop/src/features/containers/ContainersView.vue`
- `desktop/src/components/containers/ContainerStatsTab.vue`
- `desktop/src/features/settings/SettingsView.vue`

**Estimated scope:** Medium (5 files)

---

## Checkpoint: Complete Verification
- [x] `make agent-test` passes
- [x] `make agent-build` produces `linux/amd64` and `linux/arm64` `.xz` bundles `< 4 MB`
- [x] `cargo check --manifest-path desktop/src-tauri/Cargo.toml && cargo test --manifest-path desktop/src-tauri/Cargo.toml` passes
- [x] `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test && pnpm --dir desktop build` passes
