# AGENTS.md — Hako Engineering Constitution

`Hako` (`hako`) is a local-first, cross-platform desktop application for monitoring and managing remote Linux Docker servers via an ultra-lightweight Go agent over either **SSH auto-bootstrap (`--stdio`)** or **direct mTLS (`:9443`)**.

The authoritative architecture specification is [TechincalArchitecture.md](./TechincalArchitecture.md) (v1.2). **Do not modify `TechincalArchitecture.md` unless the user explicitly asks.**

---

## 1. Repository Layout & Toolchain

Monorepo layout (proto-first):

```text
hako/
├── proto/hako/v1/       # Single source of truth (.proto contracts)
├── agent/               # Standalone Go module (static Linux binary)
└── desktop/             # Tauri 2 (src-tauri/ Rust) + Vue 3 / TypeScript / Vite
```

Standardized tooling:
- **Protobuf & Task Runner:** `protoc` + `make` (never introduce `buf` unless requested).
- **Remote Agent:** `go` (`CGO_ENABLED=0`, cross-compiled for `linux/amd64` and `linux/arm64`).
- **Desktop Core:** `cargo` / `rustc` (Tauri 2, `tokio`, `tonic`, `prost`, `sqlx`, `keyring`, `russh` + `ssh2-config`).
- **Desktop UI:** `pnpm` (Vue 3, TypeScript, Vite, Tailwind CSS, `shadcn-vue`, Pinia, `xterm.js`, Apache ECharts). Do not use `npm` or `bun`.

---

## 2. Current Build Scope (MVP-First)

Follow **Section 18 (MVP Scope)** of `TechincalArchitecture.md` until Milestone 1 is stable:
1. Desktop shell + local SQLite persistence + OS Keychain integration.
2. `~/.ssh/config` discovery (`russh` + `ssh2-config`), SSH auto-bootstrap (`--stdio`), and direct mTLS registration.
3. Ultra-lightweight Go agent (`--stdio` and `serve` modes).
4. Container listing and lifecycle (`start`, `stop`, `restart`).
5. Host CPU, memory, and disk monitoring.
6. Live container logs and interactive container terminal.

**Defer** advanced image, volume, network management, and `HostCommandService` until the core connection, metrics, logs, and terminal paths are solid.

---

## 3. Hard Engineering Guardrails

### 3.1 Go Agent (`agent/`) — Memory & Size Critical
- **Memory budget:** **12–40 MB typical RSS**, **50 MB hard ceiling**.
  - Set `debug.SetMemoryLimit(36 << 20)` and `GOGC=50` by default (respecting `GOMEMLIMIT`/`GOGC` env overrides), and `MemoryMax=50M` in the `systemd` unit.
- **Binary budget:** **< 10 MB** static binary (`CGO_ENABLED=0 -ldflags="-s -w" -trimpath`), **< 4 MB** compressed for SSH upload.
- **No heavy Docker SDK:** **Never** import `github.com/docker/docker/client`. Implement a slim typed REST client over stdlib `net/http` + `net.Dial("unix", "/var/run/docker.sock")` (and raw `Upgrade: tcp` for `exec`).
- **Slim JSON decoding:** Decode Docker responses into minimal fixed structs (only needed fields); avoid `map[string]any` allocations.
- **Zero-bloat host metrics:** Read Linux `/proc/*` and `syscall.Statfs` directly. Initialize samplers **lazily** (only while at least one client subscribes).
- **Bounded telemetry & buffers:**
  - Use a shared Metrics & Stats Hub with a bounded container-stats worker pool (e.g., max 8 concurrent calls) and size-1 coalescing (drop-oldest) subscriber channels.
  - Pool `4–8 KB` read/copy buffers with `sync.Pool`.
  - Shrink gRPC HTTP/2 buffers (`InitialWindowSize(64KB)`, `InitialConnWindowSize(64KB)`, `ReadBufferSize(8KB)`, `WriteBufferSize(8KB)`).
  - Keep the agent stateless: **zero** in-memory log history or metric ring buffers.
- **Clean `--stdio` lifecycle:** Exit cleanly on `stdin` EOF so no orphaned agent process or memory remains on the server after disconnect.

### 3.2 Desktop Rust Core (`desktop/src-tauri/`)
- **SSH transport:** Use pure-Rust `russh` + `ssh2-config` (`~/.ssh/config`, `ProxyJump`, `ssh-agent`, `known_hosts`), falling back to system OpenSSH only if required. Wrap SSH `--stdio` streams as `tokio::io::{AsyncRead, AsyncWrite}` for `tonic`.
- **Connection supervision:** One `tokio` Connection Supervisor actor per server; reuse one `tonic::transport::Channel`; distinguish `AGENT_UNAVAILABLE` from `DOCKER_UNAVAILABLE`.
- **Tauri v2 `Channel<T>` for streams:** Use scoped `tauri::ipc::Channel` (not global `emit()`) for terminal, logs, stats, and metrics. Coalesce log/terminal chunks in Rust (~16–33 ms or 16 KB) and stream raw `Uint8Array` bytes for `xterm.js`.
- **Never** expose arbitrary gRPC method invocation to Vue.
- **Persistence & Secrets:**
  - Store private keys, passphrases, and pinned server cert SHA-256 fingerprints in the OS Keychain (`keyring` crate)—**never** in SQLite.
  - Use SQLite (`sqlx`) with WAL mode, foreign keys enabled, parameterized SQL, UTC timestamps, and migrations.

