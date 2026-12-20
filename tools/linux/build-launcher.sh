#!/usr/bin/env bash
# Builds the Linux launcher (Launcher/build/linux.config.js: an AppImage) on
# Linux or in WSL, and puts RobloxClient-Linux-<version>.AppImage and
# latest-linux.yml in Launcher/dist-installer next to the Windows builds,
# where tools/publish-release.js looks for them. From Windows:
#   wsl -d Debian -- bash tools/linux/build-launcher.sh
# It builds in a copy on the Linux side (~/.cache/rbx2017-launcher-build), so
# the Windows node_modules in Launcher/ are left alone. Needs Node.js 22,
# npm and rsync. Launcher/default-server.txt is packed in like on Windows.

set -euo pipefail

REPO=$(cd "$(dirname "$0")/../.." && pwd)
BUILD="${XDG_CACHE_HOME:-$HOME/.cache}/rbx2017-launcher-build"
for tool in node npm rsync; do
  command -v "$tool" >/dev/null || { echo "$tool is missing (install Node.js 22, npm and rsync)."; exit 1; }
done
[ -f "$REPO/Launcher/default-server.txt" ] || { echo "Launcher/default-server.txt is missing: the build needs the server address."; exit 1; }

mkdir -p "$BUILD/Launcher" "$BUILD/Webserver/node" "$BUILD/config"
rsync -a --delete --exclude node_modules --exclude dist --exclude dist-installer "$REPO/Launcher/" "$BUILD/Launcher/"
rsync -a --delete --exclude data --exclude logs --exclude '*.pid' "$REPO/Webserver/node/" "$BUILD/Webserver/node/"
cp "$REPO/config/README.txt" "$BUILD/config/README.txt"

cd "$BUILD/Launcher"
npm ci --no-audit --no-fund --loglevel=error
rm -rf dist-installer
npm run dist:linux

VERSION=$(node -p "require('./package.json').version")
APPIMAGE="RobloxClient-Linux-$VERSION.AppImage"
mkdir -p "$REPO/Launcher/dist-installer"
cp "dist-installer/$APPIMAGE" "dist-installer/latest-linux.yml" "$REPO/Launcher/dist-installer/"
echo "Built Launcher/dist-installer/$APPIMAGE and latest-linux.yml"
