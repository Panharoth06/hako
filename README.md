<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./hako-symbol-hexagon-eye-white.svg" />
    <img src="./hako-symbol-hexagon-eye.svg" alt="Hako logo" width="64" height="64" />
  </picture>
</p>

<h1 align="center">Hako</h1>

<p align="center">
  A fast, local-first desktop app for monitoring and managing Docker on remote Linux servers—without a cloud backend or heavy server agent.
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/desktop-Tauri%202%20%2B%20Vue%203-0ea5e9" alt="Tauri 2 + Vue 3" />
  <img src="https://img.shields.io/badge/agent-Go%20(%3C50%20MiB%20RAM)-10b981" alt="Go Agent under 50 MiB RAM" />
</p>

<p align="center">
  <img src="./docs/images/hako-preview.png" alt="Hako desktop application showing live host metrics and agent usage" width="900" />
</p>

---

## Why Hako Exists

If you run Docker on remote Linux servers (like a VPS, homelab box, or staging VM), you usually end up SSH-ing in and running `docker ps` or `docker logs` by hand—or deploying a heavy web dashboard on every server.

**Hako** takes a different approach:

- **Runs locally on your laptop** (macOS, Linux, or Windows) as a native desktop app.
- **Zero manual server setup over SSH:** Pick a host from your `~/.ssh/config`, and Hako automatically uploads a tiny Go binary (`hako-agent`) to `~/.cache/hako/hako-agent` and runs it over your SSH connection. When you disconnect, the agent exits cleanly.
- **Tiny server footprint:** `hako-agent` talks directly to `/var/run/docker.sock` and reads Linux `/proc` files without a heavy Docker SDK, staying under a **50 MiB memory ceiling** (with a 36 MiB Go soft limit).
- **Optional persistent mTLS mode:** For servers where SSH isn't available or you want role-based access control, you can run `hako-agent serve` as a `systemd` service on port `9443` with mutual TLS.

---

## What You Can Do With It

- **Manage multiple servers** from one window via SSH (`~/.ssh/config`, `ssh-agent`, `ProxyJump`) or direct mTLS.
- **Containers & Compose stacks:** View running and stopped containers grouped by Compose project, start/stop/restart/pause/remove containers, and inspect mounts, networks, and masked environment variables.
- **Images, Volumes & Networks:** List, inspect, pull images with live layer progress, tag, create volumes/networks, and prune unused resources.
- **Live Telemetry:** Monitor host CPU, memory, swap, disk, load average, `hako-agent` memory/CPU usage, and continuous per-container CPU, memory, network, and block I/O charts (persisted locally in SQLite for up to 1 hour).
- **Live Logs & Interactive Shell:** Stream container stdout/stderr logs with search and open an interactive terminal (`xterm.js`) inside any running container.

---

## How It Works (For First-Time Contributors)

If you are new to Tauri, Rust, or gRPC, here is the 30-second mental model of how the pieces connect:

```mermaid
flowchart LR
    UI["Vue 3 + TypeScript UI<br/>(Charts, Tables, Terminal)"] -->|"Tauri Commands & Channels"| RUST["Rust Desktop Core<br/>(SSH, mTLS, SQLite, OS Keychain)"]
    RUST -->|"gRPC over SSH (--stdio)<br/>or TLS 1.3 (:9443)"| AGENT["Go Agent (hako-agent)<br/>Static Linux Binary (< 50 MiB RAM)"]
    AGENT -->|"HTTP over Unix Socket"| DOCKER["Docker Engine<br/>(/var/run/docker.sock)"]
```

1. **`proto/hako/v1/` (The Shared Contract):** Protocol Buffers (`.proto` files) define every request, response, and stream once. Both the Go agent and the Rust desktop core generate their types from these files so they never drift out of sync.
2. **`agent/` (The Remote Worker in Go):** A small, stateless Linux binary that listens on `stdin`/`stdout` (`--stdio`) or mTLS TCP (`serve`), translates gRPC calls into raw HTTP requests over `/var/run/docker.sock`, and reads `/proc` directly for host and agent metrics.
3. **`desktop/src-tauri/` (The Desktop Engine in Rust):** Owns everything that needs OS access or long-lived connections—reading `~/.ssh/config`, opening SSH tunnels (`russh`), storing secrets in your OS Keychain (`keyring`), saving local preferences/history in SQLite (`sqlx`), and forwarding streams safely to the UI.
4. **`desktop/src/` (The Interface in Vue 3 + TypeScript):** Renders the desktop UI using Tailwind CSS, Reka UI primitives, Apache ECharts for graphs, and `xterm.js` for the container shell.

---

## Installation

