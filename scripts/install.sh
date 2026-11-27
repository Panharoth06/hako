#!/bin/sh
set -eu

REPO="Panharoth06/hako"
APP_NAME="Hako"
REQUESTED_VERSION="${HAKO_VERSION:-}"
SYSTEM_INSTALL=0
UNINSTALL=0

usage() {
  cat <<EOF
Hako Desktop Installer (macOS & Linux)

Usage:
  curl -fsSL https://raw.githubusercontent.com/${REPO}/main/scripts/install.sh | sh
  curl -fsSL https://raw.githubusercontent.com/${REPO}/main/scripts/install.sh | sh -s -- [options]

Options:
  --version <tag>   Install a specific release tag (e.g. v0.1.0 or 0.1.0)
  --system          Linux only: install system-wide into /usr/local/bin (uses sudo if needed)
  --uninstall       Remove installed Hako desktop files
  -h, --help        Show this help message
EOF
}

log() {
  printf '%s\n' "$*"
}

warn() {
  printf 'warning: %s\n' "$*" >&2
}

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "required command not found: $1"
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --version)
      shift
      [ "$#" -gt 0 ] || die "--version requires an argument"
      REQUESTED_VERSION="$1"
      ;;
    --system)
      SYSTEM_INSTALL=1
      ;;
    --uninstall)
      UNINSTALL=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "unknown option: $1"
      ;;
  esac
  shift
done

OS="$(uname -s)"
ARCH="$(uname -m)"

if [ "$UNINSTALL" -eq 1 ]; then
  case "$OS" in
    Darwin)
      if [ -d "/Applications/${APP_NAME}.app" ]; then
        if [ -w "/Applications" ]; then
          rm -rf "/Applications/${APP_NAME}.app"
        else
          sudo rm -rf "/Applications/${APP_NAME}.app"
        fi
        log "Removed /Applications/${APP_NAME}.app"
      else
        log "${APP_NAME}.app is not installed in /Applications"
      fi
      ;;
    Linux)
      for bin_path in "$HOME/.local/bin/hako" "/usr/local/bin/hako"; do
        if [ -e "$bin_path" ]; then
          if [ -w "$(dirname "$bin_path")" ]; then
            rm -f "$bin_path"
          else
            sudo rm -f "$bin_path"
          fi
          log "Removed $bin_path"
        fi
      done
      for desktop_file in \
        "$HOME/.local/share/applications/hako.desktop" \
        "/usr/local/share/applications/hako.desktop"; do
        [ -e "$desktop_file" ] && rm -f "$desktop_file" 2>/dev/null || true
      done
      for icon_file in \
        "$HOME/.local/share/icons/hicolor/512x512/apps/hako.png" \
        "/usr/local/share/icons/hicolor/512x512/apps/hako.png"; do
        [ -e "$icon_file" ] && rm -f "$icon_file" 2>/dev/null || true
      done
      log "Uninstalled Hako desktop files"
      ;;
    *)
      die "unsupported operating system: $OS"
      ;;
  esac
  exit 0
fi

need_cmd curl

resolve_latest_tag() {
  effective_url="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest")" ||
    die "failed to resolve latest release from GitHub"
  tag="${effective_url##*/}"
  case "$tag" in
    v*) printf '%s' "$tag" ;;
    *) die "unexpected release tag resolved from ${effective_url}" ;;
  esac
}

if [ -n "$REQUESTED_VERSION" ]; then
  case "$REQUESTED_VERSION" in
    v*) TAG="$REQUESTED_VERSION" ;;
    *) TAG="v${REQUESTED_VERSION}" ;;
  esac
else
  log "Resolving latest Hako release..."
  TAG="$(resolve_latest_tag)"
fi

VERSION="${TAG#v}"
BASE_URL="https://github.com/${REPO}/releases/download/${TAG}"

TMP_DIR="$(mktemp -d)"
MOUNT_DIR=""

cleanup() {
  if [ -n "$MOUNT_DIR" ] && [ -d "$MOUNT_DIR" ]; then
    hdiutil detach "$MOUNT_DIR" -quiet >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

verify_sha256() {
  file_path="$1"
  asset_name="$2"
  sums_path="$3"

  expected="$(awk -v name="$asset_name" '
    {
      f = $2
      sub(/^\*/, "", f)
      if (f == name) { print $1; exit }
    }
  ' "$sums_path")"

  [ -n "$expected" ] || die "checksum for ${asset_name} not found in SHA256SUMS.txt"

  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$file_path" | awk '{print $1}')"
  elif command -v shasum >/dev/null 2>&1; then
    actual="$(shasum -a 256 "$file_path" | awk '{print $1}')"
  else
    die "neither sha256sum nor shasum is available to verify download"
  fi

  [ "$actual" = "$expected" ] || die "checksum mismatch for ${asset_name} (expected ${expected}, got ${actual})"
}

install_macos() {
  need_cmd hdiutil
  need_cmd ditto

  case "$ARCH" in
    arm64|aarch64) ASSET="Hako_${VERSION}_aarch64.dmg" ;;
    x86_64|amd64) ASSET="Hako_${VERSION}_x64.dmg" ;;
    *) die "unsupported macOS architecture: $ARCH" ;;
  esac

  log "Downloading ${ASSET} (${TAG})..."
  curl -fL --progress-bar "${BASE_URL}/${ASSET}" -o "${TMP_DIR}/${ASSET}"
  curl -fsSL "${BASE_URL}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt"
  verify_sha256 "${TMP_DIR}/${ASSET}" "$ASSET" "${TMP_DIR}/SHA256SUMS.txt"

  MOUNT_DIR="${TMP_DIR}/mnt"
  mkdir -p "$MOUNT_DIR"
  hdiutil attach "${TMP_DIR}/${ASSET}" -nobrowse -readonly -quiet -mountpoint "$MOUNT_DIR"

  [ -d "${MOUNT_DIR}/${APP_NAME}.app" ] || die "${APP_NAME}.app not found inside ${ASSET}"

  TARGET_APP="/Applications/${APP_NAME}.app"
  log "Installing to ${TARGET_APP}..."
  if [ -w "/Applications" ]; then
    rm -rf "$TARGET_APP"
    ditto "${MOUNT_DIR}/${APP_NAME}.app" "$TARGET_APP"
    if command -v xattr >/dev/null 2>&1; then
      xattr -dr com.apple.quarantine "$TARGET_APP" >/dev/null 2>&1 || true
    fi
  else
    sudo rm -rf "$TARGET_APP"
    sudo ditto "${MOUNT_DIR}/${APP_NAME}.app" "$TARGET_APP"
    if command -v xattr >/dev/null 2>&1; then
      sudo xattr -dr com.apple.quarantine "$TARGET_APP" >/dev/null 2>&1 || true
    fi
  fi

  hdiutil detach "$MOUNT_DIR" -quiet >/dev/null 2>&1 || true
  MOUNT_DIR=""

  log "Hako ${TAG} installed to ${TARGET_APP}."
  log "Launch with: open -a Hako"
}

