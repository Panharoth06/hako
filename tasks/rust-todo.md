# Rust Core & Tauri IPC Task Breakdown (`tasks/rust-todo.md`)

> Plan reference: [tasks/rust-plan.md](./rust-plan.md)  
> Scope: MVP `desktop/src-tauri/` + `@tauri-apps/api` bridge per [AGENTS.md](../AGENTS.md) and [TechincalArchitecture.md](../TechincalArchitecture.md).

---

## Task 1: Scaffold `desktop/src-tauri/` Tauri 2 workspace, `tonic-build` proto codegen, and brand icons

**Description:** Initialize `desktop/src-tauri/` with `Cargo.toml` (`tauri`, `tokio`, `tonic`, `prost`, `sqlx`, `keyring`, `russh`, `ssh2-config`, `rustls`, `rcgen`, `serde`, `tracing`, `uuid`, `sha2`), `build.rs` compiling `../../proto/dockview/v1/*.proto` via `tonic-build`, `tauri.conf.json` (window title `dockview`, CSP, bundled `agent/dist/*.xz` resources), default Tauri v2 capabilities, generated icons from `dockview-symbol-hexagon-eye.png`, and `@tauri-apps/cli` dev tool setup.

**Acceptance criteria:**
- [x] `desktop/src-tauri/build.rs` compiles all 6 `proto/dockview/v1/*.proto` files cleanly with `tonic-build` into `OUT_DIR`.
- [x] `tauri.conf.json` configures `frontendDist: "../dist"`, `devUrl: "http://localhost:5173"`, and bundles `agent/dist/dockview-agent-linux-*.xz` as resources.
- [x] `cargo check` succeeds on `desktop/src-tauri/` with generated Rust protobuf types accessible via `tonic::include_proto!("dockview.v1")`.

**Verification:**
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`
- [x] Manual check: Verify `cargo tauri icon` generated macOS/Windows/Linux icons from `dockview-symbol-hexagon-eye.png`.

**Dependencies:** None

**Files likely touched:**
- `desktop/src-tauri/Cargo.toml`
- `desktop/src-tauri/build.rs`
- `desktop/src-tauri/tauri.conf.json`
- `desktop/src-tauri/capabilities/default.json`
- `desktop/src-tauri/src/main.rs`
- `desktop/src-tauri/src/lib.rs`

**Estimated scope:** Medium (5–6 files)

---

## Task 2: Implement SQLite (`sqlx`) pool, WAL/FK pragmas, migrations, and typed repositories

**Description:** Create `desktop/src-tauri/src/database/` managing the local SQLite database inside the Tauri app data directory. Enforce `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, parameterized queries, and UTC ISO-8601 timestamps. Add initial SQL migrations for `servers`, `server_metadata`, `connection_history`, `preferences`, `pinned_resources`, `audit_history`, and `pinned_certificates` (storing certificate metadata & Keychain references only—never private keys). Implement typed repository CRUD methods.

**Acceptance criteria:**
- [x] Database initialization enables WAL mode and foreign key constraints and applies migrations idempotently on startup.
- [x] Repository methods cover `servers` CRUD, `server_metadata` upsert, `connection_history` append/prune, `preferences` get/set, and `pinned_certificates` list/delete.
- [x] Unit tests against temporary/in-memory SQLite verify cascading deletes (`server_remove`) and UTC timestamp round-trips.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test database::`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 1

**Files likely touched:**
- `desktop/src-tauri/src/database/mod.rs`
- `desktop/src-tauri/src/database/migrations/0001_init.sql`
- `desktop/src-tauri/src/database/repositories.rs`
- `desktop/src-tauri/src/models/mod.rs`

**Estimated scope:** Medium (3–4 files)

---

## Task 3: Implement OS Keychain (`keyring`) store and per-server ECDSA P-256 certificate manager

**Description:** Build `desktop/src-tauri/src/security/credentials.rs` defining a `CredentialStore` trait backed by the OS Keychain (`keyring` crate) for storing per-server ECDSA P-256 client private keys/certificates and pinned server SHA-256 fingerprints, plus an in-memory mock implementation for headless unit tests. Build `desktop/src-tauri/src/security/certificates.rs` using `rcgen` + `sha2` to generate ECDSA P-256 client keypairs/self-signed certs and compute normalized 64-char lowercase hex SHA-256 fingerprints.

**Acceptance criteria:**
- [x] Per-server ECDSA P-256 client certs/keys and pinned server fingerprints are stored solely in `CredentialStore` (never written to SQLite).
- [x] `compute_cert_sha256_hex` normalizes and matches the Go agent's SHA-256 fingerprint format (`[0-9a-f]{64}`).
- [x] Removing a server deletes its `certificate_id` entries from `CredentialStore` cleanly; unit tests verify generation, lookup, mismatch rejection, and deletion.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test security::`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 1

