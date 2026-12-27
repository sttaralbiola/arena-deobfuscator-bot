#!/usr/bin/env bash
set -euo pipefail

SOURCE_REPO="https://github.com/ferdiayri640-oss/Some-shit.git"
SOURCE_COMMIT="$(printenv ENGINE_SOURCE_COMMIT || printf '%s' '4b0d30510608f747e3a6f88d9a799811aa3db189')"
if [ "$#" -gt 0 ]; then DESTINATION="$1"; else DESTINATION="engines"; fi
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
/Deobfuscators/Luast/LICENSE
/Deobfuscators/Luast/decompiler/**
/Deobfuscators/Luast/deobfuscator/bot_adapter.py
/Deobfuscators/Luast/deobfuscator/requirements.txt
/Deobfuscators/Luast/deobfuscator/luastdeob/**
/Deobfuscators/Hercules/LICENSE
/Deobfuscators/Hercules/README.md
/Deobfuscators/Hercules/hercules/**
PATTERNS

git -C "$TEMP_DIR" fetch --depth 1 --filter=blob:none origin "$SOURCE_COMMIT"
git -C "$TEMP_DIR" checkout -q --detach FETCH_HEAD

cp -a "$TEMP_DIR/Deobfuscators/WeAreDevs-Deobfuscator" "$DESTINATION/WeAreDevs-Deobfuscator"

# The pinned upstream snapshot is missing tokens.js and the optional 06-proxy
# pass. Restore the lexer token table and skip only that absent pass so the
# remaining static pipeline can load and run.
cat > "$DESTINATION/WeAreDevs-Deobfuscator/src/lua/tokens.js" <<'TOKENS'
'use strict';

const TokenKind = Object.freeze({
  Eof: 'Eof',
  Keyword: 'Keyword',
  Name: 'Name',
  Number: 'Number',
  String: 'String',
  Symbol: 'Symbol',
});

const KEYWORDS = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false',
  'for', 'function', 'goto', 'if', 'in', 'local', 'nil',
  'not', 'or', 'repeat', 'return', 'then', 'true', 'until',
  'while', 'continue',
]);

const SYMBOLS = Object.freeze([
  '...', '..=', '==', '~=', '<=', '>=', '//', '<<', '>>', '::',
  '+=', '-=', '*=', '/=', '%=', '^=', '..',
  '+', '-', '*', '/', '%', '^', '#', '&', '~', '|',
  '<', '>', '=', '(', ')', '{', '}', '[', ']',
  ';', ':', ',', '.',
]);

module.exports = { TokenKind, KEYWORDS, SYMBOLS };
TOKENS

python3 - "$DESTINATION/WeAreDevs-Deobfuscator/src/pipeline.js" <<'PY'
from pathlib import Path
import sys

pipeline = Path(sys.argv[1])
source = pipeline.read_text()
source = source.replace("  require('./steps/06-proxy')," + chr(10), "")
source = source.replace("const SETTLE = ['03-str', '06-proxy', '07-opt'];",
                        "const SETTLE = ['03-str', '07-opt'];")
source = source.replace("const enabling = new Set(['03-str', '06-proxy']);",
                        "const enabling = new Set(['03-str']);")
if "require('./steps/06-proxy')" in source or "'06-proxy'" in source:
    raise SystemExit("WeAreDevs patch did not remove missing 06-proxy references")
pipeline.write_text(source)
PY

cp -a "$TEMP_DIR/Deobfuscators/IronveilV1" "$DESTINATION/IronveilV1"
cp -a "$TEMP_DIR/Deobfuscators/LuauVMP" "$DESTINATION/LuauVMP"
mkdir -p "$DESTINATION/Luast/deobfuscator"
cp -a "$TEMP_DIR/Deobfuscators/Luast/LICENSE" "$DESTINATION/Luast/LICENSE"
cp -a "$TEMP_DIR/Deobfuscators/Luast/decompiler" "$DESTINATION/Luast/decompiler"
cp -a "$TEMP_DIR/Deobfuscators/Luast/deobfuscator/bot_adapter.py" "$DESTINATION/Luast/deobfuscator/bot_adapter.py"
cp -a "$TEMP_DIR/Deobfuscators/Luast/deobfuscator/requirements.txt" "$DESTINATION/Luast/deobfuscator/requirements.txt"
cp -a "$TEMP_DIR/Deobfuscators/Luast/deobfuscator/luastdeob" "$DESTINATION/Luast/deobfuscator/luastdeob"
cp -a "$TEMP_DIR/Deobfuscators/Hercules" "$DESTINATION/Hercules"

printf 'Installed five curated static engines at %s (commit %s).\n' "$DESTINATION" "$SOURCE_COMMIT"