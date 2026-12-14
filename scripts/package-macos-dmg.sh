#!/usr/bin/env bash
set -euo pipefail

# Packages the pre-extracted runnable ThinkRail.app (from Electrobun's .tar.zst payload)
# into a drag-and-drop macOS DMG so Gatekeeper/App Translocation never runs the broken
# runtime self-extractor stub.

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ARCHIVE="${1:-$ROOT_DIR/apps/desktop/artifacts/stable-macos-arm64-ThinkRail.app.tar.zst}"
OUT_DMG="${2:-$ROOT_DIR/apps/desktop/artifacts/macos-arm64-ThinkRail.dmg}"

if [ ! -f "$ARCHIVE" ]; then
  echo "Archive not found: $ARCHIVE" >&2
  exit 1
fi

STAGE_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$STAGE_DIR"
}
trap cleanup EXIT

tar -xf "$ARCHIVE" -C "$STAGE_DIR"
if [ ! -d "$STAGE_DIR/ThinkRail.app" ]; then
  echo "ThinkRail.app missing after extracting $ARCHIVE" >&2
  exit 1
fi

xattr -cr "$STAGE_DIR/ThinkRail.app" || true
codesign --force --deep --sign - "$STAGE_DIR/ThinkRail.app"
ln -s /Applications "$STAGE_DIR/Applications"

rm -f "$OUT_DMG"
hdiutil create -volname "ThinkRail" -srcfolder "$STAGE_DIR" -ov -format UDZO "$OUT_DMG"
hdiutil verify "$OUT_DMG"
echo "Packaged verified pre-extracted macOS DMG: $OUT_DMG"
