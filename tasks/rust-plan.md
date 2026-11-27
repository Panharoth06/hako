# Implementation Plan: dockview Rust Core (`desktop/src-tauri/`) & Tauri IPC Integration (MVP)

> Task checklist: [tasks/rust-todo.md](./rust-todo.md)  
> Architecture specification: [TechincalArchitecture.md](../TechincalArchitecture.md) (v1.2)  
> Engineering guardrails: [AGENTS.md](../AGENTS.md)

---

## Overview

Build the Tauri 2 Rust desktop core (`desktop/src-tauri/`) and wire it to both the completed Vue 3 frontend (`desktop/src/`) and the Milestone 1 Go agent (`agent/` + `proto/dockview/v1/`). Rust acts as the local control plane: managing SQLite persistence (`sqlx`), OS Keychain secrets (`keyring`), `~/.ssh/config` discovery (`ssh2-config`), pure-Rust SSH tunneling and compressed agent auto-bootstrap (`russh`), TLS 1.3 mTLS enrollment/pinning (`rustls` + `rcgen`), per-server `tokio` Connection Supervisors over `tonic`, and coalesced Tauri v2 `Channel<T>` streams.

Per agreed planning decisions:
- **MVP Scope First:** Implement all MVP Rust capabilities (Servers, SSH auto-bootstrap, mTLS enrollment, Connection Supervisor, Containers, Host Metrics, Container Stats, Logs, Terminal, Preferences, Certificates). Defer Milestone 2 Go agent handlers (`ImageService`, `VolumeService`, `NetworkService`, `StreamDockerEvents`) and `HostCommandService`; expose clean `OPERATION_FAILED` (`Unimplemented`) responses from those deferred Tauri commands until Milestone 2.
- **Compressed Agent Packaging:** Bundle `agent/dist/dockview-agent-linux-{amd64,arm64}.xz` (`< 4 MB` each) as Tauri resources; stream via SSH `stdin` (`xz -dc` remotely when available, or local Rust `.xz` decompression fallback) with SHA-256 verification and `chmod 700 ~/.cache/dockview/dockview-agent`.
- **SSH `known_hosts` Policy:** Trust-on-First-Use (TOFU) — auto-append unknown host keys to `~/.ssh/known_hosts` on first connect and hard-fail with `CERTIFICATE_INVALID` on key mismatch.
- **Per-Server mTLS Client Identity:** Generate a dedicated ECDSA P-256 client keypair/certificate per enrolled mTLS server in the OS Keychain, mapped 1:1 to `servers.certificate_id` and deleted cleanly on `server_remove`.
- **Full Frontend Bridge Wiring:** Install `@tauri-apps/api`, bridge `IpcChannel<T>` to real Tauri v2 `Channel<T>` (including `Uint8Array` normalization for terminal streams), and subscribe to `server:connection-status` events while preserving `mockAdapter` for Vitest and browser-only dev.

---

## Architecture Decisions

- **Proto-First Single Source of Truth:** `desktop/src-tauri/build.rs` compiles `proto/dockview/v1/*.proto` via `tonic-build` + `prost-build` (`protoc` already installed) so Rust stubs never drift from Go (`agent/internal/gen/`) or `desktop/src/types/ipc.ts`.
- **Dual-Transport `tonic` Channels:**
  - *SSH Mode (`--stdio`):* `russh` opens a session (using `ssh-agent`, `IdentityFile`, and optional `ProxyJump` `direct-tcpip` forwarding), bootstraps `~/.cache/dockview/dockview-agent` if missing/outdated, runs `dockview-agent --stdio`, and adapts the SSH channel into `tokio::io::{AsyncRead, AsyncWrite}` for `tonic::transport::Endpoint::connect_with_connector`.
  - *Direct mTLS Mode (`:9443`):* `rustls` TLS 1.3 connector verifies the server leaf certificate's SHA-256 fingerprint against the expected or Keychain-pinned digest (failing closed on mismatch) and presents the server's Keychain-stored ECDSA P-256 client cert/key.
- **Connection Supervisor Actor:** One `tokio` task per registered server owns its `tonic::transport::Channel`, runs periodic/triggered `SystemService.HealthCheck`, distinguishes `AGENT_UNAVAILABLE` from `DOCKER_UNAVAILABLE`, performs exponential backoff with jitter on transient drops, and emits `server:connection-status` events.
- **Persistence & Secret Isolation:** SQLite (`sqlx`, WAL mode, foreign keys enabled, UTC timestamps, versioned migrations) stores server profiles, metadata, preferences, and certificate references (`certificate_id`). Private keys, passphrases, and pinned server SHA-256 fingerprints live exclusively in the OS Keychain (`keyring`).
- **Coalesced `Channel<T>` Streams:** Rust `StreamManager` registers active streams by UUID, coalesces log batches and terminal output chunks (~16–33 ms or 16 KB) before invoking `tauri::ipc::Channel::send()`, and immediately aborts the underlying gRPC stream on `*_stop`, `terminal_close`, channel drop, or server disconnect.

---

## Task List

