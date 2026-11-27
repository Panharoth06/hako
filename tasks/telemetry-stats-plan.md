# Implementation Plan: Agent Self-Telemetry & Continuous Container Statistics

> Task checklist: [tasks/telemetry-stats-todo.md](./telemetry-stats-todo.md)  
> Architecture specification: [TechincalArchitecture.md](../TechincalArchitecture.md) (v1.2)  
> Engineering guardrails: [AGENTS.md](../AGENTS.md)

---

## Overview

Deliver two related observability improvements across `proto/`, `agent/`, `desktop/src-tauri/`, and `desktop/src/`:
1. **Lightweight `dockview-agent` Self-Telemetry:** Expose agent process RSS, process CPU%, configured memory limit (`GOMEMLIMIT` / 36 MiB soft default under the 50 MB hard ceiling), and goroutine count on both `HostMetricsResponse` (2s stream in Monitoring) and `HealthCheckResponse` (20s supervisor health check in Overview & Servers), using lazy `/proc/self/statm` and `/proc/self/stat` reads with zero background goroutines.
2. **Continuous, Reliable Container Statistics:** Fix the root causes making container stats appear only after clicking into a container's Statistics tab (`ContainersView` unmount stopping streams, `OverviewView` `onDeactivated` stopping streams, `hydratedStatsKeys` skipping SQLite history on revisit, and `ContainerStatsPool` cold/stale `prev` counters + 1s-per-container blocking `stream=false` calls). Replace view-bound polling with an app-level, event-aware container stats coordinator for connected servers backed by a shared in-memory + SQLite rolling cache and non-blocking Docker `one-shot=true` polling.

---

## Architecture Decisions

- **Backwards-Compatible Proto (`proto/dockview/v1/system.proto`):**
  - Add `message AgentProcessMetrics { uint64 rss_bytes = 1; double cpu_percent = 2; uint64 memory_limit_bytes = 3; uint32 goroutines = 4; }` and attach `AgentProcessMetrics agent_metrics = 7;` to `HealthCheckResponse`.
  - Add optional `uint64 agent_rss_bytes = 14;`, `double agent_cpu_percent = 15;`, `uint64 agent_memory_limit_bytes = 16;`, and `uint32 agent_goroutines = 17;` to `HostMetricsResponse` so existing DB/chart flows remain backwards-compatible.
- **Lazy, Zero-Bloat Self-Telemetry (`agent/internal/metrics/`):**
  - Implement `SelfMetricsCollector` reading `/proc/self/statm` (resident pages × `os.Getpagesize()`), `/proc/self/stat` (utime + stime ticks delta over wall-clock elapsed × 100%, returning `0` on baseline sample and guarding against clock/counter underflow), `runtime.NumGoroutine()`, and `debug.SetMemoryLimit(-1)`.
  - Sample **only** inside `ProcCollector.Sample` (while `StreamHostMetrics`/`GetHostMetrics` is active) and `SystemServer.HealthCheck` (20s supervisor cadence). Do not spawn new background tickers in the agent.
- **Health Event Propagation (`desktop/src-tauri/` + Pinia):**
  - Add `AgentProcessMetrics` to `HealthStatus` (`models/mod.rs`) and `agent_*` fields to `HostMetricsFrame` (mapped in `grpc/client.rs` and `types/ipc.ts`).
  - Emit updated `HealthStatus` (or store latest `HealthStatus` on `SupervisorRegistry` periodic health ticks via a scoped `server:health-status` Tauri event) so `Overview -> Host Status` and `Servers` update agent RSS / CPU every 20s automatically without extra polling.
- **Non-Blocking Container Stats Polling (`agent/internal/metrics/stats_pool.go`):**
  - Query `/containers/{id}/stats?stream=false&one-shot=true` (falling back gracefully if `precpu_stats` is empty by computing CPU delta against agent-tracked `prevCPU` + `prevSystemCPU` alongside `prevNet` / `prevBlk`). This eliminates Docker Engine's 1-second blocking wait per container so a 20-container batch finishes in milliseconds within the 8-worker cap.
  - Prune `p.prev` entries not seen recently and treat stale `prev` entries (e.g., `dt > 30s`) as a fresh baseline so reconnecting or reopening a container never emits an artificial I/O spike.
