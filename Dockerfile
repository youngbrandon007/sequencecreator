# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS web-build
WORKDIR /build/web

COPY apps/web/package*.json ./
RUN npm ci

COPY apps/web/ ./
RUN npm run build


FROM node:22-bookworm-slim AS server-build
WORKDIR /build/server

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY apps/server/package*.json ./
RUN npm ci

COPY apps/server/prisma/ ./prisma/
RUN npx prisma generate

COPY apps/server/ ./
RUN npm run build && npm prune --omit=dev


FROM node:22-bookworm-slim AS runtime
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /data \
  && chown -R node:node /app /data

COPY --chown=node:node --from=server-build /build/server/package*.json ./
COPY --chown=node:node --from=server-build /build/server/node_modules ./node_modules
COPY --chown=node:node --from=server-build /build/server/dist ./dist
COPY --chown=node:node --from=server-build /build/server/prisma ./prisma
COPY --chown=node:node --from=web-build /build/web/dist ./web-dist

USER node

VOLUME ["/data"]
EXPOSE 3001

ENV NODE_ENV=production \
    PORT=3001 \
    DATABASE_URL="file:/data/sequencecreator.db" \
    STATIC_DIR="/app/web-dist"

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/main.js"]
