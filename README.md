# Sequence Creator

Collaborative show-sequencing application ([sequencecreator.com](https://sequencecreator.com)) with real-time multi-user sync, plus the legacy static GitHub Pages client.

- `apps/server` — NestJS 11 + Prisma 5 (SQLite) + Yjs WebSocket backend (join-code sessions, REST API, optional static SPA serving)
- `apps/web` — Vue 3 + Vite collaborative UI (Events / People / Entries / Show / Analysis / Live / Stage Display)

Server docs: [apps/server/README.md](apps/server/README.md) · Web docs: [apps/web/README.md](apps/web/README.md)

## Local development (collaborative app)

Requires Node.js 22+.

```sh
# Terminal 1 — API & Yjs server (:3001)
cd apps/server
npm ci
cp .env.example .env   # if not already present
npx prisma migrate dev
npm run start:dev

# Terminal 2 — Vue dev server (:5173, proxies /api and /yjs to :3001)
cd apps/web
npm ci
npm run dev
```

Open `http://localhost:5173` — create a session, share the join code, and edit together in real time.

## Production deployment

In production, `apps/server` runs as a **single Node.js process** that serves the built `apps/web/dist` bundle (with SPA fallback), the `/api` REST endpoints, `/health`, and `/yjs/:code` WebSocket sync. Run a single instance so in-memory Yjs rooms and rate limits stay shared across clients.

### Docker (recommended)

```sh
cp .env.example .env   # set ADMIN_TOKEN, CORS_ORIGIN, etc.
docker compose up --build -d
```

By default this builds the multi-stage `Dockerfile`, applies Prisma migrations on startup, persists SQLite in the `sequencecreator_data` volume, and puts **Caddy** in front on ports 80/443. The app itself is only reachable inside the Docker network (`expose: 3001`), not published on the host.

Until DNS points at the host, keep `CADDYFILE=Caddyfile` (HTTP on `:80`). After `sequencecreator.com` resolves here, switch to HTTPS:

```sh
# in .env
CADDYFILE=Caddyfile.https
docker compose up -d
```

### Azure VM notes

Production currently runs on a single Azure VM with Docker Compose + Caddy. Deploy path:

1. First boot: copy the repo to `~/sequencecreator`, create `.env`, run `docker compose up --build -d`.
2. Later updates: GitHub Actions workflow `.github/workflows/deploy.yml` builds the image on push to `master`, copies it to the VM, and reloads Compose. Required repo secrets: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`.
3. Cut over DNS by pointing the apex `A` record at the VM public IP, then set `CADDYFILE=Caddyfile.https` and disable GitHub Pages for the domain.

### Single-process Node (without Docker)

```sh
# 1. Build web bundle
cd apps/web
npm ci
npm run build

# 2. Build server and run migrations
cd ../server
npm ci
npx prisma generate
npm run build
DATABASE_URL="file:/var/lib/sequencecreator/sequencecreator.db" npx prisma migrate deploy

# 3. Start single-process server
NODE_ENV=production \
PORT=3001 \
DATABASE_URL="file:/var/lib/sequencecreator/sequencecreator.db" \
STATIC_DIR="../web/dist" \
CORS_ORIGIN="https://show.example.com" \
TRUST_PROXY=true \
ADMIN_TOKEN="change-me" \
node dist/main.js
```

> **Reverse proxy note:** Forward WebSocket upgrades on `/yjs` (e.g. `Upgrade` and `Connection` headers). When behind a single reverse proxy, set `TRUST_PROXY=true` so per-IP rate limiting reads `X-Forwarded-For`.

### Production environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3001` | HTTP and WebSocket listen port |
| `DATABASE_URL` | `file:../data/dev.db` (`file:/data/sequencecreator.db` in Docker) | Prisma SQLite connection URL (WAL mode enabled on startup) |
| `STATIC_DIR` | unset (`/app/web-dist` in Docker) | Directory containing the built `apps/web/dist` bundle (`index.html` + `assets/`) |
| `CORS_ORIGIN` | `http://localhost:5173` (`http://localhost:3001` in Compose) | Comma-separated origin allowlist or `*`; also checked on `/yjs` WebSocket upgrades |
| `TRUST_PROXY` | `false` | Set `true` behind one reverse proxy so client IPs come from `X-Forwarded-For` |
| `ADMIN_TOKEN` | unset | When set, `DELETE /api/sessions/:code` requires `Authorization: Bearer <token>` or `x-admin-token: <token>` |
| `IDLE_TTL_DAYS` | `60` | Daily cleanup removes sessions idle longer than this many days |
| `JOIN_CODE_LENGTH` | `6` | Length of generated session join codes |
| `COMPACT_EVERY_N_UPDATES` | `100` | Compact incremental Yjs updates into a snapshot after N updates |
| `MAX_DOC_BYTES` | `10485760` | Maximum Yjs document size in bytes (10 MiB) |
| `MAX_WS_PAYLOAD_BYTES` | `5242880` | Maximum single WebSocket message size in bytes (5 MiB) |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Fixed rate-limit window duration in milliseconds |
| `RATE_LIMIT_CREATE_MAX` | `20` | Max `POST /api/sessions` requests per IP per window |
| `RATE_LIMIT_LOOKUP_MAX` | `60` | Max `GET`/`DELETE /api/sessions/:code` requests per IP per window |
| `RATE_LIMIT_WS_MAX` | `60` | Max `/yjs` WebSocket upgrades per IP per window |

## Legacy static client (root)

The original single-user static Vue SPA lives in `src/` and publishes compiled output to `docs/` for GitHub Pages. It is kept intact for backwards compatibility and is independent of the collaborative stack in `apps/`.

```sh
npm install
npm run dev
```

If updating the legacy GitHub Pages client, run `npm run build` at the repo root before merging to `main`.
