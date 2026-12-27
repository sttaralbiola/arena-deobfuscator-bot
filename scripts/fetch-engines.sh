#!/usr/bin/env bash
set -euo pipefail

SOURCE_REPO="https://github.com/ferdiayri640-oss/Some-shit.git"
SOURCE_COMMIT="${ENGINE_SOURCE_COMMIT:-4b0d30510608f747e3a6f88d9a799811aa3db189}"
DESTINATION="${1:-engines}"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

mkdir -p "$DESTINATION"
git -C "$TEMP_DIR" init -q
git -C "$TEMP_DIR" remote add origin "$SOURCE_REPO"
git -C "$TEMP_DIR" config core.sparseCheckout true
cat > "$TEMP_DIR/.git/info/sparse-checkout" <<'PATTERNS'
/Deobfuscators/WeAreDevs-Deobfuscator/**
/Deobfuscators/IronveilV1/LICENSE
/Deobfuscators/IronveilV1/README.md
/Deobfuscators/IronveilV1/deobfuscator/**
/Deobfuscators/LuauVMP/**
PATTERNS

git -C "$TEMP_DIR" fetch --depth 1 --filter=blob:none origin "$SOURCE_COMMIT"
git -C "$TEMP_DIR" checkout -q --detach FETCH_HEAD

cp -a "$TEMP_DIR/Deobfuscators/WeAreDevs-Deobfuscator" "$DESTINATION/WeAreDevs-Deobfuscator"
cp -a "$TEMP_DIR/Deobfuscators/IronveilV1" "$DESTINATION/IronveilV1"
cp -a "$TEMP_DIR/Deobfuscators/LuauVMP" "$DESTINATION/LuauVMP"

printf 'Installed selected static engines at %s (commit %s).\n' "$DESTINATION" "$SOURCE_COMMIT"
