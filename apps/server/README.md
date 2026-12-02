# Sequence Creator server

NestJS backend for live collaborative show sessions.

- **HTTP** — create / lookup / delete sessions by join code (per-IP rate
  limited; delete optionally gated by `ADMIN_TOKEN`)
- **WebSocket** — Yjs sync at `ws://<host>/yjs/:code`
- **DB** — SQLite via Prisma (`Session`, `YUpdate`, `YSnapshot`)

## Quick start

```sh
cd apps/server
npm install
cp .env.example .env   # if needed
npx prisma migrate dev
npm run start:dev
```

Server defaults to `http://localhost:3001`.

Open the live demo UI (two browser windows to try sync):

```text
http://localhost:3001/
```

Against a running server:

```sh
npm run smoke
```

## API

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/sessions` | Create session → `{ code, title, createdAt, lastActiveAt }` |
| `GET` | `/api/sessions/:code` | Lookup session (404 if missing) |
| `DELETE` | `/api/sessions/:code` | Delete session + persisted Yjs data (needs token if `ADMIN_TOKEN` is set) |
| `GET` | `/health` | DB check → `{ status: 'ok', rooms, connections }` (503 if DB is down) |

Rate limits answer `429` with `Retry-After`. Without a valid token, delete
answers `401` (missing) or `403` (wrong) when `ADMIN_TOKEN` is set.

Body for create (optional):

```json
{ "title": "Friday show" }
```

## Yjs client

Use `y-websocket` against the Nest process. Create the session over HTTP first, then connect:

```ts
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'

const doc = new Y.Doc()
const provider = new WebsocketProvider(
  'ws://localhost:3001/yjs',
  'K7M2QX', // join code from POST /api/sessions
  doc,
)
```

Knowing the join code grants full read/write access.

## Config

See `.env.example`:

- `PORT` — HTTP + WS port (default `3001`)
- `CORS_ORIGIN` — comma-separated allowlist or `*`; also checked against the
  `Origin` of `/yjs` upgrades (same-origin pages always pass)
- `JOIN_CODE_LENGTH` — default `6`
- `IDLE_TTL_DAYS` — daily cron deletes idle sessions (and closes their rooms)
- `COMPACT_EVERY_N_UPDATES` — merge updates into a snapshot
- `DATABASE_URL` — Prisma SQLite (or Postgres later)

Optional production settings (all have safe defaults):

| Variable | Default | Purpose |
|----------|---------|---------|
| `STATIC_DIR` | unset | Serve a built web app (e.g. `../web/dist`) with SPA fallback |
| `TRUST_PROXY` | `false` | `true` behind exactly one reverse proxy (client IP from `X-Forwarded-For`) |
| `ADMIN_TOKEN` | unset | Require `Authorization: Bearer <token>` or `x-admin-token` on delete |
| `MAX_DOC_BYTES` | `10485760` | Updates that would grow a document past this close the socket (1009) |
| `MAX_WS_PAYLOAD_BYTES` | `5242880` | Largest single WebSocket frame |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Fixed window for all per-IP limits |
| `RATE_LIMIT_CREATE_MAX` | `20` | `POST /api/sessions` per window |
| `RATE_LIMIT_LOOKUP_MAX` | `60` | `GET` + `DELETE /api/sessions/:code` per window |
| `RATE_LIMIT_WS_MAX` | `60` | `/yjs` upgrades per window |

## Production

One Node process can serve the built web app, the API, and Yjs sync:

```sh
cd apps/server
npm ci --omit=dev            # prisma CLI is a runtime dependency
npx prisma migrate deploy
npm run build                # or build in an earlier stage
STATIC_DIR=../web/dist TRUST_PROXY=true CORS_ORIGIN=https://show.example.com \
  ADMIN_TOKEN=change-me node dist/main
```

With `STATIC_DIR` set:

- `/assets/*` is served with `Cache-Control: public, max-age=31536000, immutable`;
  missing assets return `404` (never `index.html`).
- Any other `GET`/`HEAD` outside `/api`, `/yjs`, `/health` falls back to
  `index.html` with `Cache-Control: no-cache` (e.g. `/s/ABC123/show`).
- Startup fails if the directory has no `index.html`.

Always on: `X-Powered-By` removed, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: same-origin`, `X-Frame-Options: SAMEORIGIN`, 100 kB JSON body
limit, and `keepAliveTimeout` 65 s / `headersTimeout` 66 s so they outlive
typical proxy idle timeouts. The proxy must forward WebSocket upgrades on `/yjs`.

SQLite: on startup the server runs `PRAGMA journal_mode = WAL`,
`busy_timeout = 5000`, and `foreign_keys = ON` for `file:` URLs. WAL adds
`*.db-wal` / `*.db-shm` files next to the database — keep them on the same
persistent volume and back up all three (or use `sqlite3 .backup`).
WAL is persistent in the file; `busy_timeout` and `foreign_keys` are
per-connection, and Prisma 5 already opens every pooled SQLite connection with
both (5 s, on), so the explicit PRAGMAs only pin that behaviour.

Rate limits and rooms live in memory, so run a single instance (this is also
required for Yjs rooms to be shared between clients).

## Layout

```
src/
  sessions/         # join-code HTTP API
  collaboration/    # Yjs rooms + WS upgrade /yjs/:code
  persistence/      # Prisma, snapshots, compaction, TTL cleanup
  health/
  config/
  common/           # rate limiting, admin guard, HTTP setup (static/SPA, headers)
scripts/
  smoke.mjs         # HTTP + multi-client Yjs + persistence checks
```

## Notes

- The WebSocket handshake waits until the in-memory room is loaded, so the
  client's first sync frames are not dropped on cold start / reconnect.
- Persist writes and compaction share one queue per session, so no update can
  land between a snapshot encode and the delete of the updates it replaces.
- `DELETE /api/sessions/:code` removes DB rows, then closes any live room sockets.