**Files likely touched:**
- `desktop/src-tauri/src/security/mod.rs`
- `desktop/src-tauri/src/security/credentials.rs`
- `desktop/src-tauri/src/security/certificates.rs`

**Estimated scope:** Medium (3 files)

---

## Checkpoint: Foundation (After Tasks 1–3)
- [x] `cd desktop/src-tauri && cargo check && cargo test` passes
- [x] Protobuf Rust stubs compile, SQLite migrations run cleanly, and Keychain/ECDSA P-256 tests pass without touching the host keychain
- [ ] Review with human before proceeding

---

## Task 4: Implement Rust `AppError` mapping, `RequestMeta`, and `preferences_*` / `certificates_list` commands

**Description:** Create `desktop/src-tauri/src/models/error.rs` implementing `AppError` and `AppErrorCode` serialized to match `desktop/src/types/ipc.ts` (`CONNECTION_FAILED`, `AUTHENTICATION_FAILED`, `CERTIFICATE_INVALID`, `PERMISSION_DENIED`, `DOCKER_UNAVAILABLE`, `AGENT_UNAVAILABLE`, `RESOURCE_NOT_FOUND`, `OPERATION_FAILED`, `OPERATION_TIMEOUT`, `STREAM_INTERRUPTED`, `INVALID_REQUEST`), plus `tonic::Status` / `AgentError` translation and `RequestMeta` generation. Implement and register `preferences_get`, `preferences_set`, and `certificates_list` Tauri commands.

