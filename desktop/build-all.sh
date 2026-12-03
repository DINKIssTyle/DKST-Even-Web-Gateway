#!/usr/bin/env bash
set -euo pipefail

# Build DKST Even Web Gateway desktop app for macOS, Windows, and (via Docker/Linux) Linux.
# Usage:
#   ./build-all.sh            # Build all supported targets (macOS + Windows + Linux if Docker/Linux available)
#   ./build-all.sh mac        # Build macOS Universal (.app) only
#   ./build-all.sh win        # Build Windows amd64 (.exe) only
#   ./build-all.sh linux      # Build Linux amd64 (native on Linux, or via Docker on macOS)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

APP_NAME="DKST Even Web Gateway"
OUT_DIR="$SCRIPT_DIR/build/release"
HOST_OS="$(uname -s)"

TARGETS=("$@")
if [ ${#TARGETS[@]} -eq 0 ]; then
  TARGETS=("mac" "win" "linux")
fi

require_wails() {
  if ! command -v wails >/dev/null 2>&1; then
    echo "Error: 'wails' CLI not found in PATH." >&2
    exit 1
  fi
}

build_mac() {
  if [ "$HOST_OS" != "Darwin" ]; then
    echo "[macOS] Skipped (macOS builds require macOS host)."
    return 0
  fi
  require_wails
  echo "==> Building macOS Universal (arm64 + amd64)..."
  wails build -platform darwin/universal
  mkdir -p "$OUT_DIR/macos"
  rm -rf "$OUT_DIR/macos/$APP_NAME.app"
  cp -R "$SCRIPT_DIR/build/bin/$APP_NAME.app" "$OUT_DIR/macos/$APP_NAME.app"
  echo "    -> $OUT_DIR/macos/$APP_NAME.app"
}

build_win() {
  require_wails
  echo "==> Building Windows (windows/amd64)..."
  wails build -platform windows/amd64 -o "$APP_NAME.exe"
  mkdir -p "$OUT_DIR/windows"
  mv -f "$SCRIPT_DIR/build/bin/$APP_NAME.exe" "$OUT_DIR/windows/$APP_NAME.exe"
  echo "    -> $OUT_DIR/windows/$APP_NAME.exe"
}

build_linux() {
  mkdir -p "$OUT_DIR/linux"

  if [ "$HOST_OS" = "Linux" ]; then
    require_wails
    echo "==> Building Linux (linux/amd64, native)..."
    wails build -platform linux/amd64 -tags webkit2_41 -o "$APP_NAME"
    mv -f "$SCRIPT_DIR/build/bin/$APP_NAME" "$OUT_DIR/linux/$APP_NAME"
    echo "    -> $OUT_DIR/linux/$APP_NAME"
    return 0
  fi

  if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
    echo "[Linux] Skipped on macOS: Wails Linux requires GTK3/WebKit2GTK (cgo)."
    echo "        Install & start Docker (or OrbStack/Colima) to build Linux from macOS, or build on Linux/GitHub Actions."
    return 0
  fi

  echo "==> Building Linux (linux/amd64 via Docker)..."
  docker run --rm --platform linux/amd64 \
    -v "$SCRIPT_DIR":/src \
    -w /src \
    golang:1.26-bookworm \
    bash -c "
      set -euo pipefail
      apt-get update -qq
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq pkg-config libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev >/dev/null
      go install github.com/wailsapp/wails/v2/cmd/wails@v2.11.0
      /go/bin/wails build -platform linux/amd64 -tags webkit2_41 -o \"$APP_NAME\"
      mkdir -p build/release/linux
      mv -f \"build/bin/$APP_NAME\" \"build/release/linux/$APP_NAME\"
    "
  echo "    -> $OUT_DIR/linux/$APP_NAME"
}

for target in "${TARGETS[@]}"; do
  case "$target" in
    mac|macos|darwin) build_mac ;;
    win|windows)      build_win ;;
    linux)            build_linux ;;
    *)
      echo "Unknown target: $target (use: mac, win, linux)" >&2
      exit 1
      ;;
  esac
done

echo ""
echo "Build complete. Outputs in: $OUT_DIR"
ls -la "$OUT_DIR"
