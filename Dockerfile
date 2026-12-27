FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    PORT=10000 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git python3 \
    && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# Fetch only explicitly selected, MIT-licensed static engines at a pinned
# source revision. The script uses sparse checkout; Luraph paths are not fetched.
COPY scripts/fetch-engines.sh ./scripts/fetch-engines.sh
RUN ./scripts/fetch-engines.sh /app/engines

COPY src ./src

EXPOSE 10000
CMD ["npm", "start"]