install_linux() {
  case "$ARCH" in
    x86_64|amd64) ASSET="Hako_${VERSION}_amd64.AppImage" ;;
    aarch64|arm64) ASSET="Hako_${VERSION}_aarch64.AppImage" ;;
    *) die "unsupported Linux architecture: $ARCH" ;;
  esac

  if [ "$SYSTEM_INSTALL" -eq 1 ] || [ "$(id -u)" -eq 0 ]; then
    BIN_DIR="/usr/local/bin"
    APP_DIR="/usr/local/share/applications"
    ICON_DIR="/usr/local/share/icons/hicolor/512x512/apps"
  else
    BIN_DIR="${HOME}/.local/bin"
    APP_DIR="${HOME}/.local/share/applications"
    ICON_DIR="${HOME}/.local/share/icons/hicolor/512x512/apps"
  fi

  log "Downloading ${ASSET} (${TAG})..."
  curl -fL --progress-bar "${BASE_URL}/${ASSET}" -o "${TMP_DIR}/${ASSET}"
  curl -fsSL "${BASE_URL}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt"
  verify_sha256 "${TMP_DIR}/${ASSET}" "$ASSET" "${TMP_DIR}/SHA256SUMS.txt"

  ICON_TMP="${TMP_DIR}/hako.png"
  if ! curl -fsSL "https://raw.githubusercontent.com/${REPO}/${TAG}/hako-symbol-hexagon-eye.png" -o "$ICON_TMP" 2>/dev/null; then
    curl -fsSL "https://raw.githubusercontent.com/${REPO}/main/hako-symbol-hexagon-eye.png" -o "$ICON_TMP" 2>/dev/null || true
  fi

  DESKTOP_TMP="${TMP_DIR}/hako.desktop"
  cat > "$DESKTOP_TMP" <<EOF
[Desktop Entry]
Name=Hako
Comment=Local-first desktop app for managing Docker on remote Linux servers
Exec=${BIN_DIR}/hako %U
Icon=hako
Type=Application
Categories=Development;System;Utility;
Terminal=false
StartupWMClass=hako
EOF

  run_priv() {
    if [ -w "$1" ] || [ "$(id -u)" -eq 0 ]; then
      shift
      "$@"
    else
      shift
      sudo "$@"
    fi
  }

  mkdir -p "$BIN_DIR" "$APP_DIR" "$ICON_DIR" 2>/dev/null || {
    sudo mkdir -p "$BIN_DIR" "$APP_DIR" "$ICON_DIR"
  }

  run_priv "$BIN_DIR" install -m 0755 "${TMP_DIR}/${ASSET}" "${BIN_DIR}/hako"
  run_priv "$APP_DIR" install -m 0644 "$DESKTOP_TMP" "${APP_DIR}/hako.desktop"
  if [ -s "$ICON_TMP" ]; then
    run_priv "$ICON_DIR" install -m 0644 "$ICON_TMP" "${ICON_DIR}/hako.png"
  fi

  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$APP_DIR" >/dev/null 2>&1 || true
  fi

  log "Hako ${TAG} installed to ${BIN_DIR}/hako."

  case ":${PATH}:" in
    *":${BIN_DIR}:"*) ;;
    *)
      warn "${BIN_DIR} is not in your PATH. Add it with: export PATH=\"${BIN_DIR}:\$PATH\""
      ;;
  esac

  if ! ldconfig -p 2>/dev/null | grep -q 'libfuse\.so\.2'; then
    if [ ! -e /usr/lib/libfuse.so.2 ] && [ ! -e /usr/lib/x86_64-linux-gnu/libfuse.so.2 ] && [ ! -e /usr/lib/aarch64-linux-gnu/libfuse.so.2 ]; then
      warn "libfuse2 was not detected. If the AppImage fails to launch, install libfuse2 (or libfuse2t64 on Ubuntu 24.04+) or run: ${BIN_DIR}/hako --appimage-extract"
    fi
  fi
}

case "$OS" in
  Darwin) install_macos ;;
  Linux) install_linux ;;
  *) die "unsupported OS '${OS}'. Use Scoop on Windows: scoop bucket add panharoth06 https://github.com/Panharoth06/scoop-bucket && scoop install hako" ;;
esac
