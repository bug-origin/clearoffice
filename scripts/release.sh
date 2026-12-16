#!/usr/bin/env bash
set -euo pipefail

# ClearOffice macOS Release Pipeline:
#   1. Runs Vitest + Cargo test suites
#   2. Builds ClearOffice.app via Tauri 2 (with optional Apple Developer ID signing)
#   3. Optionally notarizes & staples ClearOffice.app via xcrun notarytool
#   4. Repackages notarized ClearOffice.app into ClearOffice_<ver>_aarch64.app.tar.gz
#      and signs it with Tauri minisign updater key
#   5. Builds, signs, notarizes & staples ClearOffice_<ver>_aarch64.dmg
#   6. Emits Tauri v2 latest.json + SHA256SUMS.txt ready for GitHub Releases
#
# Usage:
#   APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)" \
#   APPLE_NOTARY_PROFILE="your-notary-profile" \
#   TAURI_SIGNING_PRIVATE_KEY_PATH="$HOME/.tauri/clearoffice.key" \
#   ./scripts/release.sh [--install] [--skip-tests]

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

export PATH="$HOME/.cargo/bin:$HOME/.local/bin:/opt/homebrew/bin:$PATH"

INSTALL_APP=false
SKIP_TESTS=false
for arg in "$@"; do
  case "$arg" in
    --install) INSTALL_APP=true ;;
    --skip-tests) SKIP_TESTS=true ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: $0 [--install] [--skip-tests]" >&2
      exit 1
      ;;
  esac
done

VERSION="$(node -p "require('./package.json').version")"
ARCH="aarch64"
REPO_SLUG="${GITHUB_REPO:-bug-origin/clearoffice}"
SIGN_IDENTITY="${APPLE_SIGNING_IDENTITY:-}"
NOTARY_PROFILE="${APPLE_NOTARY_PROFILE:-}"
UPDATER_KEY_PATH="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/clearoffice.key}"
RELEASE_NOTES_FILE="${RELEASE_NOTES_FILE:-}"

BUNDLE_MACOS_DIR="$ROOT_DIR/src-tauri/target/release/bundle/macos"
APP_BUNDLE="$BUNDLE_MACOS_DIR/ClearOffice.app"
RELEASE_DIR="$ROOT_DIR/src-tauri/target/release/release-artifacts"
TAR_NAME="ClearOffice_${VERSION}_${ARCH}.app.tar.gz"
DMG_NAME="ClearOffice_${VERSION}_${ARCH}.dmg"
TAR_PATH="$RELEASE_DIR/$TAR_NAME"
SIG_PATH="${TAR_PATH}.sig"
DMG_PATH="$RELEASE_DIR/$DMG_NAME"
LATEST_JSON_PATH="$RELEASE_DIR/latest.json"
CHECKSUM_PATH="$RELEASE_DIR/SHA256SUMS.txt"

if [[ ! -f "$UPDATER_KEY_PATH" ]]; then
  echo "Error: Tauri updater private key not found at $UPDATER_KEY_PATH" >&2
  echo "Generate one with: pnpm tauri signer generate -w ~/.tauri/clearoffice.key" >&2
  exit 1
fi

if [[ "$SKIP_TESTS" != "true" ]]; then
  echo "==> Step 1/6: Running frontend and Rust tests..."
  pnpm test
  (cd "$ROOT_DIR/src-tauri" && cargo test)
fi

echo "==> Step 2/6: Building ClearOffice v${VERSION} (${ARCH})..."
if [[ -n "$SIGN_IDENTITY" ]]; then
  export APPLE_SIGNING_IDENTITY="$SIGN_IDENTITY"
fi
TAURI_SIGNING_PRIVATE_KEY="$UPDATER_KEY_PATH" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" pnpm tauri build --bundles app

if [[ ! -d "$APP_BUNDLE" ]]; then
  echo "Error: ClearOffice.app not found at $APP_BUNDLE" >&2
  exit 1
fi

if [[ -n "$SIGN_IDENTITY" ]]; then
  echo "==> Step 3/6: Codesigning ClearOffice.app (${SIGN_IDENTITY})..."
  codesign --force --deep --options runtime --timestamp --sign "$SIGN_IDENTITY" "$APP_BUNDLE"
  codesign --verify --deep --strict --verbose=2 "$APP_BUNDLE"

  if [[ -n "$NOTARY_PROFILE" ]]; then
    echo "==> Notarizing ClearOffice.app (profile: ${NOTARY_PROFILE})..."
    APP_NOTARY_ZIP="$RELEASE_DIR/ClearOffice-app-notary.zip"
    mkdir -p "$RELEASE_DIR"
    rm -f "$APP_NOTARY_ZIP"
    ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$APP_NOTARY_ZIP"
    xcrun notarytool submit "$APP_NOTARY_ZIP" --keychain-profile "$NOTARY_PROFILE" --wait
    rm -f "$APP_NOTARY_ZIP"
    xcrun stapler staple "$APP_BUNDLE"
    xcrun stapler validate "$APP_BUNDLE"
    spctl --assess --type execute --verbose=4 "$APP_BUNDLE"
  fi
