#!/usr/bin/env bash
# Builds the players' program (Player/) for Linux into Player/build/linux/radon,
# on Linux or in WSL. tools/build-player.js calls it. Needs: cmake ninja-build
# g++ pkg-config nodejs libx11-dev libfreetype-dev libfontconfig-dev.

set -euo pipefail

REPO=$(cd "$(dirname "$0")/../.." && pwd)
BUILD="${XDG_CACHE_HOME:-$HOME/.cache}/radon-player-build"
for tool in cmake ninja g++ pkg-config node; do
  command -v "$tool" >/dev/null || { echo "$tool is missing."; exit 1; }
done

mkdir -p "$BUILD"
cmake -G Ninja -S "$REPO/Player" -B "$BUILD" -DCMAKE_BUILD_TYPE=Release -DRADON_SERVER_FILE="$REPO/Launcher/default-server.txt" >/dev/null
ninja -C "$BUILD" -j 8 player
mkdir -p "$REPO/Player/build/linux"
cp "$BUILD/out/radon" "$REPO/Player/build/linux/radon"
