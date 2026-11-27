# Contributing to Hako

This guide covers building Hako from source, understanding the repository layout, running verification gates, and cutting releases. For end-user installation and usage, see [README.md](./README.md).

---

## How It Works

```mermaid
flowchart LR
    UI["Vue 3 + TypeScript UI<br/>(Charts, Tables, Terminal)"] -->|"Tauri Commands & Channels"| RUST["Rust Desktop Core<br/>(SSH, mTLS, SQLite, OS Keychain)"]
    RUST -->|"gRPC over SSH (--stdio)<br/>or TLS 1.3 (:9443)"| AGENT["Go Agent (hako-agent)<br/>Static Linux Binary (< 50 MiB RAM)"]
    AGENT -->|"HTTP over Unix Socket"| DOCKER["Docker Engine<br/>(/var/run/docker.sock)"]
```

1. **`proto/hako/v1/` (Shared Contract):** Protocol Buffers define every request, response, and stream once. Both the Go agent and the Rust desktop core generate their types from these files.
2. **`agent/` (Remote Worker in Go):** A stateless Linux binary that listens on `stdin`/`stdout` (`--stdio`) or mTLS TCP (`serve`), translates gRPC calls into raw HTTP requests over `/var/run/docker.sock`, and reads `/proc` directly for host and agent metrics.
3. **`desktop/src-tauri/` (Desktop Engine in Rust):** Manages `~/.ssh/config` discovery, SSH tunnels (`russh`), OS Keychain secrets (`keyring`), SQLite history/preferences (`sqlx`), Tauri `Channel<T>` stream forwarding, and `tauri-plugin-updater`.
4. **`desktop/src/` (Frontend in Vue 3 + TypeScript):** Renders the desktop UI using Tailwind CSS, Reka UI primitives, Apache ECharts, and `xterm.js`.

---

## Prerequisites

| Tool | Version | Purpose |
|---|---|---|
| **Node.js & `pnpm`** | Node 20+ / `pnpm` 9+ | Installs frontend packages and runs Vite/Vitest. **Use `pnpm` (never `npm` or `bun`).** |
| **Rust & Cargo** | `1.89+` | Compiles the Tauri 2 desktop backend (`desktop/src-tauri/`). |
| **Go** | `1.24+` | Compiles and cross-compiles `hako-agent` for Linux (`amd64` and `arm64`). |
| **`protoc`** | Latest | Protocol Buffers compiler (`tonic-build` compiles `.proto` on `cargo build`; `make proto` regenerates Go stubs). |
| **Tauri OS deps** | — | Xcode Command Line Tools on macOS; WebKitGTK + `build-essential` on Linux; WebView2 + MSVC on Windows. See [Tauri Prerequisites](https://v2.tauri.app/start/prerequisites/). |

---

## Local Development

### Option A: UI-Only Mode (No Linux Server Needed)

When opened in a browser outside Tauri, Hako uses `desktop/src/services/tauri/mockAdapter.ts` with sample servers, containers, logs, and charts:

```bash
pnpm --dir desktop install
pnpm --dir desktop dev
```

### Option B: Full Desktop App (Tauri + Rust + Go Agent)

1. **Build the compressed Linux agent binaries** (bundled inside the desktop app for SSH auto-bootstrap):
   ```bash
   make agent-build
   ```
2. **Install frontend dependencies:**
   ```bash
   pnpm --dir desktop install
   ```
3. **Launch Hako in development mode:**
   ```bash
   pnpm --dir desktop exec tauri dev
   ```

To build a local release bundle (for example, macOS `.app` and `.dmg`):

```bash
make agent-build
pnpm --dir desktop exec tauri build
```

---

## Project Structure

```text
.
├── proto/hako/v1/                # Shared gRPC + Protobuf contracts (source of truth)
├── agent/                        # Go remote agent module (hako-agent)
│   ├── cmd/agent/                # CLI entry point (--stdio, serve, enroll, revoke, fingerprint)
│   ├── internal/docker/          # Lightweight HTTP-over-Unix-socket Docker Engine client
│   ├── internal/metrics/         # Lazy /proc readers & bounded container stats worker pool
│   ├── internal/security/        # mTLS setup, enrollment tokens, RBAC authorization
│   ├── internal/server/          # gRPC service handlers & audit interceptors
│   ├── deployments/              # Systemd unit file (hako-agent.service)
│   └── scripts/                  # Linux container smoke-test script (e2e-linux.sh)
├── desktop/                      # Tauri 2 desktop application
│   ├── src-tauri/                # Rust core (SSH tunnels, gRPC client, SQLite, OS Keychain)
│   ├── src/                      # Vue 3 + TypeScript frontend
│   └── tests/                    # Vitest component & composable test suite
├── packaging/                    # Homebrew Cask & Scoop manifest templates + render script
├── scripts/install.sh            # Universal macOS & Linux curl installer
├── .github/workflows/            # CI and cross-platform release workflows
├── Makefile                      # Protobuf codegen, Go agent tests/builds, packaging checks
├── AGENTS.md                     # Engineering guardrails and architecture rules
└── TechincalArchitecture.md      # Deep-dive architecture specification
```

---

## Verification Gates

Run the checks matching the part of the codebase you changed (also enforced in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml)):

