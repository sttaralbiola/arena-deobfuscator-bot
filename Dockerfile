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
RUN npm run check && npm test

EXPOSE 10000
CMD ["npm", "start"]