- **Seamless UX for Continuous Container Statistics (`desktop/src/`):**
  - **Shared Module-Level History Cache (`useMetrics.ts`):** Fix the `hydratedStatsKeys` bug by storing container stats frames in a module-level map (`containerStatsHistoryByKey`, matching `hostHistoryByServer`) so navigating away and back to `ContainerStatsTab` never discards history or skips SQLite hydration.
  - **Background App-Level Container Stats Coordinator (`useContainerStatsMonitor.ts`):** Run automatically for connected servers while the desktop app is open (with a `backgroundContainerStats` toggle in Settings -> General, enabled by default):
    - Syncs running/paused containers on connect and reacts to `StreamDockerEvents` (`start`, `stop`, `die`, `kill`, `pause`, `unpause`, `destroy`) to keep the monitored container ID set up to date without restarting streams unnecessarily.
    - Streams at `preferencesStore.metricsIntervalSeconds` for the active/selected server (and a conservative cadence or shared stream for other connected servers) so `Overview`, `Containers`, and `ContainerDetail -> Statistics` always have live metrics and a warm 1-hour rolling history immediately on click.
- **Agent Binary Refresh:**
  - Bump `AgentVersion` (`agent/internal/config/config.go`) and `EXPECTED_AGENT_VERSION` (`desktop/src-tauri/src/ssh/bootstrap.rs`) to `"0.3.0"` and run `make agent-build` so SSH auto-bootstrap automatically upgrades cached remote binaries.

---

## Task List

### Phase 1: Proto & Go Agent Self-Telemetry
- [x] Task 1: Extend `system.proto` with agent self-telemetry fields and regenerate Go & Rust bindings
- [x] Task 2: Implement lazy `/proc/self` telemetry sampler in `agent/` and wire into `ProcCollector` and `SystemServer.HealthCheck`

### Checkpoint: Agent Self-Telemetry Foundation
- [x] `make proto`, `make agent-test`, and `cargo check` pass

### Phase 2: Rust Core & Desktop UI for Agent Usage
- [x] Task 3: Map agent self-telemetry in Rust (`models`, `grpc/client`, `connection_supervisor` health emission) and TypeScript (`types/ipc`, `mockAdapter`)
- [x] Task 4: Display Agent RSS / 50 MiB ceiling and Agent CPU % in Overview, Servers, and Monitoring, and rebuild `agent/dist` (`0.3.0`)

### Checkpoint: Agent Self-Telemetry End-to-End
- [x] `make agent-build` succeeds; Rust & frontend checks pass; agent usage displays in UI

### Phase 3: Fix Container Statistics & Continuous All-Container Monitoring
- [x] Task 5: Upgrade `ContainerStatsPool` (`one-shot=true` + agent-side CPU/IO baseline, stale `prev` reset, and pruning)
- [x] Task 6: Fix `useContainerStats` module-level cache and `hydratedStatsKeys` bug in `useMetrics.ts`
- [x] Task 7: Add `backgroundContainerStats` preference and shared `useContainerStatsMonitor` coordinator
- [x] Task 8: Wire app-level background container stats into `App.vue`, `OverviewView`, `ContainersView`, `ContainerStatsTab`, and `SettingsView`

### Checkpoint: Complete Verification
- [x] All Go, Rust, and frontend test/lint/typecheck/build gates pass

---

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Older Docker Engines ignore `one-shot=true` or return empty `precpu_stats` | Med | Compute CPU% from `precpu_stats` when valid, otherwise fall back to agent-cached `prevCPU` / `prevSystemCPU` deltas across ticks. |
| Background container stats on many containers increases SSH/Docker traffic | Med | Use `one-shot=true` + 8-worker cap in agent, share one stream per connected server instead of per-view streams, and expose a `backgroundContainerStats` toggle in Settings -> General. |
| SSH auto-bootstrap uses stale cached `0.2.0` binary on remote hosts | High | Bump `AgentVersion` and `EXPECTED_AGENT_VERSION` to `"0.3.0"` and rebuild `agent/dist/*.xz` via `make agent-build`. |
| Writing new agent metrics columns to SQLite unnecessarily bloats DB | Low | Keep agent self-telemetry live on `HealthStatus` and `HostMetricsFrame` (or optional defaults on DB read) without adding heavy DB churn. |

---

## Open Questions

- None.