**Acceptance criteria:**
- [x] Every `tonic::Code` and embedded `dockview.v1.AgentError` maps deterministically to `AppError` (preserving `AGENT_UNAVAILABLE` vs `DOCKER_UNAVAILABLE`).
- [x] `preferences_get` returns `UserPreferences` defaults matching `desktop/src/stores/preferences.ts` and persists updates via SQLite.
- [x] `certificates_list` returns `PinnedCertificate[]` combining SQLite metadata with verified Keychain existence.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test error:: commands::`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 2, Task 3

**Files likely touched:**
- `desktop/src-tauri/src/models/error.rs`
- `desktop/src-tauri/src/commands/mod.rs`
- `desktop/src-tauri/src/commands/settings.rs`
- `desktop/src-tauri/src/lib.rs`

**Estimated scope:** Medium (4 files)

---

## Task 5: Wire `@tauri-apps/api` (`Channel<T>` bridge & `server:connection-status` listener) in `desktop/src/`

**Description:** Add `@tauri-apps/api` to `desktop/package.json`, update `desktop/src/services/tauri/client.ts` (and `channel.ts` if needed) so `createTauriBridgeClient` instantiates real `@tauri-apps/api/core` `Channel<T>` instances forwarding events into the caller's `IpcChannel<T>` and normalizing `TerminalStreamEvent` `output.data` into `Uint8Array` (and converting `Uint8Array` in `terminal_write` cleanly). Add a `server:connection-status` Tauri event subscription helper wired at app startup so background supervisor state transitions update `useConnectionStore`. Keep `mockAdapter.ts` intact for Vitest and browser dev.

**Acceptance criteria:**
- [x] `createTauriBridgeClient` routes streaming commands (`logs_start`, `terminal_open`, `host_metrics_start`, `container_stats_start`) through real `@tauri-apps/api/core` `Channel`.
- [x] `TerminalStreamEvent` `output` payloads arriving from Tauri IPC as `number[]` or base64 convert cleanly into `Uint8Array` before hitting `IpcChannel`.
- [x] Unit tests in `desktop/tests/` verify the Tauri bridge `Channel` adapter and `server:connection-status` listener without breaking any existing mock tests.

**Verification:**
- [x] Tests pass: `pnpm --dir desktop test`
- [x] Build succeeds: `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop build`

**Dependencies:** Task 4

**Files likely touched:**
- `desktop/package.json`
- `desktop/src/services/tauri/client.ts`
- `desktop/src/composables/useServers.ts`
- `desktop/src/App.vue`
- `desktop/tests/tauri-bridge.spec.ts`

**Estimated scope:** Medium (4–5 files)

---

## Checkpoint: IPC Bridge & Local State (After Tasks 4–5)
- [x] `cd desktop/src-tauri && cargo check && cargo test` passes
- [x] `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test && pnpm --dir desktop build` passes
- [ ] Review with human before proceeding

---

## Task 6: Implement `~/.ssh/config` parser (`ssh2-config`) and `ssh_hosts_discover` command

**Description:** Create `desktop/src-tauri/src/ssh/config_parser.rs` using `ssh2-config` to parse `~/.ssh/config` (including `Include` files), extract concrete host aliases (skipping wildcard-only patterns such as `*`), and map `HostName`, `User`, `Port`, `IdentityFile`, and `ProxyJump` into `SshHostEntry`. Wire the `ssh_hosts_discover` Tauri command cleanly, returning an empty list if `~/.ssh/config` does not exist.

**Acceptance criteria:**
- [x] Parser resolves `HostName`, `User`, `Port` (default `22`), `IdentityFile`, and `ProxyJump` while ignoring wildcard-only blocks.
- [x] Missing `~/.ssh/config` returns `Ok(vec![])` without throwing an error.
- [x] Unit tests with fixture SSH config files verify `ProxyJump`, `IdentityFile` tilde expansion/formatting, and wildcard filtering.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test ssh::config_parser`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 4

**Files likely touched:**
- `desktop/src-tauri/src/ssh/mod.rs`
- `desktop/src-tauri/src/ssh/config_parser.rs`
- `desktop/src-tauri/src/commands/servers.rs`

**Estimated scope:** Small (2–3 files)

---

## Task 7: Implement `russh` SSH connector, TOFU `known_hosts` check, `ProxyJump`, and `--stdio` stream adapter

**Description:** Implement `desktop/src-tauri/src/ssh/tunnel.rs` using pure-Rust `russh` to establish authenticated SSH connections via `ssh-agent` (`SSH_AUTH_SOCK`) or configured `IdentityFile` private keys, supporting `ProxyJump` tunneling via `direct-tcpip` channels. Implement Trust-on-First-Use (TOFU) `~/.ssh/known_hosts` verification (auto-append unknown host keys; hard-fail with `CERTIFICATE_INVALID` on mismatched keys). Provide an `SshStdioStream` wrapper implementing `tokio::io::{AsyncRead, AsyncWrite}` over an SSH exec channel for `tonic::transport::Endpoint`.

**Acceptance criteria:**
- [x] TOFU `known_hosts` verifier accepts known matching keys, appends unknown host keys atomically, and rejects changed host keys with `CERTIFICATE_INVALID`.
- [x] `ProxyJump` hops chain through `direct-tcpip` channels cleanly before authenticating to the target host.
- [x] `SshStdioStream` implements `AsyncRead` + `AsyncWrite` cleanly and closes the SSH channel on drop/EOF.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test ssh::tunnel`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 6

**Files likely touched:**
- `desktop/src-tauri/src/ssh/tunnel.rs`
- `desktop/src-tauri/src/ssh/known_hosts.rs`

**Estimated scope:** Medium (2–3 files)

---

## Task 8: Implement SSH remote agent probe, `.xz` upload + SHA-256 verification, and auto-bootstrap

**Description:** Implement `desktop/src-tauri/src/ssh/bootstrap.rs` to inspect remote architecture (`uname -m` -> `amd64` / `arm64`) and check `~/.cache/dockview/dockview-agent --version` against the bundled agent version. If missing or outdated, locate the bundled `dockview-agent-linux-<arch>.xz` resource, upload it safely to `~/.cache/dockview/dockview-agent.tmp` via SSH exec `stdin` (`xz -dc` on remote if `command -v xz` succeeds, or local Rust `.xz` decompression fallback), verify the remote SHA-256 against the local digest, set `chmod 700`, and atomically `mv` into place before launching `~/.cache/dockview/dockview-agent --stdio`.

**Acceptance criteria:**
- [x] Maps `x86_64` -> `amd64` and `aarch64`/`arm64` -> `arm64`, returning structured `OPERATION_FAILED` for unsupported architectures.
- [x] Skips upload when remote `~/.cache/dockview/dockview-agent --version` already matches the bundled version.
- [x] Upload verifies SHA-256 checksum before `mv` and falls back to local Rust decompression if remote lacks `xz`.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test ssh::bootstrap`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 7

