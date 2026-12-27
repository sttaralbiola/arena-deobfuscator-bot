FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    PORT=10000 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git python3 python3-numpy python3-zstandard \
    && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# Fetch only reviewed, static engines at a pinned source revision.
# Invoke through bash so Git executable-bit metadata is not required.
COPY scripts/fetch-engines.sh ./scripts/fetch-engines.sh
RUN bash ./scripts/fetch-engines.sh /app/engines

COPY src ./src
COPY test ./test
RUN npm run check \
    && node --test test/*.test.js \
    && node --check /app/engines/WeAreDevs-Deobfuscator/bot-adapter.js \
    && node -e "require('/app/engines/WeAreDevs-Deobfuscator/src/index.js')" \
    && node --check /app/engines/IronveilV1/deobfuscator/index.js \
    && PYTHONPATH=/app/engines/LuauVMP python3 -c "import luauvmp" \
    && PYTHONPATH=/app/engines/Luast/deobfuscator python3 -c "import bot_adapter" \
    && PYTHONPATH=/app/engines/Hercules/hercules python3 -c "import deobfhercules" \
    && python3 -m compileall -q /app/engines/LuauVMP/luauvmp /app/engines/Luast/deobfuscator/luastdeob /app/engines/Hercules/hercules

EXPOSE 10000
CMD ["npm", "start"]