| Area | Command | What it verifies |
|---|---|---|
| **Protobuf** | `make proto` | Regenerates Go bindings in `agent/internal/gen/hako/v1/` |
| **Go Agent** | `make agent-test` | Runs `go vet ./...` and `go test -race ./...` |
| **Agent Binaries** | `make agent-build agent-size-check` | Cross-compiles `linux/amd64` & `linux/arm64` binaries and enforces `.xz < 4 MiB` |
| **Linux Smoke Test** | `./agent/scripts/e2e-linux.sh` | Runs `hako-agent` inside an `alpine:3.21` Docker container |
| **Rust Core** | `cargo check --manifest-path desktop/src-tauri/Cargo.toml && cargo test --manifest-path desktop/src-tauri/Cargo.toml` | Typechecks and runs Rust unit & SQLite tests |
| **Frontend** | `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test && pnpm --dir desktop build` | Runs `vue-tsc`, ESLint, Vitest, and Vite build |
| **Packaging** | `make packaging-check` | Syntax-checks `scripts/install.sh`, `render-manifests.sh`, and Scoop/Homebrew templates |

---

## Releasing (Maintainers)

Releases are automated by [`.github/workflows/release.yml`](./.github/workflows/release.yml) when pushing a semver tag (`v*.*.*`).

### One-Time Repository Setup

1. Create public repositories `Panharoth06/homebrew-tap` and `Panharoth06/scoop-bucket`.
2. Configure GitHub Actions secrets in `Panharoth06/hako`:
   - `TAURI_SIGNING_PRIVATE_KEY` (generated via `tauri signer generate`; public key is committed in `desktop/src-tauri/tauri.conf.json`).
   - `TAP_GITHUB_TOKEN` (fine-grained PAT with `Contents: Read and write` on `homebrew-tap` and `scoop-bucket`).
   - Optional OS signing secrets (`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`) for notarized macOS builds.

### Cutting a Release

```bash
git push origin main
git tag v0.1.0 && git push origin v0.1.0
```

The release pipeline builds `hako-agent` + desktop packages for macOS (`aarch64`/`x64` `.dmg`), Windows (`x64` portable `.zip` + NSIS/MSI), and Linux (`x64`/`arm64` `.AppImage`/`.deb`/`.rpm`), signs `latest.json`, publishes `SHA256SUMS.txt`, and updates `Casks/hako.rb` and `bucket/hako.json`.

---

## Further Reading

- [AGENTS.md](./AGENTS.md) — Engineering constraints, UI design rules, and memory/security guardrails.
- [TechincalArchitecture.md](./TechincalArchitecture.md) — Deep-dive architecture specification.