**Files likely touched:**
- `desktop/src-tauri/src/ssh/bootstrap.rs`
- `desktop/src-tauri/src/grpc/transport.rs`

**Estimated scope:** Medium (2–3 files)

---

## Task 9: Implement TLS 1.3 mTLS `tonic` connector, SHA-256 fingerprint pinning, and `server_enroll`

**Description:** Implement `desktop/src-tauri/src/grpc/transport.rs` (mTLS connector using `rustls` TLS 1.3 + `hyper_rustls` / `tokio_rustls`) enforcing explicit server certificate SHA-256 fingerprint verification (ignoring standard WebPKI CA chains in favor of pinned fingerprint verification) and presenting the server's Keychain-stored ECDSA P-256 client cert/key. Implement `server_enroll` to generate a new per-server client keypair, connect verifying `expectedFingerprint`, invoke `EnrollmentService.Enroll` with the one-time token, and persist the server + pinned certificate metadata in SQLite and Keychain only after enrollment succeeds.

**Acceptance criteria:**
- [x] Mismatched server SHA-256 fingerprint fails closed with `AppErrorCode::CERTIFICATE_INVALID` before sending the enrollment token or RPCs.
- [x] `server_enroll` sends `EnrollRequest{token, client_cert_pem, client_name}`, stores client keypair + pinned server fingerprint in Keychain, and saves `Server` + `PinnedCertificate` in SQLite.
- [x] Unit tests verify fingerprint mismatch rejection (even when cert is valid self-signed TLS 1.3) and successful client cert presentation.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test grpc::transport`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 3, Task 4

**Files likely touched:**
- `desktop/src-tauri/src/grpc/mod.rs`
- `desktop/src-tauri/src/grpc/transport.rs`
- `desktop/src-tauri/src/commands/servers.rs`

**Estimated scope:** Medium (3 files)

---

## Checkpoint: Dual-Transport Connectivity (After Tasks 6–9)
- [x] `cd desktop/src-tauri && cargo check && cargo test` passes
- [x] SSH config discovery, TOFU `known_hosts`, `.xz` bootstrap, and TLS 1.3 mTLS fingerprint pinning verified
- [ ] Review with human before proceeding

---

## Task 10: Implement `ConnectionSupervisor` actor and all `server_*` Tauri commands

**Description:** Implement `desktop/src-tauri/src/core/connection_supervisor.rs` running one `tokio` supervisor actor per registered server. Each supervisor manages the `ConnectionState` state machine (`DISCONNECTED` -> `CONNECTING` -> `AUTHENTICATING` -> `CONNECTED` / `DEGRADED` / `DOCKER_UNAVAILABLE` / `AGENT_UNAVAILABLE` / `CERTIFICATE_INVALID` / `UNAUTHORIZED` / `CONNECTION_TIMEOUT` -> `RECONNECTING`), reuses a single `tonic::transport::Channel`, emits `server:connection-status` events on transitions, logs `connection_history`, and caches `server_metadata`. Wire `server_add_ssh`, `server_add`, `server_remove`, `server_connect`, `server_disconnect`, `server_list`, `server_health`, and `server_info`.

**Acceptance criteria:**
- [x] `server_health` probes `SystemService.HealthCheck` and returns `DOCKER_UNAVAILABLE` (`agentReachable: true, dockerReachable: false`) without tearing down the gRPC channel.
- [x] Reconnect loop uses exponential backoff with jitter and stops immediately on `server_disconnect` or `server_remove`.
- [x] `server_remove` terminates the supervisor, cancels active streams for that server, deletes SQLite rows, and deletes Keychain credentials.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test core::connection_supervisor`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 8, Task 9

