#!/usr/bin/env bash
set -euo pipefail

# Render Homebrew Cask and Scoop bucket manifests from release checksums.
# Usage:
#   ./packaging/render-manifests.sh <version> <sha256sums_file> <output_dir>

if [ "$#" -ne 3 ]; then
  echo "Usage: $0 <version> <sha256sums_file> <output_dir>" >&2
  exit 2
fi

VERSION="${1#v}"
SUMS_FILE="$2"
OUT_DIR="$3"

lookup_sha() {
  local asset="$1"
  local digest
  digest="$(awk -v name="$asset" '
    {
      f = $2
      sub(/^\*/, "", f)
      if (f == name) { print $1; exit }
    }
  ' "$SUMS_FILE")"
  if [ -z "$digest" ]; then
    echo "error: missing checksum for ${asset} in ${SUMS_FILE}" >&2
    exit 1
  fi
  printf '%s' "$digest"
}

SHA_DARWIN_ARM64="$(lookup_sha "Hako_${VERSION}_aarch64.dmg")"
SHA_DARWIN_X64="$(lookup_sha "Hako_${VERSION}_x64.dmg")"
SHA_WIN_ZIP="$(lookup_sha "Hako_${VERSION}_windows-x64-portable.zip")"

mkdir -p "${OUT_DIR}/homebrew/Casks" "${OUT_DIR}/scoop/bucket"

sed \
  -e "s/{{VERSION}}/${VERSION}/g" \
  -e "s/{{SHA256_DARWIN_ARM64}}/${SHA_DARWIN_ARM64}/g" \
  -e "s/{{SHA256_DARWIN_X64}}/${SHA_DARWIN_X64}/g" \
  packaging/homebrew/hako.rb.tmpl > "${OUT_DIR}/homebrew/Casks/hako.rb"

sed \
  -e "s/{{VERSION}}/${VERSION}/g" \
  -e "s/{{SHA256_WINDOWS_ZIP}}/${SHA_WIN_ZIP}/g" \
  packaging/scoop/hako.json.tmpl > "${OUT_DIR}/scoop/bucket/hako.json"

echo "Rendered manifests to ${OUT_DIR} for version ${VERSION}"