### Phase 1: Tauri 2 Scaffold, Protobuf Codegen & Persistence
- [x] Task 1: Scaffold `desktop/src-tauri/` Tauri 2 workspace, `tonic-build` proto codegen, and brand icons
- [x] Task 2: Implement SQLite (`sqlx`) pool, WAL/FK pragmas, migrations, and typed repositories
- [x] Task 3: Implement OS Keychain (`keyring`) store and per-server ECDSA P-256 certificate manager

### Checkpoint: Foundation
- [x] `cargo check` and `cargo test` pass for `desktop/src-tauri/`
- [x] SQLite migrations, WAL/FK enforcement, Keychain trait abstraction, and `proto/dockview/v1/` Rust codegen verified

### Phase 2: Frontend Tauri Bridge, Preferences, Certificates & Error Model
- [x] Task 4: Implement Rust `AppError` mapping, `RequestMeta`, and `preferences_*` / `certificates_list` commands
- [x] Task 5: Wire `@tauri-apps/api` (`Channel<T>` bridge & `server:connection-status` listener) in `desktop/src/`

### Checkpoint: IPC Bridge & Local State
- [x] `cargo test` passes and `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test` remains green
- [x] Mock adapter continues to run all 61+ Vitest tests in Node/happy-dom while Tauri bridge uses real `Channel<T>`

### Phase 3: Dual-Transport Connectors (SSH Auto-Bootstrap & Direct mTLS)
- [x] Task 6: Implement `~/.ssh/config` parser (`ssh2-config`) and `ssh_hosts_discover` command
- [x] Task 7: Implement `russh` SSH connector, TOFU `known_hosts` check, `ProxyJump`, and `--stdio` stream adapter
- [x] Task 8: Implement SSH remote agent probe, bundled `.xz` upload + SHA-256 verification, and auto-bootstrap
- [x] Task 9: Implement TLS 1.3 mTLS `tonic` connector, SHA-256 fingerprint pinning, and `server_enroll`

### Checkpoint: Dual-Transport Connectivity
- [x] SSH config discovery, TOFU `known_hosts`, `.xz` bootstrap logic, and mTLS fingerprint pinning pass unit/integration tests
- [x] Both `--stdio` and mTLS connectors construct valid `tonic::transport::Channel` instances

### Phase 4: Connection Supervisor & Container Lifecycle
- [x] Task 10: Implement `ConnectionSupervisor` actor and all `server_*` Tauri commands
- [x] Task 11: Implement MVP `container_*` commands and clean `Unimplemented` handlers for deferred Milestone 2 commands

### Checkpoint: Server Management & Container Lifecycle
- [x] `server_add_ssh`, `server_enroll`, `server_connect`, `server_health`, and `container_*` commands compile and pass tests
- [x] `AGENT_UNAVAILABLE` vs `DOCKER_UNAVAILABLE` distinction preserved end-to-end

### Phase 5: Coalesced Streaming Channels & Desktop End-to-End Verification
- [x] Task 12: Implement `StreamManager` and `host_metrics_*` / `container_stats_*` Tauri channels
- [x] Task 13: Implement coalesced `logs_start` / `logs_stop` (`Channel<ContainerLogBatch>`) stream
- [x] Task 14: Implement bidirectional `terminal_open` / `terminal_write` / `terminal_resize` / `terminal_close`

### Checkpoint: MVP Rust Core & Tauri Integration Complete
- [x] `cd desktop/src-tauri && cargo check && cargo test` passes cleanly
- [x] `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test && pnpm --dir desktop build` passes cleanly
- [ ] End-to-end verification in Tauri dev window against `alpine:3.21` / local Linux SSH+Docker container succeeds

---

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| `cargo-tauri` CLI is not installed yet on dev machine | Medium | Install `@tauri-apps/cli` in `desktop/` devDependencies (`pnpm --dir desktop exec tauri ...`) or `cargo install tauri-cli` in Task 1 so builds work reproducibly via `pnpm`. |
| Remote SSH host lacks `xz` binary for `.xz` decompression | Medium | Probe `command -v xz` remotely; when unavailable, decompress `.xz` in Rust (`lzma-rs`) and stream raw/gzipped bytes instead, still verifying SHA-256. |
| `keyring` crate requires interactive OS Keychain unlock during headless `cargo test` | High | Abstract Keychain operations behind a `CredentialStore` trait with an in-memory mock implementation for unit tests and OS Keychain backend for runtime. |
| Terminal `Uint8Array` serialization mismatch over Tauri `Channel<T>` | High | Normalize `output.data` in `desktop/src/services/tauri/client.ts` (`Uint8Array.from(...)` / base64 decode) and test the bridge explicitly in Vitest. |
| `russh` `ProxyJump` and encrypted key edge cases | Medium | Support `ssh-agent` (`SSH_AUTH_SOCK`) first, then unencrypted `IdentityFile` / `known_hosts` TOFU, and document OpenSSH fallback boundary cleanly. |

---

## Open Questions

- None (all scope, packaging, `known_hosts` TOFU, per-server mTLS identity, and `@tauri-apps/api` bridge decisions resolved).
