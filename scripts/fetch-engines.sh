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

# Luraph v15/v15.2 source-recovery engine. Keep the engine core and the Linux
# Luau builder pinned independently: the newer core has v15.2 support, while
# the companion repository supplies the patched runtime build script.
LURAPH_SOURCE_REPO="https://github.com/caomod2077/Deobfuscator-Luraph-V15.git"
LURAPH_SOURCE_COMMIT="$(printenv LURAPH_SOURCE_COMMIT || printf '%s' 'd941f25ccc8c6d0cd519aeaf00433dbba96c554b')"
LURAPH_TOOLCHAIN_REPO="https://github.com/ServerDeadd/Luraph-v15.1-Deobfuscator.git"
LURAPH_TOOLCHAIN_COMMIT="$(printenv LURAPH_TOOLCHAIN_COMMIT || printf '%s' '337d9563202559c092a7a9618c4ac284aceae385')"
LURAPH_DESTINATION="$DESTINATION/Luraph-Deobfuscator"
LURAPH_SOURCE_DIR="$(mktemp -d "$TEMP_DIR/luraph-source.XXXXXX")"
LURAPH_TOOLCHAIN_DIR="$(mktemp -d "$TEMP_DIR/luraph-toolchain.XXXXXX")"

git -C "$LURAPH_SOURCE_DIR" init -q
git -C "$LURAPH_SOURCE_DIR" remote add origin "$LURAPH_SOURCE_REPO"
git -C "$LURAPH_SOURCE_DIR" config core.sparseCheckout true
cat > "$LURAPH_SOURCE_DIR/.git/info/sparse-checkout" <<'LURAPH_SOURCE_PATHS'
/deob.js
/src/**
/core/**
/runtime/**
/LICENSE
LURAPH_SOURCE_PATHS
git -C "$LURAPH_SOURCE_DIR" fetch --depth 1 --filter=blob:none origin "$LURAPH_SOURCE_COMMIT"
git -C "$LURAPH_SOURCE_DIR" checkout -q --detach FETCH_HEAD

mkdir -p "$LURAPH_DESTINATION"
cp -a "$LURAPH_SOURCE_DIR/deob.js" "$LURAPH_DESTINATION/deob.js"
cp -a "$LURAPH_SOURCE_DIR/src" "$LURAPH_DESTINATION/src"
cp -a "$LURAPH_SOURCE_DIR/core" "$LURAPH_DESTINATION/core"
cp -a "$LURAPH_SOURCE_DIR/runtime" "$LURAPH_DESTINATION/runtime"
cp -a "$LURAPH_SOURCE_DIR/LICENSE" "$LURAPH_DESTINATION/LICENSE"

git -C "$LURAPH_TOOLCHAIN_DIR" init -q
git -C "$LURAPH_TOOLCHAIN_DIR" remote add origin "$LURAPH_TOOLCHAIN_REPO"
git -C "$LURAPH_TOOLCHAIN_DIR" config core.sparseCheckout true
cat > "$LURAPH_TOOLCHAIN_DIR/.git/info/sparse-checkout" <<'LURAPH_TOOLCHAIN_PATHS'
/build_luau.py
LURAPH_TOOLCHAIN_PATHS
git -C "$LURAPH_TOOLCHAIN_DIR" fetch --depth 1 --filter=blob:none origin "$LURAPH_TOOLCHAIN_COMMIT"
git -C "$LURAPH_TOOLCHAIN_DIR" checkout -q --detach FETCH_HEAD

cp -a "$LURAPH_TOOLCHAIN_DIR/build_luau.py" "$LURAPH_DESTINATION/build_luau.py"

# Bound the Luau child process address space so a malformed input cannot
# exhaust the Render container. The limit is configurable at runtime.
python3 - "$LURAPH_DESTINATION/src/harness.js" <<'PYTHON'
from pathlib import Path
import sys

path = Path(sys.argv[1])
source = path.read_text()
anchor = "const BIN = path.join(HERE, '..', 'bin');"
helper = """const BIN = path.join(HERE, '..', 'bin');

// Cap each offline Luau worker's virtual address space. The bot process has
// its own independent limit; set LURAPH_LUAU_MEM_KB=0 only on larger hosts.
function spawnLuau(command, args, options = {}) {
  if (process.platform === 'linux' && process.env.LURAPH_LUAU_MEM_KB !== '0') {
    const raw = Number.parseInt(process.env.LURAPH_LUAU_MEM_KB || '393216', 10);
    const memoryKb = Number.isInteger(raw) && raw >= 65536 ? raw : 393216;
    return spawn('prlimit', [`--as=${memoryKb * 1024}`, '--', command, ...args], options);
  }
  return spawn(command, args, options);
}"""
if anchor not in source:
    raise SystemExit("Luraph harness patch: BIN anchor missing")
source = source.replace(anchor, helper, 1)
source = source.replace(
    "const proc = spawn(cmd[0], cmd.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });",
    "const proc = spawnLuau(cmd[0], cmd.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });",
    1,
)
source = source.replace(
    "this.proc = spawn(luau, [], {",
    "this.proc = spawnLuau(luau, [], {",
    1,
)
if "const proc = spawn(cmd[0], cmd.slice(1)" in source or "this.proc = spawn(luau, [], {" in source:
    raise SystemExit("Luraph harness patch: expected spawn site was not replaced")
path.write_text(source)
PYTHON

python3 - "$LURAPH_DESTINATION/src/driver.js" <<'PYTHON'
from pathlib import Path
import sys

path = Path(sys.argv[1])
source = path.read_text()
old = """        const pythonBin = getPythonBin();
        const bridgePy = path.join(__dirname, 'devirt_bridge.py');
        const coreDir = path.join(__dirname, '..', 'core');
        try {
          execFileSync(pythonBin, [bridgePy, 'pipeline', cfgPath], {
            env: Object.assign({}, process.env, { PYTHONPATH: coreDir }),
            stdio: 'inherit',
          });"""
new = """        const pythonBin = getPythonBin();
        const bridgePy = path.join(__dirname, 'devirt_bridge.py');
        const coreDir = path.join(__dirname, '..', 'core');
        const pyMemoryRaw = Number.parseInt(process.env.LURAPH_PYTHON_MEM_KB || '393216', 10);
        const pyMemoryKb = Number.isInteger(pyMemoryRaw) && pyMemoryRaw >= 65536 ? pyMemoryRaw : 393216;
        const pythonCommand = process.platform === 'linux' ? 'prlimit' : pythonBin;
        const pythonArgs = process.platform === 'linux'
          ? ['--as=' + String(pyMemoryKb * 1024), '--', pythonBin, bridgePy, 'pipeline', cfgPath]
          : [bridgePy, 'pipeline', cfgPath];
        try {
          execFileSync(pythonCommand, pythonArgs, {
            env: Object.assign({}, process.env, { PYTHONPATH: coreDir }),
            stdio: 'inherit',
          });"""
if old not in source:
    raise SystemExit("Luraph driver Python bridge patch anchor missing")
path.write_text(source.replace(old, new, 1))
PYTHON

printf 'Installed six curated engines at %s. Luraph source=%s, Luau builder=%s.\n' \
  "$DESTINATION" "$LURAPH_SOURCE_COMMIT" "$LURAPH_TOOLCHAIN_COMMIT"