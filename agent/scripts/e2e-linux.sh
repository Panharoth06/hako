#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ARCH="$(uname -m)"
case "$ARCH" in
  arm64|aarch64) TARGET_ARCH="arm64" ;;
  x86_64|amd64)  TARGET_ARCH="amd64" ;;
  *)
    echo "Unsupported host architecture: $ARCH" >&2
    exit 1
    ;;
esac

if ! docker info >/dev/null 2>&1; then
  echo "Docker daemon is not running; skipping Linux container E2E test."
  exit 0
fi

BIN_PATH="$ROOT_DIR/agent/dist/dockview-agent-linux-$TARGET_ARCH"
if [[ ! -x "$BIN_PATH" ]]; then
  make -C "$ROOT_DIR" agent-build
fi

echo "Running Linux container E2E smoke check using $BIN_PATH..."
docker run --rm \
  -v "$BIN_PATH:/usr/local/bin/dockview-agent:ro" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  alpine:3.21 \
  sh -ec '
    dockview-agent --version
    # Verify --stdio exits cleanly (code 0) immediately upon stdin EOF
    printf "" | dockview-agent --stdio
    echo "Linux container E2E smoke check passed."
  '