fi

rm -rf "$RELEASE_DIR"
mkdir -p "$RELEASE_DIR"

echo "==> Step 4/6: Packaging and signing updater tarball (${TAR_NAME})..."
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$TAR_PATH" -C "$BUNDLE_MACOS_DIR" ClearOffice.app
if tar -tzf "$TAR_PATH" | grep -q '/\._\|^\._'; then
  echo "Error: Unexpected AppleDouble metadata files detected in $TAR_NAME" >&2
  exit 1
fi
TAURI_SIGNING_PRIVATE_KEY_PATH="$UPDATER_KEY_PATH" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" pnpm tauri signer sign --app-version "$VERSION" "$TAR_PATH"
if [[ ! -f "$SIG_PATH" ]]; then
  echo "Error: Expected updater signature not created at $SIG_PATH" >&2
  exit 1
fi

echo "==> Step 5/6: Creating DMG installer (${DMG_NAME})..."
DMG_STAGING="$(mktemp -d)"
trap 'rm -rf "$DMG_STAGING"' EXIT
cp -R "$APP_BUNDLE" "$DMG_STAGING/ClearOffice.app"
ln -s /Applications "$DMG_STAGING/Applications"
hdiutil create \
  -volname "ClearOffice ${VERSION}" \
  -srcfolder "$DMG_STAGING" \
  -ov \
  -format UDZO \
  -imagekey zlib-level=9 \
  "$DMG_PATH" >/dev/null
rm -rf "$DMG_STAGING"
trap - EXIT

if [[ -n "$SIGN_IDENTITY" ]]; then
  echo "==> Codesigning DMG (${SIGN_IDENTITY})..."
  codesign --force --timestamp --sign "$SIGN_IDENTITY" "$DMG_PATH"
  codesign --verify --verbose=2 "$DMG_PATH"

  if [[ -n "$NOTARY_PROFILE" ]]; then
    echo "==> Notarizing DMG (profile: ${NOTARY_PROFILE})..."
    xcrun notarytool submit "$DMG_PATH" --keychain-profile "$NOTARY_PROFILE" --wait
    xcrun stapler staple "$DMG_PATH"
    xcrun stapler validate "$DMG_PATH"
    spctl --assess --type open --context context:primary-signature --verbose=4 "$DMG_PATH"
  fi
fi

echo "==> Step 6/6: Generating latest.json and SHA256SUMS.txt..."
PUB_DATE="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
NOTES_TEXT="${RELEASE_NOTES:-ClearOffice v${VERSION}}"
if [[ -n "$RELEASE_NOTES_FILE" && -f "$RELEASE_NOTES_FILE" ]]; then
  NOTES_TEXT="$(cat "$RELEASE_NOTES_FILE")"
fi
SIG_CONTENT="$(tr -d '\r\n' < "$SIG_PATH")"
DOWNLOAD_URL="https://github.com/${REPO_SLUG}/releases/download/v${VERSION}/${TAR_NAME}"

node - "$LATEST_JSON_PATH" "$VERSION" "$NOTES_TEXT" "$PUB_DATE" "$DOWNLOAD_URL" "$SIG_CONTENT" <<'NODE'
const fs = require("fs");
const [outPath, version, notes, pubDate, url, signature] = process.argv.slice(2);
const manifest = {
  version,
  notes,
  pub_date: pubDate,
  platforms: {
    "darwin-aarch64": {
      signature,
      url,
    },
  },
};
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
NODE

(
  cd "$RELEASE_DIR"
  shasum -a 256 "$DMG_NAME" "$TAR_NAME" > "$CHECKSUM_PATH"
)

if [[ "$INSTALL_APP" == "true" ]]; then
  echo "==> Installing signed ClearOffice.app to /Applications/ClearOffice.app..."
  rm -rf "/Applications/ClearOffice.app"
  cp -R "$APP_BUNDLE" "/Applications/ClearOffice.app"
fi

echo ""
echo "==> Release artifacts ready in: $RELEASE_DIR"
ls -lh "$RELEASE_DIR"
cat "$CHECKSUM_PATH"