**Files likely touched:**
- `desktop/src-tauri/src/core/mod.rs`
- `desktop/src-tauri/src/core/connection_supervisor.rs`
- `desktop/src-tauri/src/commands/servers.rs`
- `desktop/src-tauri/src/lib.rs`

**Estimated scope:** Medium (4 files)

---

## Task 11: Implement MVP `container_*` commands and clean `Unimplemented` handlers for deferred commands

**Description:** Implement `desktop/src-tauri/src/commands/containers.rs` (`container_list`, `container_inspect`, `container_start`, `container_stop`, `container_restart`, `container_pause`, `container_unpause`, `container_remove`) translating typed Tauri arguments to `ContainerServiceClient` RPCs over the server's supervisor `tonic::transport::Channel` and recording `audit_history` entries for mutations. Add lightweight deferred command stubs (`image_*`, `volume_*`, `network_*`, `docker_events_start/stop`) returning structured `OPERATION_FAILED` (`Unimplemented in MVP`) errors so every frontend IPC signature resolves cleanly.

**Acceptance criteria:**
- [x] All 8 container commands map proto fields (`ContainerSummary`, `ContainerDetails`, `ContainerPort`, `ContainerMount`, `ContainerNetworkAttachment`, `ContainerEnvVar`) accurately to `desktop/src/types/ipc.ts`.
- [x] Lifecycle actions (`start`, `stop`, `restart`, `pause`, `unpause`, `remove`) map to typed `ContainerActionType` enums and validate inputs before RPC dispatch.
- [x] Deferred Milestone 2 commands (`image_*`, `volume_*`, `network_*`, `docker_events_*`) are registered and return non-panicking structured `AppError` responses.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test commands::containers`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 10

**Files likely touched:**
- `desktop/src-tauri/src/commands/containers.rs`
- `desktop/src-tauri/src/commands/deferred.rs`
- `desktop/src-tauri/src/grpc/client.rs`
- `desktop/src-tauri/src/lib.rs`

**Estimated scope:** Medium (4 files)

---

## Checkpoint: Server Management & Container Lifecycle (After Tasks 10–11)
- [x] `cd desktop/src-tauri && cargo check && cargo test` passes
- [x] Connection supervisor state machine, `AGENT_UNAVAILABLE` vs `DOCKER_UNAVAILABLE`, and container CRUD/actions compile and pass tests
- [ ] Review with human before proceeding

---

## Task 12: Implement `StreamManager` and `host_metrics_*` / `container_stats_*` Tauri channels

**Description:** Create `desktop/src-tauri/src/core/stream_manager.rs` tracking active streaming sessions by `session_id` (and `server_id` for bulk cancellation on disconnect) with clean `CancellationToken` / `JoinHandle` teardown. Implement `host_metrics_start` / `host_metrics_stop` (`Channel<HostMetricsFrame>`) and `container_stats_start` / `container_stats_stop` (`Channel<ContainerStatsFrame>`) backed by `SystemService.StreamHostMetrics` and `ContainerService.StreamContainerStats`.

**Acceptance criteria:**
- [x] Calling `host_metrics_stop` or `container_stats_stop` immediately cancels the corresponding gRPC stream task and removes it from `StreamManager`.
- [x] Server disconnect or channel send failure automatically cancels all active metrics/stats streams for that server.
- [x] Proto timestamps (`timestamp_unix_ms`) convert to UTC ISO-8601 strings expected by `useMetrics.ts`.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test core::stream_manager commands::metrics`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 10

**Files likely touched:**
- `desktop/src-tauri/src/core/stream_manager.rs`
- `desktop/src-tauri/src/commands/metrics.rs`
- `desktop/src-tauri/src/lib.rs`

