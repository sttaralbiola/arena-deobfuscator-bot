FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    PORT=10000 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git python3 python3-numpy python3-zstandard util-linux build-essential cmake ninja-build \
    && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# Fetch reviewed source-recovery engines at pinned source revisions.
# Invoke through bash so Git executable-bit metadata is not required.
COPY scripts/fetch-engines.sh ./scripts/fetch-engines.sh
RUN bash ./scripts/fetch-engines.sh /app/engines
RUN python3 /app/engines/Luraph-Deobfuscator/build_luau.py --portable --jobs 2
RUN LURAPH_LUAU_MEM_KB=393216 node /app/engines/Luraph-Deobfuscator/deob.js \
    /app/engines/Luraph-Deobfuscator/test-fixtures/5ae248d6527b5c01.lua \
    -o /tmp/luraph-recovery-smoke.lua \
    --timeout 90 --budget 30 --max-runs 4 --devirt-rounds 80 \
    && test -s /tmp/luraph-recovery-smoke.lua \
    && grep -Fq 'print("hello")' /tmp/luraph-recovery-smoke.lua \
    && /app/engines/Luraph-Deobfuscator/bin/luau-ast /tmp/luraph-recovery-smoke.lua > /dev/null

COPY src ./src
COPY test ./test
RUN npm run check \
    && npm test \
    && node --check /app/engines/WeAreDevs-Deobfuscator/bot-adapter.js \
    && node -e "require('/app/engines/WeAreDevs-Deobfuscator/src/index.js')" \
    && node --check /app/engines/IronveilV1/deobfuscator/index.js \
    && PYTHONPATH=/app/engines/LuauVMP python3 -c "import luauvmp" \
    && PYTHONPATH=/app/engines/Luast/deobfuscator python3 -c "import bot_adapter" \
    && PYTHONPATH=/app/engines/Hercules/hercules python3 -c "import deobfhercules" \
    && python3 -m compileall -q /app/engines/LuauVMP/luauvmp /app/engines/Luast/deobfuscator/luastdeob /app/engines/Hercules/hercules \
    && command -v prlimit \
    && test -x /app/engines/Luraph-Deobfuscator/bin/luau \
    && test -x /app/engines/Luraph-Deobfuscator/bin/luau-ast \
    && printf 'print("luau-runtime-ok")\n' > /tmp/luraph-runtime-smoke.luau \
    && /app/engines/Luraph-Deobfuscator/bin/luau /tmp/luraph-runtime-smoke.luau | grep -q 'luau-runtime-ok' \
    && /app/engines/Luraph-Deobfuscator/bin/luau-ast /tmp/luraph-runtime-smoke.luau > /dev/null \
    && node --check /app/engines/Luraph-Deobfuscator/deob.js \
    && node --check /app/engines/Luraph-Deobfuscator/src/harness.js \
    && PYTHONPATH=/app/engines/Luraph-Deobfuscator/core python3 -c "import obfuscators.luraph_v15.devirt, obfuscators.luraph_v14.devirt" \
    && PYTHONPATH=/app/engines/Luraph-Deobfuscator/core python3 -m compileall -q /app/engines/Luraph-Deobfuscator/core \
    && printf '%s\n' '-- This file was protected using Luraph Obfuscator v15.2 [https://lura.ph/]' > /tmp/luraph-detect-smoke.lua \
    && node /app/engines/Luraph-Deobfuscator/deob.js /tmp/luraph-detect-smoke.lua --detect | grep -q 'luraph_v15'

EXPOSE 10000
CMD ["npm", "start"]