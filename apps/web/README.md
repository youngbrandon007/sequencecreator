# Sequence Creator web client

Vue 3 + Vite UI for collaborative show sequencing against `apps/server`.

## Develop

Terminal 1 — Nest API / Yjs:

```sh
cd apps/server
npm run start:dev
```

Terminal 2 — web:

```sh
cd apps/web
npm install
npm run dev
```

Open http://localhost:5173 — Vite proxies `/api` and `/yjs` to `:3001`.

## Routes & Tabs

Sessions live at `/s/:code/:tab`:

1. **Events** (`/s/:code/events`) — master list of event types (add, rename/merge, remove, clear unused, or load defaults)
2. **People** (`/s/:code/people`) — master roster of performers (add, rename/merge, remove; auto-suggests in entries)
3. **Entries** (`/s/:code/entries`) — flat list or by-event sections; people separated by `,` / `;` / newlines with `Tab` autocomplete; includes sample show loader
4. **Show** (`/s/:code/show`) — unused pool ↔ ordered lineup via drag-and-drop or Add/Remove buttons
5. **Analysis** (`/s/:code/analysis`) — distance between consecutive appearances for each person and event, grouped by severity
6. **Live** (`/s/:code/live`) — stage-calling view with keyboard shortcuts (`←` / `→` / `Space` / `Home`), act jumping, and stage display link

### Stage Display

Open `/s/:code/display` (or click **Open** on the Live tab) for a fullscreen, auto-fitted backstage/stage display synced in real time with the Live tab. Double-click anywhere to toggle fullscreen.

## Data Transfer & Backups

- **Copy / Paste / Prompt / Export / Import** — available in the top bar on **Events**, **People**, **Entries**, and **Show** tabs for plain-text copy/paste, AI reformatting prompts, and CSV import/export.
- **Backup / Restore** — available in the session header to download or restore a full session snapshot as JSON (`<CODE>-backup.json`).

## Environment Variables (optional)

By default, the client talks to the same origin (`/api` and `/yjs`). For split-host deployments, you can override either base URL at build time:

- `VITE_API_BASE` — HTTP origin/base for REST calls (e.g. `https://api.example.com`)
- `VITE_WS_BASE` — WebSocket base for Yjs sync (e.g. `wss://api.example.com/yjs`)

## Scripts

```sh
npm run dev        # Vite dev server on :5173 (proxies /api and /yjs to :3001)
npm run typecheck  # TypeScript + Vue template type-checking (vue-tsc -b)
npm test           # Run unit tests (people, transfer, analysis)
npm run build      # Typecheck + production bundle to dist/
npm run preview    # Preview dist/ via Vite
npm run serve      # Serve dist/ and proxy /api + /yjs on :5174 (PORT / BACKEND_PORT)
```