### 3.3 Desktop Frontend Architecture (`desktop/src/`)
- Use Vue 3 Composition API (`<script setup lang="ts">`) with strict TypeScript (**no `any`**).
- Keep business logic in `composables/` and Rust, not `.vue` components.
- Keep Pinia for low-frequency shared state (`servers`, `connectionStatus`, `preferences`). Never push terminal output or high-frequency metrics into reactive Pinia stores.
- Virtualize large container/log lists (100+ rows) and cancel active streams on component unmount.

### 3.4 UI, Design System & Brand Rules
- **Reuse before building:** Always check `src/components/ui/`, `shadcn-vue`, `Reka UI`, `VueUse`, and existing feature components before writing new UI from scratch. Keep shared primitives in `src/components/ui/` with CVA/prop variants—no copy-pasted one-offs or parallel implementations.
- **No native browser controls:** Never ship default browser selects, checkboxes, radios, sliders, date pickers, file inputs, scrollbars, or validation bubbles. Use styled `shadcn-vue` / `Reka UI` primitives while preserving native semantics (and hide native file inputs behind styled triggers).
- **No hover scale animations:** Never apply `scale` transforms on hover (`hover:scale-*`, `transform: scale(...)`) or layout-shifting hover effects to buttons, cards, badges, or rows. Use color, border, or subtle elevation shifts instead.
- **No AI UI slop or gradients:** Never use decorative gradients, gradient text, glassmorphism/blur washes, or multi-color "AI" glows. Use flat surfaces, neutral cool-slate tokens (customize `shadcn-vue` defaults—avoid default warm gray), a single restrained technical blue/steel accent, and semantic status tokens (`green`/`amber`/`red`) for container states.
- **Token-only & live data:** Never hardcode hex colors, arbitrary pixel values, or demo/mock arrays inside `.vue` components. Derive counts, timestamps, labels, and statuses dynamically via shared helpers and design tokens.
- **Minimal copy & `!` progressive disclosure:** Keep UI copy minimal and modern (short labels, one-line empty states, no marketing copy, onboarding walls, or redundant inline paragraphs).
  - Put necessary explanations behind a small `!` info `<button>` with an accessible label and visible focus (never hover-only): hover/focus opens a 1–2 sentence tooltip; click/tap opens a popover for longer explanations.
  - **Never hide critical info behind `!`:** security warnings (e.g., certificate mismatch, `HostCommandService` opt-in), destructive confirmations, and error states must stay visible.
- **Layout stability & optimistic UI:** Skeletons must match final layout dimensions to prevent CLS; optimistic container actions (`start`/`stop`/`restart`) must show pending state and roll back cleanly on error.
- **Keyboard & desktop ergonomics:**
  - Every interactive element needs a logical Tab order and visible focus ring; never use hover-only row actions.
  - Use roving tabindex for composite widgets (container lists, sidebar/detail tabs), `aria-live` for async connection/action states, and explicit accessible labels for icon-only buttons.
  - Derive shortcut hints dynamically (`usePlatformShortcuts()` → `⌘` on macOS, `Ctrl` elsewhere; `aria-keyshortcuts="Meta+K Control+K"` on command/search triggers).
  - Respect `prefers-reduced-motion` and prevent theme flash on first paint.
- **Brand assets & typography:**
  - Use `hako-symbol-hexagon-eye.svg` (rendered via `currentColor` for light/dark theme switching) and `hako-symbol-hexagon-eye.png` (source for `cargo tauri icon`). Place runtime UI copies in `desktop/src/assets/brand/` when `desktop/` is scaffolded.
  - Font pairing: `Inter` for UI text and `JetBrains Mono` for container IDs, ports, logs, metrics, and `xterm.js` terminal.

### 3.5 Security Non-Negotiables
- Never expose Docker's unauthenticated TCP API.
- Enforce RBAC and input validation in the Go agent (never frontend-only).
- In `serve` (mTLS) mode, use `tls.VerifyClientCertIfGiven` + gRPC interceptor checks against `authorized_clients.json`; restrict unauthenticated access strictly to rate-limited `EnrollmentService.Enroll`.
- Keep `HostCommandService` disabled by default; when explicitly enabled, use direct `exec.CommandContext` (never `sh -c`) against allowlisted paths.
- Never log passwords, private keys, tokens, or unmasked sensitive environment variables.

---

## 4. Verification Gates

Before finishing any task, run the checks scoped to the modified components (do not skip checks):

- **Protobuf (`proto/`):** Regenerate Go & Rust bindings via `make` and verify both `agent/` and `desktop/src-tauri/` compile.
- **Go Agent (`agent/`):**
  - `go vet ./...`
  - `go test ./...`
  - When changing dependencies or build flags: verify static Linux binary size remains `< 10 MB` (`CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -trimpath ...`) and verify memory limits remain configured.
- **Rust Core (`desktop/src-tauri/`):**
  - `cargo check` and `cargo test`
- **Frontend (`desktop/`):**
  - `pnpm typecheck` (or `vue-tsc --noEmit`), `pnpm lint`, and `pnpm test` (when configured)

---

## 5. Git Workflow (Commit Every Patch or Feature)

- **Always commit completed work:** After finishing any patch (`fix:`), feature (`feat:`), or refactor (`refactor:`) and passing the Verification Gates above, stage and create a clean conventional commit before concluding (unless the user explicitly asks to keep changes uncommitted).
- **Keep commits clean and safe:** Check `git status -s` before committing to ensure no secrets, keys/certificates, local SQLite databases, `.env*` files, or build artifacts are staged.