**Estimated scope:** Medium (3 files)

---

## Task 13: Implement coalesced `logs_start` / `logs_stop` (`Channel<ContainerLogBatch>`) stream

**Description:** Implement `logs_start` and `logs_stop` in `desktop/src-tauri/src/commands/logs.rs` subscribing to `ContainerService.StreamContainerLogs`, coalescing incoming log entries in Rust (~20 ms timer or max batch threshold) to avoid flooding the WebView, summing `dropped_count`, and forwarding `ContainerLogBatch` over `tauri::ipc::Channel<ContainerLogBatch>`. Register the session in `StreamManager` for immediate cancellation on `logs_stop` or server disconnect.

**Acceptance criteria:**
- [x] High-frequency log frames coalesce over a bounded ~20 ms / 16 KB window before crossing Tauri IPC, preserving `droppedCount`.
- [x] `LogStreamType` maps to `'stdout' | 'stderr'` and `timestamp_unix_ms` converts to UTC ISO-8601 strings.
- [x] Calling `logs_stop` or dropping the channel aborts the gRPC stream promptly without leaking tasks.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test commands::logs`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`

**Dependencies:** Task 12

**Files likely touched:**
- `desktop/src-tauri/src/commands/logs.rs`
- `desktop/src-tauri/src/lib.rs`

**Estimated scope:** Small (2 files)

---

## Task 14: Implement bidirectional `terminal_open` / `terminal_write` / `terminal_resize` / `terminal_close`

**Description:** Implement `desktop/src-tauri/src/commands/terminal.rs` and `desktop/src-tauri/src/core/session_manager.rs` managing bidirectional `TerminalService.OpenTerminal` streams. Send `TerminalOpenRequest` as the first message, route `terminal_write` (`Vec<u8>`) and `terminal_resize` (`cols`, `rows`) through a bounded `tokio::sync::mpsc` outbound channel, coalesce inbound PTY `output` bytes (~16 ms or 16 KB) before sending `TerminalStreamEvent::Output` over `tauri::ipc::Channel<TerminalStreamEvent>`, and forward `exit`, `error`, and `closed` variants cleanly. Tear down immediately on `terminal_close` or channel drop.

**Acceptance criteria:**
- [x] First outbound proto message is always `TerminalOpenRequest`, followed by `TerminalInput`, `TerminalResize`, and `TerminalClose`.
- [x] Inbound PTY `output` chunks coalesce up to ~16 ms / 16 KB and deliver raw bytes without UTF-8 line splitting.
- [x] `terminal_close` or server disconnect sends `TerminalClose` and cancels both reader/writer tasks cleanly.

**Verification:**
- [x] Tests pass: `cd desktop/src-tauri && cargo test commands::terminal core::session_manager`
- [x] Build succeeds: `cd desktop/src-tauri && cargo check`
- [ ] Manual check: Run `pnpm --dir desktop exec tauri dev`, add an SSH/mTLS Linux Docker host (e.g. local Docker SSH container), and verify container list, actions, host metrics, live logs, and interactive `xterm.js` terminal end-to-end.

**Dependencies:** Task 12

**Files likely touched:**
- `desktop/src-tauri/src/core/session_manager.rs`
- `desktop/src-tauri/src/commands/terminal.rs`
- `desktop/src-tauri/src/lib.rs`

**Estimated scope:** Medium (3 files)

---

## Checkpoint: MVP Rust Core & Tauri Integration Complete (After Tasks 12–14)
- [x] `cd desktop/src-tauri && cargo check && cargo test` passes cleanly
- [x] `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test && pnpm --dir desktop build` passes cleanly
- [x] All security and performance guardrails in `AGENTS.md` verified (OS Keychain for secrets/keys, SQLite WAL + FK, `Channel<T>` coalescing, no arbitrary RPC command, `AGENT_UNAVAILABLE` vs `DOCKER_UNAVAILABLE` distinction)
- [ ] End-to-end Tauri desktop session verified against live Go agent (`--stdio` SSH bootstrap and `serve` mTLS)