Pre-built binaries are published on [GitHub Releases](https://github.com/Panharoth06/hako/releases) with SHA-256 verification and signed in-app auto-updates (`Settings → About`).

### macOS

- **Homebrew (recommended):**
  ```bash
  brew install --cask panharoth06/tap/hako
  ```
  *(Until Apple Developer notarization is enabled, add `--no-quarantine` or run `xattr -dr com.apple.quarantine /Applications/Hako.app` if Gatekeeper prompts.)*
- **`curl` installer:**
  ```bash
  curl -fsSL https://raw.githubusercontent.com/Panharoth06/hako/main/scripts/install.sh | sh
  ```
- **Manual DMG:** Download `Hako_<version>_aarch64.dmg` (Apple Silicon) or `Hako_<version>_x64.dmg` (Intel) from [Releases](https://github.com/Panharoth06/hako/releases) and drag `Hako.app` into `/Applications`.

### Windows

- **Scoop:**
  ```powershell
  scoop bucket add panharoth06 https://github.com/Panharoth06/scoop-bucket
  scoop install hako
  ```
- **Manual installer:** Download `Hako_<version>_x64-setup.exe` or `Hako_<version>_x64_en-US.msi` from [Releases](https://github.com/Panharoth06/hako/releases).

### Linux

- **`curl` installer (AppImage + desktop entry):**
  ```bash
  curl -fsSL https://raw.githubusercontent.com/Panharoth06/hako/main/scripts/install.sh | sh
  ```
  Pass `--system` to install to `/usr/local/bin/hako` instead of `~/.local/bin/hako`, or `--uninstall` to remove it.
- **Packages:** `.AppImage`, `.deb`, and `.rpm` artifacts for `x86_64` and `aarch64` are also attached to each [GitHub Release](https://github.com/Panharoth06/hako/releases).

---

## Prerequisites

Make sure you have these installed before building from source:

| Tool | Version | Why it is needed |
|---|---|---|
| **Node.js & `pnpm`** | Node 20+ / `pnpm` 9+ | Installs frontend packages and runs Vite/Vitest. **Use `pnpm` (do not use `npm` or `bun`).** |
| **Rust & Cargo** | `1.89+` | Compiles the Tauri 2 desktop backend (`desktop/src-tauri/`). |
| **Go** | `1.24+` | Compiles and cross-compiles `hako-agent` for Linux (`amd64` and `arm64`). |
| **`protoc`** *(optional)* | Latest | Protocol Buffers compiler—only needed if you edit files in `proto/hako/v1/` and run `make proto`. |
| **Tauri OS deps** | — | Xcode Command Line Tools on macOS; WebKitGTK + build-essential on Linux; WebView2 + MSVC on Windows. See [Tauri Prerequisites](https://v2.tauri.app/start/prerequisites/). |

---

## Quick Start

You can run Hako in two ways depending on what you want to work on:

### Option A: UI-Only Mode (Fastest — No Linux Server Needed)

Great if you are exploring the interface or working on Vue components. When opened in a regular browser instead of Tauri, Hako automatically uses a built-in mock adapter (`desktop/src/services/tauri/mockAdapter.ts`) with sample servers, containers, logs, and charts.

```bash
pnpm --dir desktop install
pnpm --dir desktop dev
```

Open the local URL printed by Vite (typically `http://localhost:1420`).

### Option B: Full Desktop App (Tauri + Rust + Go Agent)

If you want to launch the native desktop window and connect to real Linux Docker servers:

1. **Build the compressed Linux agent binaries** (these get bundled inside the desktop app for SSH auto-bootstrap):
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

To build a release bundle (for example, macOS `.app`):

```bash
make agent-build
pnpm --dir desktop exec tauri build --bundles app
```

---

## Connecting to a Remote Linux Server

### 1. SSH Mode (Recommended for Getting Started)

1. Make sure you can SSH into your Linux server from a terminal (e.g., `ssh my-server`), and that your user has permission to talk to Docker (`/var/run/docker.sock`).
2. Open Hako, go to **Servers → Add Server → SSH**.
3. Pick an entry discovered from `~/.ssh/config` (or enter host/port/user manually) and click **Connect**.
4. On first connect, Hako checks the remote CPU architecture (`amd64` or `arm64`), uploads the matching `hako-agent` binary to `~/.cache/hako/hako-agent`, verifies its SHA-256 checksum, and starts `hako-agent --stdio`.

### 2. Direct mTLS Daemon Mode (`:9443`)

For servers without SSH access or when you want explicit client roles (`viewer`, `operator`, `admin`):

1. Copy the built binary (`agent/dist/hako-agent-linux-amd64` or `arm64`) to `/usr/local/bin/hako-agent` on your Linux server.
2. Install and start the systemd unit from [agent/deployments/hako-agent.service](./agent/deployments/hako-agent.service):
   ```bash
   sudo cp agent/deployments/hako-agent.service /etc/systemd/system/hako-agent.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now hako-agent
   ```
3. Generate a one-time enrollment token on the server:
   ```bash
   sudo hako-agent enroll --role operator
   ```
4. In Hako, go to **Servers → Add Server → Direct mTLS**, paste the host, port (`9443`), enrollment token, and printed SHA-256 server fingerprint.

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
│   │   └── src/
│   │       ├── commands/         # Typed Tauri IPC commands exposed to the Vue frontend
│   │       ├── core/             # Connection supervisor actors & stream/session managers
│   │       ├── database/         # SQLite migrations & repositories
│   │       ├── grpc/             # Proto-to-UI mappers & TLS/SSH transport wrappers
│   │       ├── security/         # Pinned cert verification & OS Keychain store
│   │       └── ssh/              # ~/.ssh/config parser, russh tunnel & agent bootstrap
│   ├── src/                      # Vue 3 + TypeScript frontend
│   │   ├── components/           # Reusable UI primitives (Reka UI) & feature widgets
│   │   ├── composables/          # Stream lifecycle, container actions, metrics caching
│   │   ├── features/             # Route views (Overview, Servers, Containers, Monitoring, etc.)
│   │   ├── services/tauri/       # Typed IPC bridge & in-memory mock adapter
│   │   └── stores/               # Pinia stores (servers, connection state, preferences)
│   └── tests/                    # Vitest component & composable test suite
├── docs/images/                  # Documentation screenshots
├── Makefile                      # Protobuf codegen, Go agent tests, and Linux cross-builds
├── AGENTS.md                     # Engineering guardrails and architecture rules
└── LICENSE                       # MIT License
```

---

## Testing & Verification Commands

Run the checks matching the part of the codebase you changed:

| Area | Command | What it verifies |
|---|---|---|
| **Protobuf** | `make proto` | Regenerates Go bindings in `agent/internal/gen/hako/v1/` |
| **Go Agent** | `make agent-test` | Runs `go vet ./...` and `go test -race ./...` |
| **Agent Binaries** | `make agent-build` | Cross-compiles stripped `linux/amd64` and `linux/arm64` binaries + `.xz` archives |
| **Linux Smoke Test** | `./agent/scripts/e2e-linux.sh` | Runs `hako-agent` inside an `alpine:3.21` Docker container |
| **Rust Core** | `cargo check --manifest-path desktop/src-tauri/Cargo.toml && cargo test --manifest-path desktop/src-tauri/Cargo.toml` | Typechecks and runs Rust unit & SQLite tests |
| **Frontend** | `pnpm --dir desktop typecheck && pnpm --dir desktop lint && pnpm --dir desktop test` | Runs `vue-tsc`, ESLint, and Vitest unit tests |
| **Frontend Build** | `pnpm --dir desktop build` | Verifies production Vite bundle |

---

## Troubleshooting

- **"Bundled agent archive `hako-agent-linux-*.xz` not found" when running `tauri dev` or `tauri build`**  
  Run `make agent-build` first. Tauri bundles those `.xz` archives from `agent/dist/` into the desktop app so it can upload `hako-agent` over SSH.
- **Docker permission denied on the remote Linux server**  
  Make sure your SSH user can read `/var/run/docker.sock` (typically `sudo usermod -aG docker $USER`, then open a fresh SSH session) or is using rootless Docker.
- **Frontend dependency or script errors**  
  Always use `pnpm --dir desktop ...` instead of `npm` or `bun`.
- **`cargo` or `protoc` command not found**  
  Ensure `$HOME/.cargo/bin` (from [rustup](https://rustup.rs/)) and your `protoc` install directory are on your shell `PATH`.

---

## Releasing (Maintainers)

Releases are automated by [`.github/workflows/release.yml`](./.github/workflows/release.yml) when pushing a semver tag (`v*.*.*`).

### One-Time Repository Setup

1. Create public GitHub repositories `Panharoth06/homebrew-tap` and `Panharoth06/scoop-bucket`.
2. Add GitHub Actions secrets to `Panharoth06/hako`:
   - `TAURI_SIGNING_PRIVATE_KEY` (generated via `tauri signer generate`; public key is committed in `desktop/src-tauri/tauri.conf.json`).
   - `TAP_GITHUB_TOKEN` (fine-grained PAT with `Contents: Read and write` on `homebrew-tap` and `scoop-bucket`).
   - Optional OS signing secrets (`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`) when ready for notarized macOS builds.

### Cutting a Release

```bash
git tag v0.1.0
git push origin v0.1.0
```

The workflow builds `hako-agent` + desktop packages for macOS (`aarch64`/`x64` `.dmg`), Windows (`x64` portable `.zip` + NSIS/MSI), and Linux (`x64`/`arm64` `.AppImage`/`.deb`/`.rpm`), signs `latest.json`, publishes `SHA256SUMS.txt`, and updates the Homebrew Cask and Scoop manifest.

---

## Further Reading

- [AGENTS.md](./AGENTS.md) — Engineering constraints, UI design rules, and memory/security guardrails.
- [TechincalArchitecture.md](./TechincalArchitecture.md) — Deep-dive architecture specification.

---

## License

Licensed under the [MIT License](./LICENSE).
