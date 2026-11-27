<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./hako-symbol-hexagon-eye-white.svg" />
    <img src="./hako-symbol-hexagon-eye.svg" alt="Hako logo" width="64" height="64" />
  </picture>
</p>

<h1 align="center">Hako</h1>

<p align="center">
  Manage Docker on remote Linux servers from a fast, local-first desktop app—no cloud backend, no web panel to expose, and under 50 MiB on your server.
</p>

<p align="center">
  <a href="https://github.com/Panharoth06/hako/releases"><img src="https://img.shields.io/github/v/release/Panharoth06/hako?display_name=tag&color=0ea5e9" alt="Latest Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-64748b" alt="macOS, Windows, Linux" />
  <img src="https://img.shields.io/badge/server%20agent-%3C50%20MiB%20RAM-10b981" alt="Server Agent under 50 MiB RAM" />
</p>

<p align="center">
  <img src="./docs/images/hako-preview.png" alt="Hako desktop application showing live host metrics and container management" width="900" />
</p>

---

## Installation

Download pre-built binaries from [GitHub Releases](https://github.com/Panharoth06/hako/releases) or install via your package manager:

### macOS (Apple Silicon & Intel)

- **Homebrew (recommended):**
  ```bash
  brew install --cask panharoth06/tap/hako
  ```
  > **Note:** Hako is not yet Apple-notarized, so Homebrew-installed builds are quarantined. After installing, run `xattr -dr com.apple.quarantine /Applications/Hako.app` (repeat after each `brew upgrade --cask hako`). The `curl` installer below clears this automatically.

- **`curl` installer:**
  ```bash
  curl -fsSL https://raw.githubusercontent.com/Panharoth06/hako/main/scripts/install.sh | sh
  ```
- **DMG installer:** Download `Hako_<version>_aarch64.dmg` (Apple Silicon) or `Hako_<version>_x64.dmg` (Intel) from [Releases](https://github.com/Panharoth06/hako/releases) and drag `Hako.app` into `/Applications`.

### Windows (64-bit)

- **Scoop (recommended):**
  ```powershell
  scoop bucket add panharoth06 https://github.com/Panharoth06/scoop-bucket
  scoop install hako
  ```
- **Installer:** Download `Hako_<version>_x64-setup.exe` or `Hako_<version>_x64_en-US.msi` from [Releases](https://github.com/Panharoth06/hako/releases).

### Linux (`x86_64` & `arm64`)

- **`curl` installer (AppImage + desktop entry):**
  ```bash
  curl -fsSL https://raw.githubusercontent.com/Panharoth06/hako/main/scripts/install.sh | sh
  ```
  Pass `--system` to install to `/usr/local/bin/hako` instead of `~/.local/bin/hako`.
- **Packages:** `.AppImage`, `.deb`, and `.rpm` packages are available on [GitHub Releases](https://github.com/Panharoth06/hako/releases).

---

## Why Hako?

Most Docker dashboards require running a persistent web UI, opening extra ports, or installing a heavy agent on every VPS. **Hako runs locally on your computer** and connects directly to your servers over SSH—just like `ssh`, `docker` context, or a database client.

- **Zero manual server setup:** Pick any host from `~/.ssh/config` (including `ProxyJump` bastions and `ssh-agent`). On first connect, Hako uploads a tiny static `hako-agent` binary to `~/.cache/hako/hako-agent` and runs it over your SSH session. When you disconnect, it exits and frees all memory.
- **Ultra-light server footprint:** `hako-agent` stays under a **50 MiB RAM ceiling** (36 MiB Go soft limit) and leaves no background service behind in SSH mode.
- **Full Docker workflow:**
  - Multi-server switcher with live connection and Docker daemon health status
  - Containers grouped by Compose stack, with start, stop, restart, pause, remove, inspect, and masked environment variables
  - Images (pull with live layer progress, tag, inspect, prune), Volumes, and Networks
  - Live host CPU, memory, swap, disk, load average, and per-container CPU/memory/network/I/O charts (cached locally for up to 1 hour)
  - Real-time container logs with search/filtering and an interactive terminal (`xterm.js`)
- **Optional persistent mTLS mode:** Prefer not to grant SSH access? Run `hako-agent serve` as a `systemd` service on port `9443` with mutual TLS and per-client roles (`viewer`, `operator`, `admin`).

---

## Getting Started

### Option 1: Connect via SSH (Recommended)

1. Verify you can SSH to your Linux server from a terminal (e.g., `ssh my-server`) and that your user can access Docker (`/var/run/docker.sock`).
2. Open **Hako** and click **Servers → Add Server → SSH**.
3. Choose a host imported from `~/.ssh/config` (or enter host, port, and username manually) and click **Connect**.

Hako automatically detects your server's architecture (`amd64` or `arm64`), uploads the verified `hako-agent` binary, and opens your dashboard.

### Option 2: Connect via Direct mTLS (`:9443`)

For hardened servers where SSH isn't available or you want role-based access control:

1. Download `hako-agent-linux-amd64` (or `arm64`) from [GitHub Releases](https://github.com/Panharoth06/hako/releases) to `/usr/local/bin/hako-agent` and make it executable:
   ```bash
   sudo curl -fsSL https://github.com/Panharoth06/hako/releases/latest/download/hako-agent-linux-amd64 -o /usr/local/bin/hako-agent
   sudo chmod +x /usr/local/bin/hako-agent
   ```
2. Install the systemd unit from [agent/deployments/hako-agent.service](./agent/deployments/hako-agent.service):
   ```bash
   sudo curl -fsSL https://raw.githubusercontent.com/Panharoth06/hako/main/agent/deployments/hako-agent.service -o /etc/systemd/system/hako-agent.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now hako-agent
   ```
3. Generate a one-time enrollment token on the server:
   ```bash
   sudo hako-agent enroll --role operator
   ```
4. In Hako, open **Servers → Add Server → Direct mTLS**, and paste the host, port (`9443`), enrollment token, and server SHA-256 fingerprint.

---

## Updating

- **In-app:** Hako checks for signed releases automatically and displays an update banner when a new version is available. You can also check manually under **Settings → About → Check for Updates** and click **Install & Restart**.
- **Homebrew:** `brew upgrade --cask hako`
- **Scoop:** `scoop update hako`
- **`curl`:** Re-run `curl -fsSL https://raw.githubusercontent.com/Panharoth06/hako/main/scripts/install.sh | sh`

---

## Security & Privacy

- **100% local-first:** No central server, account, or analytics telemetry.
- **OS Keychain storage:** SSH keys, passphrases, and mTLS client keys/pins are stored in macOS Keychain, Windows Credential Manager, or Linux Secret Service—never in plain SQLite.
- **Explicit host trust:** SSH host keys follow Trust-On-First-Use (TOFU) against `known_hosts` and reject mismatched keys; mTLS pins server SHA-256 certificate fingerprints.

---

## Troubleshooting

- **macOS says "Hako is damaged" or "cannot be opened because the developer cannot be verified"**  
  Release binaries are not yet Apple-notarized. Run:
  ```bash
  xattr -dr com.apple.quarantine /Applications/Hako.app
  ```
  This is expected for unsigned builds. Repeat it after each `brew install` or `brew upgrade`; the `curl` installer clears the flag automatically. If the app was moved to the Trash, reinstall with `brew reinstall --cask panharoth06/tap/hako` first.
- **Docker permission denied on your Linux server**  
  Ensure your SSH user can read `/var/run/docker.sock` (typically `sudo usermod -aG docker $USER`, then log out and back in) or uses rootless Docker.
- **Linux AppImage fails to launch (`dlopen(): error loading libfuse.so.2`)**  
  Install FUSE 2 (`sudo apt install libfuse2t64` on Ubuntu 24.04+, or `libfuse2` on older distros), or extract and run without FUSE:
  ```bash
  ~/.local/bin/hako --appimage-extract && ./squashfs-root/AppRun
  ```
- **Local desktop metrics & cache**  
  You can inspect or clear cached logs, events, and container stats history anytime under **Settings → Storage**.

---

## Uninstalling

- **macOS (Homebrew):** `brew uninstall --cask hako` (add `--zap` to remove app data)
- **macOS / Linux (`curl`):** `curl -fsSL https://raw.githubusercontent.com/Panharoth06/hako/main/scripts/install.sh | sh -s -- --uninstall`
- **Windows (Scoop):** `scoop uninstall hako`

---

## Contributing & Building from Source

Want to build Hako from source, run the tests, or contribute? See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

Licensed under the [MIT License](./LICENSE).
