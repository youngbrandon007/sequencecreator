/**
 * Load / stress harness: simulated editors hammering one or many Yjs sessions.
 *
 * Each step creates fresh sessions, ramps clients in (spread over forked worker
 * processes so the harness itself scales), lets them edit at a human rate with
 * awareness traffic, then measures convergence and how long SQLite takes to
 * catch up. Edits embed `~gid.seq.timestamp~` so probe clients can time
 * propagation end to end.
 *
 * Usage:
 *   node scripts/stress.mjs --spawn                         # throwaway server on :3200 + /tmp db
 *   node scripts/stress.mjs --spawn --steps=50x10,100x10    # many sessions (S x editors)
 *   node scripts/stress.mjs --base=http://127.0.0.1:3200 --db=/tmp/sc-stress.db
 *
 * Options (`--name=value`, or env `STRESS_NAME` with dashes as underscores):
 *   --steps=5,10,25,50,100,200,400,800,1000   editors per step; "SxN" = S sessions of N
 *   --duration=25            seconds of editing per step
 *   --rate=1.5               edits/sec per editor (each gap jittered 0.5x-1.5x)
 *   --awareness-ms=3000      awareness cursor update period per editor (jittered)
 *   --workers=N              client processes (default: cpus - 4, capped at 14)
 *   --probes=10              latency-recording clients per session
 *   --join-rate=100          connections/sec while ramping a step in
 *   --late-joiners=5         clients that join mid-step to time sync under load
 *   --sync-timeout=30000     ms a client may take to connect + sync
 *   --converge-timeout=30000 ms after edits stop for all clients to match
 *   --drain-timeout=60000    ms after edits stop for the DB to hold the final state
 *   --continue-on-broken     keep ramping after a broken step
 *   --out=results.json       write raw per-step results
 *   --base=URL               target an already-running server (needs --db for drain checks)
 *   --server-pid=PID         server process to sample (default: listener on the port)
 *   --spawn                  start a throwaway server, stop it and delete its DB at exit
 *   --port=3200 --db=/tmp/sc-stress.db --compact-every=100   (spawn mode)
 *   --server-node-args="--prof --logfile=/tmp/sc-prof.log"  extra node flags (spawn mode)
 *   --worker-node-args="--cpu-prof --cpu-prof-dir=/tmp/sc-wprof" extra node flags for workers
 *   --timeline               print server/harness vitals every second
 */
import { execFile, fork, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

const SCRIPT = fileURLToPath(import.meta.url);
const SERVER_DIR = join(dirname(SCRIPT), '..');
/** Live dev services on this machine; never aim load at them. */
const PROTECTED_PORTS = new Set([3001, 5173, 5174]);
const STAMP_RE = /~(\d+)\.(\d+)\.(\d+(?:\.\d+)?)~/;
const COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#46f0f0'];
const LETTERS = 'abcdefghijklmnopqrstuvwxyz ';

const execFileP = promisify(execFile);
const now = () => performance.timeOrigin + performance.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randInt = (n) => Math.floor(Math.random() * n);

// ---------------------------------------------------------------------------
// Config

function parseConfig(argv) {
  const args = {};
  for (const raw of argv) {
    const m = raw.match(/^--([^=]+)(?:=(.*))?$/);
    if (m) args[m[1]] = m[2] ?? 'true';
  }
  const get = (name, fallback) =>
    args[name] ??
    process.env[`STRESS_${name.toUpperCase().replace(/-/g, '_')}`] ??
    fallback;
  const num = (name, fallback) => Number(get(name, fallback));
  const bool = (name) => ['1', 'true', 'yes'].includes(String(get(name, '')));

  const spawnServer = bool('spawn');
  const port = num('port', 3200);
  const base = String(get('base', `http://127.0.0.1:${port}`)).replace(/\/+$/, '');
  const db = get('db', spawnServer ? '/tmp/sc-stress.db' : '');
  const steps = String(get('steps', '5,10,25,50,100,200,400,800,1000'))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [a, b] = s.toLowerCase().split('x');
      return b === undefined
        ? { sessions: 1, perSession: Number(a) }
        : { sessions: Number(a), perSession: Number(b) };
    });

  return {
    worker: bool('worker'),
    spawnServer,
    port,
    base,
    wsBase: `${base.replace(/^http/, 'ws')}/yjs`,
    db,
    serverPid: get('server-pid', ''),
    serverLog: get('server-log', '/tmp/sc-stress-server.log'),
    serverNodeArgs: get('server-node-args', ''),
    workerNodeArgs: get('worker-node-args', ''),
    timeline: bool('timeline'),
    compactEvery: num('compact-every', 100),
    steps,
    durationMs: num('duration', 25) * 1000,
    rate: num('rate', 1.5),
    awarenessMs: num('awareness-ms', 3000),
    workers: num('workers', Math.max(2, Math.min(14, availableParallelism() - 4))),
    probes: num('probes', 10),
    joinRate: num('join-rate', 100),
    lateJoiners: num('late-joiners', 5),
    syncTimeoutMs: num('sync-timeout', 30000),
    convergeTimeoutMs: num('converge-timeout', 30000),
    drainTimeoutMs: num('drain-timeout', 60000),
    continueOnBroken: bool('continue-on-broken'),
    out: get('out', ''),
  };
}

// ---------------------------------------------------------------------------
// Stats helpers

/** Log-bucket histogram (2% resolution) so workers can merge cheaply. */
const H_MIN = 0.01;
const H_GROWTH = Math.log(1.02);
const H_SIZE = 1100;

function hNew() {
  return { counts: new Array(H_SIZE).fill(0), n: 0, max: 0, sum: 0 };
}

function hAdd(h, ms) {
  const v = Math.max(ms, 0);
  const b =
    v <= H_MIN
      ? 0
      : Math.min(H_SIZE - 1, Math.ceil(Math.log(v / H_MIN) / H_GROWTH));
  h.counts[b]++;
  h.n++;
  h.sum += v;
  if (v > h.max) h.max = v;
}

function hToWire(h) {
  const sparse = [];
  h.counts.forEach((c, b) => c && sparse.push([b, c]));
  return { sparse, n: h.n, max: h.max, sum: h.sum };
}

function hMergeWire(into, w) {
  for (const [b, c] of w.sparse) into.counts[b] += c;
  into.n += w.n;
  into.sum += w.sum;
  into.max = Math.max(into.max, w.max);
}

function hPct(h, p) {
  if (!h.n) return null;
  const target = Math.ceil(h.n * p);
  let acc = 0;
  for (let b = 0; b < H_SIZE; b++) {
    acc += h.counts[b];
    if (acc >= target) return Math.min(H_MIN * Math.exp(b * H_GROWTH), h.max);
  }
  return h.max;
}

function pct(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const max = (xs) => (xs.length ? Math.max(...xs) : null);

function svKey(sv) {
  return [...sv.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([c, k]) => `${c}:${k}`)
    .join(',');
}

const sha1 = (s) => createHash('sha1').update(s).digest('hex');

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------
// Worker: hosts many simulated clients

class SimClient {
  constructor(spec, ctx) {
    this.gid = spec.gid;
    this.code = spec.code;
    this.probe = Boolean(spec.probe);
    this.ctx = ctx;
    this.seq = 0;
    this.own = [];
    this.typed = '';
    this.editing = false;
    this.destroyed = false;
    this.synced = false;
    this.measurable = 0;
    this.edits = 0;
    this.observed = 0;
    this.connErrors = 0;
    this.closes = 0;
    this.opens = 0;
    this.lastError = null;
    this.lastClose = null;
  }

  start(timeoutMs) {
    return new Promise((resolve) => {
      const t0 = now();
      const doc = (this.doc = new Y.Doc());
      this.meta = doc.getMap('meta');
      this.entries = doc.getArray('entries');
      this.show = doc.getArray('show');
      this.people = doc.getArray('people');
      this.events = doc.getArray('events');
      const provider = (this.provider = new WebsocketProvider(
        this.ctx.wsBase,
        this.code,
        doc,
        { WebSocketPolyfill: WebSocket, disableBc: true },
      ));
      // Same as the web client's connectLiveSession.
      doc.transact(() => {
        if (!this.meta.has('schemaVersion')) this.meta.set('schemaVersion', 2);
      });
      if (this.probe) this.observe();

      provider.on('connection-error', (ev) => {
        this.connErrors++;
        this.lastError = ev?.message ?? ev?.error?.message ?? 'connection error';
      });
      provider.on('connection-close', (ev) => {
        if (this.destroyed) return;
        this.closes++;
        this.lastClose = ev ? `${ev.code} ${ev.reason ?? ''}`.trim() : 'watchdog/local';
      });
      provider.on('status', ({ status }) => {
        if (status === 'connected') this.opens++;
      });

      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        resolve({
          gid: this.gid,
          ok: false,
          ms: now() - t0,
          reason: this.lastError ?? 'sync timeout',
        });
      }, timeoutMs);
      provider.on('sync', (synced) => {
        if (!synced) return;
        this.synced = true;
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ gid: this.gid, ok: true, ms: now() - t0 });
      });
    });
  }

  stamp() {
    return `~${this.gid}.${this.seq++}.${now().toFixed(2)}~`;
  }

  record(text) {
    const m = STAMP_RE.exec(text);
    if (!m) return;
    const ts = Number(m[3]);
    if (ts < this.ctx.editStartTs) return;
    hAdd(this.ctx.hist, now() - ts);
    this.observed++;
  }

  observe() {
    const insertedNames = (event, key) => {
      for (const d of event.changes.delta) {
        if (!d.insert) continue;
        for (const item of d.insert) {
          if (item instanceof Y.Map) this.record(String(item.get(key) ?? ''));
        }
      }
    };
    this.entries.observeDeep((events, tr) => {
      if (tr.local) return;
      for (const ev of events) {
        if (ev.target === this.entries) insertedNames(ev, 'name');
        else if (ev.target instanceof Y.Map && ev.keysChanged.has('name')) {
          this.record(String(ev.target.get('name') ?? ''));
        }
      }
    });
    this.people.observe((ev, tr) => {
      if (!tr.local) insertedNames(ev, 'name');
    });
    this.show.observe((ev, tr) => {
      if (!tr.local) insertedNames(ev, 'id');
    });
  }

  /** One owned entry + show slot, like a user adding their act on arrival. */
  setupOwn() {
    this.doc.transact(() => {
      const { map } = newEntry(`Act ${this.gid}`);
      this.entries.push([map]);
      this.own.push(map);
      this.show.push([slotMap(map.get('id'))]);
    });
    this.provider.awareness.setLocalStateField('user', {
      name: `User ${this.gid}`,
      color: COLORS[this.gid % COLORS.length],
    });
  }

  startEditing() {
    this.editing = true;
    const editGap = 1000 / this.ctx.rate;
    const editLoop = (first) => {
      if (!this.editing) return;
      const delay = first ? Math.random() * editGap : editGap * (0.5 + Math.random());
      this.editTimer = setTimeout(() => {
        if (!this.editing) return;
        this.edit();
        editLoop(false);
      }, delay);
    };
    editLoop(true);

    const awGap = this.ctx.awarenessMs;
    if (awGap > 0) {
      const awLoop = (first) => {
        if (!this.editing) return;
        const delay = first ? Math.random() * awGap : awGap * (0.5 + Math.random());
        this.awTimer = setTimeout(() => {
          if (!this.editing) return;
          const entry = this.own[this.own.length - 1];
          this.provider.awareness.setLocalStateField('cursor', {
            entryId: entry?.get('id') ?? null,
            field: 'name',
            pos: this.typed.length,
          });
          this.ctx.counters.awareness++;
          awLoop(false);
        }, delay);
      };
      awLoop(true);
    }
  }

  stopEditing() {
    this.editing = false;
    clearTimeout(this.editTimer);
    clearTimeout(this.awTimer);
  }

  edit() {
    const r = Math.random();
    if (r < 0.7 || this.own.length === 0) this.typeName();
    else if (r < 0.78) this.own.length >= 4 ? this.removeEntry() : this.addEntry();
    else if (r < 0.84) this.own.length > 1 ? this.removeEntry() : this.addEntry();
    else if (r < 0.9) this.addPerson();
    else if (r < 0.96) this.reorder();
    else this.advanceLive();
    this.edits++;
    this.ctx.counters.edits++;
  }

  typeName() {
    const map = this.own[this.own.length - 1];
    if (!map) return this.addEntry();
    if (this.typed.length >= 16) this.typed = '';
    else if (this.typed && Math.random() < 0.1) this.typed = this.typed.slice(0, -1);
    else this.typed += LETTERS[randInt(LETTERS.length)];
    map.set('name', `${this.typed} ${this.stamp()}`);
    this.measurable++;
  }

  addEntry() {
    const { map, id } = newEntry(`New act ${this.stamp()}`, [
      `Person ${randInt(50)}`,
    ]);
    this.doc.transact(() => {
      this.entries.push([map]);
      this.show.push([slotMap(id)]);
    });
    this.own.push(map);
    this.measurable++;
  }

  removeEntry() {
    const map = this.own.shift();
    const id = map.get('id');
    this.doc.transact(() => {
      const index = this.entries.toArray().indexOf(map);
      if (index !== -1) this.entries.delete(index, 1);
      const slots = this.show.toArray();
      for (let k = slots.length - 1; k >= 0; k--) {
        if (slots[k].get('entryId') === id) this.show.delete(k, 1);
      }
    });
  }

  addPerson() {
    const map = new Y.Map();
    map.set('id', randomId());
    map.set('name', `Person ${this.stamp()}`);
    this.people.push([map]);
    this.measurable++;
  }

  reorder() {
    const len = this.show.length;
    if (len < 2) return this.typeName();
    const from = randInt(len);
    const entryId = this.show.get(from).get('entryId');
    const stamped = slotMap(entryId, `s${this.stamp()}`);
    this.doc.transact(() => {
      this.show.delete(from, 1);
      this.show.insert(randInt(this.show.length + 1), [stamped]);
    });
    this.measurable++;
  }

  advanceLive() {
    const cur = this.meta.get('livePosition');
    const next = ((typeof cur === 'number' ? cur : 0) + 1) % Math.max(1, this.show.length);
    this.meta.set('livePosition', next);
  }

  svKey() {
    return svKey(Y.decodeStateVector(Y.encodeStateVector(this.doc)));
  }

  docHash() {
    return sha1(
      stableStringify({
        entries: this.entries.toJSON(),
        people: this.people.toJSON(),
        events: this.events.toJSON(),
        show: this.show.toJSON(),
        meta: this.meta.toJSON(),
      }),
    );
  }

  destroy() {
    this.stopEditing();
    this.destroyed = true;
    this.provider?.destroy();
    this.doc?.destroy();
  }
}

function randomId() {
  return Math.random().toString(36).slice(2, 12);
}

function newEntry(name, people = []) {
  const map = new Y.Map();
  const id = randomId();
  map.set('id', id);
  map.set('name', name);
  map.set('event', 'Singles');
  map.set('eventId', '');
  map.set('percentage', '');
  const arr = new Y.Array();
  if (people.length) arr.push(people);
  map.set('people', arr);
  return { map, id };
}

function slotMap(entryId, id = randomId()) {
  const map = new Y.Map();
  map.set('id', id);
  map.set('entryId', entryId);
  return map;
}

async function runWorker() {
  process.setMaxListeners(0);
  const ctx = {
    wsBase: '',
    editStartTs: Infinity,
    rate: 1.5,
    awarenessMs: 3000,
    hist: hNew(),
    counters: { edits: 0, awareness: 0 },
  };
  let clients = [];

  const eld = monitorEventLoopDelay({ resolution: 5 });
  eld.enable();
  let lastCpu = process.cpuUsage();
  let lastT = now();
  setInterval(() => {
    const cpu = process.cpuUsage(lastCpu);
    const t = now();
    process.send({
      type: 'stats',
      cpuPct: ((cpu.user + cpu.system) / 1000 / (t - lastT)) * 100,
      elP99: eld.percentile(99) / 1e6,
      elMax: eld.max / 1e6,
      edits: ctx.counters.edits,
      clients: clients.length,
    });
    lastCpu = process.cpuUsage();
    lastT = t;
    eld.reset();
  }, 1000).unref();

  const handlers = {
    async join({ clients: specs, wsBase, syncTimeoutMs }) {
      ctx.wsBase = wsBase;
      ctx.editStartTs = Infinity;
      ctx.hist = hNew();
      ctx.counters = { edits: 0, awareness: 0 };
      const t0 = now();
      const results = await Promise.all(
        specs.map(async (spec) => {
          await sleep(Math.max(0, spec.delayMs - (now() - t0)));
          const client = new SimClient(spec, ctx);
          clients.push(client);
          const res = await client.start(syncTimeoutMs);
          if (res.ok) client.setupOwn();
          return res;
        }),
      );
      return { results };
    },
    async edit({ startTs, rate, awarenessMs }) {
      ctx.editStartTs = startTs;
      ctx.rate = rate;
      ctx.awarenessMs = awarenessMs;
      for (const c of clients) c.startEditing();
      return true;
    },
    async lateJoin({ clients: specs, syncTimeoutMs }) {
      const results = await Promise.all(
        specs.map(async (spec) => {
          const client = new SimClient(spec, ctx);
          const res = await client.start(syncTimeoutMs);
          client.destroy();
          return res;
        }),
      );
      return { results };
    },
    async stop() {
      for (const c of clients) c.stopEditing();
      return {
        edits: ctx.counters.edits,
        awareness: ctx.counters.awareness,
        measurable: clients.map((c) => ({ gid: c.gid, code: c.code, n: c.measurable })),
      };
    },
    async sv() {
      const byCode = {};
      for (const c of clients) {
        const room = (byCode[c.code] ??= { keys: {}, sample: null });
        const key = c.svKey();
        room.keys[key] = (room.keys[key] ?? 0) + 1;
        room.sample ??= key;
      }
      // Ship only hashes plus one full key per room; keys get long in big rooms.
      for (const room of Object.values(byCode)) {
        const hashed = {};
        for (const [k, n] of Object.entries(room.keys)) hashed[sha1(k)] = n;
        room.keys = hashed;
      }
      return byCode;
    },
    async final() {
      const docHashes = {};
      for (const c of clients) {
        const room = (docHashes[c.code] ??= {});
        const h = c.docHash();
        room[h] = (room[h] ?? 0) + 1;
      }
      return {
        docHashes,
        hist: hToWire(ctx.hist),
        probes: clients
          .filter((c) => c.probe)
          .map((c) => ({ gid: c.gid, code: c.code, observed: c.observed, own: c.measurable })),
        clients: clients.map((c) => ({
          connErrors: c.connErrors,
          closes: c.closes,
          reconnects: Math.max(0, c.opens - 1),
          synced: c.synced,
          lastError: c.lastError,
          lastClose: c.lastClose,
        })),
      };
    },
    async leave() {
      for (const c of clients) c.destroy();
      clients = [];
      return true;
    },
    async exit() {
      setTimeout(() => process.exit(0), 10);
      return true;
    },
  };

  process.on('message', async (msg) => {
    try {
      const data = await handlers[msg.type](msg);
      process.send({ type: 'reply', reqId: msg.reqId, data });
    } catch (err) {
      process.send({ type: 'reply', reqId: msg.reqId, error: String(err?.stack ?? err) });
    }
  });
  process.on('disconnect', () => process.exit(0));
}

// ---------------------------------------------------------------------------
// Coordinator

class WorkerHandle {
  constructor(index, execArgv = []) {
    this.index = index;
    this.child = fork(SCRIPT, ['--worker'], {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      execArgv: [...process.execArgv, ...execArgv],
    });
    this.pending = new Map();
    this.nextId = 1;
    this.onStats = null;
    this.child.on('message', (msg) => {
      if (msg.type === 'stats') {
        this.onStats?.(msg);
        return;
      }
      const p = this.pending.get(msg.reqId);
      if (!p) return;
      this.pending.delete(msg.reqId);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`worker ${this.index}: ${msg.error}`));
      else p.resolve(msg.data);
    });
    this.child.on('exit', (code) => {
      for (const p of this.pending.values()) p.reject(new Error(`worker ${this.index} exited (${code})`));
      this.pending.clear();
    });
  }

  request(type, payload = {}, timeoutMs = 180_000) {
    const reqId = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`worker ${this.index}: ${type} timed out`));
      }, timeoutMs);
      this.pending.set(reqId, { resolve, reject, timer });
      this.child.send({ type, reqId, ...payload });
    });
  }
}

async function httpJson(cfg, method, path, body) {
  const res = await fetch(`${cfg.base}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

async function findListenerPid(port) {
  try {
    const { stdout } = await execFileP('lsof', ['-t', `-iTCP:${port}`, '-sTCP:LISTEN']);
    return stdout.trim().split('\n')[0] || '';
  } catch {
    return '';
  }
}

const clockSec = (s) =>
  s
    .split(':')
    .reverse()
    .reduce((acc, part, i) => acc + Number(part) * 60 ** i, 0);

/** Whole-process CPU/RSS, plus the JS main thread alone (first row of macOS `ps -M`). */
async function psSample(pid) {
  const { stdout } = await execFileP('ps', ['-o', 'cputime=,rss=', '-p', String(pid)]);
  const [time, rss] = stdout.trim().split(/\s+/);
  let mainCpuSec = null;
  try {
    const threads = (await execFileP('ps', ['-M', '-p', String(pid)])).stdout.split('\n');
    const cols = threads[1].trim().split(/\s+/);
    mainCpuSec = clockSec(cols[6]) + clockSec(cols[7]);
  } catch {
    /* per-thread view unavailable */
  }
  return { cpuSec: clockSec(time), mainCpuSec, rssMb: Number(rss) / 1024 };
}

/** Server CPU/RSS every second, plus /health and a DB-free endpoint every ~500ms. */
function startMonitor(cfg, pid) {
  const mon = { phase: 'idle', cpu: [], health: [], loop: [], stopped: false };
  let last = null;
  const cpuTimer = setInterval(async () => {
    if (!pid) return;
    try {
      const s = await psSample(pid);
      const t = now();
      if (last) {
        const secs = (t - last.t) / 1000;
        mon.cpu.push({
          phase: mon.phase,
          cpuPct: ((s.cpuSec - last.cpuSec) / secs) * 100,
          mainCpuPct:
            s.mainCpuSec != null && last.mainCpuSec != null
              ? ((s.mainCpuSec - last.mainCpuSec) / secs) * 100
              : null,
          rssMb: s.rssMb,
        });
      }
      last = { cpuSec: s.cpuSec, mainCpuSec: s.mainCpuSec, t };
    } catch {
      /* process gone */
    }
  }, 1000);

  const probe = async (path, into) => {
    const phase = mon.phase;
    const t0 = now();
    try {
      const res = await fetch(`${cfg.base}${path}`, { signal: AbortSignal.timeout(10000) });
      const text = await res.text();
      into.push({ phase, ms: now() - t0, status: res.status, body: text });
    } catch (err) {
      into.push({ phase, ms: now() - t0, status: 0, body: String(err?.message ?? err) });
    }
  };
  const loopDone = (async () => {
    while (!mon.stopped) {
      await probe('/health', mon.health);
      // Invalid code: rejected by the pipe before any DB access.
      await probe('/api/sessions/ABCDE0', mon.loop);
      await sleep(500);
    }
  })();

  mon.stop = async () => {
    mon.stopped = true;
    clearInterval(cpuTimer);
    await loopDone;
  };
  return mon;
}

function loadDbStateVectors(dbPath, codes) {
  // Imported lazily: node:sqlite prints an experimental warning on load.
  const out = {};
  const db = new globalThis.__DatabaseSync(dbPath);
  try {
    db.exec('BEGIN');
    const snap = db.prepare('SELECT data FROM YSnapshot WHERE code = ?');
    const ups = db.prepare('SELECT data FROM YUpdate WHERE code = ? ORDER BY id ASC');
    for (const code of codes) {
      const doc = new Y.Doc();
      const s = snap.get(code);
      if (s) Y.applyUpdate(doc, new Uint8Array(s.data));
      for (const row of ups.all(code)) Y.applyUpdate(doc, new Uint8Array(row.data));
      out[code] = svKey(Y.decodeStateVector(Y.encodeStateVector(doc)));
      doc.destroy();
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  return out;
}

async function runStep(cfg, workers, step, gidBase, serverPid, server) {
  const { sessions, perSession } = step;
  const total = sessions * perSession;
  const label = sessions === 1 ? `${perSession}` : `${sessions}x${perSession}`;
  console.log(`\n=== step ${label}: ${total} editors in ${sessions} session(s) ===`);

  const codes = [];
  for (let s = 0; s < sessions; s++) {
    const { status, data } = await httpJson(cfg, 'POST', '/api/sessions', { title: `stress ${label} #${s}` });
    if (status !== 201) throw new Error(`create session failed: ${status} ${JSON.stringify(data)}`);
    codes.push(data.code);
  }

  // Interleave rooms so they fill evenly; round-robin across workers.
  const specs = [];
  let gid = gidBase;
  for (let k = 0; k < perSession; k++) {
    for (let s = 0; s < sessions; s++) {
      specs.push({
        gid: gid++,
        code: codes[s],
        probe: k < cfg.probes,
        delayMs: (specs.length / cfg.joinRate) * 1000,
      });
    }
  }
  const perWorker = workers.map(() => []);
  specs.forEach((spec, i) => perWorker[i % workers.length].push(spec));

  const workerStats = [];
  let phase = 'join';
  for (const w of workers) w.onStats = (s) => workerStats.push({ ...s, phase, worker: w.index, t: now() });
  const mon = startMonitor(cfg, serverPid);
  mon.phase = 'join';
  const coordCpu0 = process.cpuUsage();
  const stepT0 = now();
  const timeline = cfg.timeline
    ? setInterval(() => {
        const t = now();
        const recent = workerStats.filter((s) => t - s.t < 1000);
        const c = mon.cpu.at(-1);
        const h = mon.health.at(-1);
        let conns = '?';
        try {
          conns = JSON.parse(h?.body ?? '').connections;
        } catch {
          /* not json */
        }
        console.log(
          `  t+${((t - stepT0) / 1000).toFixed(0)}s ${mon.phase} srvCPU=${fmt(c?.cpuPct)}% rss=${fmt(c?.rssMb)}MB ` +
            `health=${fmt(h?.ms)}ms conns=${conns} harnessCPU=${fmt(recent.reduce((a, s) => a + s.cpuPct, 0))}% ` +
            `workerELmax=${fmt(max(recent.map((s) => s.elMax)))}ms edits=${recent.reduce((a, s) => a + s.edits, 0)}`,
        );
      }, 1000)
    : null;

  const joinTimeout = cfg.syncTimeoutMs + (total / cfg.joinRate) * 1000 + 30_000;
  const joinRes = (
    await Promise.all(
      workers.map((w, i) =>
        w.request('join', { clients: perWorker[i], wsBase: cfg.wsBase, syncTimeoutMs: cfg.syncTimeoutMs }, joinTimeout),
      ),
    )
  ).flatMap((r) => r.results);
  const joinFailed = joinRes.filter((r) => !r.ok);
  console.log(
    `joined ${joinRes.length - joinFailed.length}/${total} (connect+sync p95 ${fmt(pct(joinRes.filter((r) => r.ok).map((r) => r.ms), 0.95))} ms)`,
  );
  await sleep(2000);

  phase = mon.phase = 'edit';
  const startTs = now();
  await Promise.all(
    workers.map((w) => w.request('edit', { startTs, rate: cfg.rate, awarenessMs: cfg.awarenessMs })),
  );

  const lateDone = (async () => {
    await sleep(cfg.durationMs / 2);
    if (cfg.lateJoiners <= 0) return [];
    const lateSpecs = Array.from({ length: cfg.lateJoiners }, (_, i) => ({
      gid: gid + i,
      code: codes[i % codes.length],
      probe: false,
    }));
    const lateByWorker = workers.map(() => []);
    lateSpecs.forEach((s, i) => lateByWorker[i % workers.length].push(s));
    return (
      await Promise.all(
        workers.map((w, i) =>
          lateByWorker[i].length
            ? w.request('lateJoin', { clients: lateByWorker[i], syncTimeoutMs: cfg.syncTimeoutMs })
            : { results: [] },
        ),
      )
    ).flatMap((r) => r.results);
  })();

  await sleep(cfg.durationMs);
  const stopRes = await Promise.all(workers.map((w) => w.request('stop')));
  const stopTs = now();
  phase = mon.phase = 'drain';
  const editSecs = (stopTs - startTs) / 1000;
  const lateRes = await lateDone;
  const totalEdits = stopRes.reduce((a, r) => a + r.edits, 0);
  const totalAwareness = stopRes.reduce((a, r) => a + r.awareness, 0);
  const measurableByCode = {};
  const measurableByGid = {};
  for (const r of stopRes) {
    for (const m of r.measurable) {
      measurableByCode[m.code] = (measurableByCode[m.code] ?? 0) + m.n;
      measurableByGid[m.gid] = m.n;
    }
  }

  // Convergence: every client in a room reports the same state vector.
  let converged = false;
  let convergeMs = null;
  let svByCode = {};
  let divergentRooms = codes.length;
  while (now() - stopTs < cfg.convergeTimeoutMs) {
    const replies = await Promise.all(workers.map((w) => w.request('sv')));
    const merged = {};
    for (const rep of replies) {
      for (const [code, room] of Object.entries(rep)) {
        const m = (merged[code] ??= { keys: {}, sample: room.sample });
        for (const [h, n] of Object.entries(room.keys)) m.keys[h] = (m.keys[h] ?? 0) + n;
      }
    }
    divergentRooms = codes.filter((c) => Object.keys(merged[c]?.keys ?? {}).length !== 1).length;
    if (divergentRooms === 0) {
      converged = true;
      convergeMs = now() - stopTs;
      svByCode = Object.fromEntries(codes.map((c) => [c, merged[c].sample]));
      break;
    }
    await sleep(250);
  }

  // Persistence drain: time until SQLite (snapshot + update rows) holds the final state.
  let drainMs = null;
  let drainedRooms = null;
  if (cfg.db && converged) {
    while (now() - stopTs < cfg.drainTimeoutMs) {
      let dbSv;
      try {
        dbSv = loadDbStateVectors(cfg.db, codes);
      } catch (err) {
        console.warn(`db read failed: ${err.message}`);
        await sleep(500);
        continue;
      }
      drainedRooms = codes.filter((c) => dbSv[c] === svByCode[c]).length;
      if (drainedRooms === codes.length) {
        drainMs = now() - stopTs;
        break;
      }
      await sleep(500);
    }
  }

  phase = mon.phase = 'final';
  const finals = await Promise.all(workers.map((w) => w.request('final')));
  const hist = hNew();
  const docHashes = {};
  const probes = [];
  const clientInfo = [];
  for (const f of finals) {
    hMergeWire(hist, f.hist);
    for (const [code, hashes] of Object.entries(f.docHashes)) {
      const m = (docHashes[code] ??= {});
      for (const [h, n] of Object.entries(hashes)) m[h] = (m[h] ?? 0) + n;
    }
    probes.push(...f.probes);
    clientInfo.push(...f.clients);
  }
  const docMismatchRooms = codes.filter((c) => Object.keys(docHashes[c] ?? {}).length !== 1).length;
  const delivery = probes.map((p) => {
    const expected = (measurableByCode[p.code] ?? 0) - (measurableByGid[p.gid] ?? 0);
    return expected ? p.observed / expected : 1;
  });

  await Promise.all(workers.map((w) => w.request('leave')));
  // Wait for the server to drop every connection and unload (snapshot) rooms.
  const leaveT0 = now();
  let unloadMs = null;
  while (now() - leaveT0 < 60_000) {
    try {
      const { data } = await httpJson(cfg, 'GET', '/health');
      if (data?.connections === 0 && data?.rooms === 0) {
        unloadMs = now() - leaveT0;
        break;
      }
    } catch {
      /* retry */
    }
    await sleep(250);
  }
  clearInterval(timeline);
  await mon.stop();
  for (const w of workers) w.onStats = null;
  const coordCpu = process.cpuUsage(coordCpu0);
  const stepWallSec = (now() - startTs) / 1000;

  // ---- summarise
  const editCpu = mon.cpu.filter((s) => s.phase === 'edit');
  const healthEdit = mon.health.filter((s) => s.phase === 'edit');
  const loopEdit = mon.loop.filter((s) => s.phase === 'edit');
  const peakConns = max(
    mon.health
      .map((h) => {
        try {
          return JSON.parse(h.body).connections;
        } catch {
          return null;
        }
      })
      .filter((x) => x != null),
  );
  const wEdit = workerStats.filter((s) => s.phase === 'edit');
  const lateOk = lateRes.filter((r) => r.ok).map((r) => r.ms);
  const errors = {
    syncFailures: joinFailed.length,
    lateJoinFailures: lateRes.length - lateOk.length,
    connErrors: clientInfo.reduce((a, c) => a + c.connErrors, 0),
    disconnects: clientInfo.reduce((a, c) => a + c.closes, 0),
    reconnects: clientInfo.reduce((a, c) => a + c.reconnects, 0),
    notSyncedAtEnd: clientInfo.filter((c) => !c.synced).length,
    healthFailures: mon.health.filter((h) => h.status !== 200).length,
    samples: [
      ...new Set(
        [...joinFailed.map((r) => r.reason), ...clientInfo.map((c) => c.lastError ?? c.lastClose)].filter(Boolean),
      ),
    ].slice(0, 5),
  };

  const result = {
    label,
    serverCrash: server?.crash() ?? null,
    sessions,
    perSession,
    editors: total,
    editSecs,
    editsPerSec: totalEdits / editSecs,
    awarenessPerSec: totalAwareness / editSecs,
    latency: {
      samples: hist.n,
      p50: hPct(hist, 0.5),
      p95: hPct(hist, 0.95),
      p99: hPct(hist, 0.99),
      max: hist.n ? hist.max : null,
      mean: hist.n ? hist.sum / hist.n : null,
    },
    deliveryMin: delivery.length ? Math.min(...delivery) : null,
    connect: {
      p50: pct(joinRes.filter((r) => r.ok).map((r) => r.ms), 0.5),
      p95: pct(joinRes.filter((r) => r.ok).map((r) => r.ms), 0.95),
      max: max(joinRes.filter((r) => r.ok).map((r) => r.ms)),
    },
    lateJoin: { n: lateRes.length, p50: pct(lateOk, 0.5), p95: pct(lateOk, 0.95), max: max(lateOk) },
    errors,
    converged,
    convergeMs,
    divergentRooms,
    docMismatchRooms,
    drainMs,
    drainedRooms,
    unloadMs,
    peakConnections: peakConns,
    server: {
      cpuAvg: avg(editCpu.map((s) => s.cpuPct)),
      cpuMax: max(editCpu.map((s) => s.cpuPct)),
      mainCpuAvg: avg(editCpu.map((s) => s.mainCpuPct).filter((x) => x != null)),
      mainCpuMax: max(editCpu.map((s) => s.mainCpuPct).filter((x) => x != null)),
      rssMax: max(mon.cpu.map((s) => s.rssMb)),
      rssEditEnd: editCpu.at(-1)?.rssMb ?? null,
      cpuDrainAvg: avg(mon.cpu.filter((s) => s.phase === 'drain').map((s) => s.cpuPct)),
    },
    health: {
      n: healthEdit.length,
      p50: pct(healthEdit.map((h) => h.ms), 0.5),
      p95: pct(healthEdit.map((h) => h.ms), 0.95),
      max: max(healthEdit.map((h) => h.ms)),
    },
    loopProbe: {
      p50: pct(loopEdit.map((h) => h.ms), 0.5),
      p95: pct(loopEdit.map((h) => h.ms), 0.95),
      max: max(loopEdit.map((h) => h.ms)),
    },
    harness: {
      workers: workers.length,
      cpuSumAvg: avg(perSecondSums(wEdit)),
      cpuSumMax: max(perSecondSums(wEdit)),
      workerCpuMax: max(wEdit.map((s) => s.cpuPct)),
      workerElP99Max: max(wEdit.map((s) => s.elP99)),
      workerElMax: max(wEdit.map((s) => s.elMax)),
      coordinatorCpuPct: ((coordCpu.user + coordCpu.system) / 1000 / (stepWallSec * 1000)) * 100,
    },
  };
  result.verdict = verdict(result);
  printStep(result);
  return { result, nextGid: gid + cfg.lateJoiners };
}

/** Total worker CPU per wall-clock second (each worker reports once a second). */
function perSecondSums(samples) {
  const bySec = new Map();
  for (const s of samples) {
    const sec = Math.floor(s.t / 1000);
    bySec.set(sec, (bySec.get(sec) ?? 0) + s.cpuPct);
  }
  // Drop partial edge seconds.
  return [...bySec.entries()].sort((a, b) => a[0] - b[0]).slice(1, -1).map(([, v]) => v);
}

function verdict(r) {
  const reasons = [];
  let level = 'ok';
  const bump = (l, why) => {
    const order = ['ok', 'noticeable', 'bad', 'broken'];
    if (order.indexOf(l) > order.indexOf(level)) level = l;
    reasons.push(why);
  };
  if (r.latency.p95 != null && r.latency.p95 > 250) bump('noticeable', `p95 ${fmt(r.latency.p95)}ms > 250`);
  if (r.latency.p95 != null && r.latency.p95 > 1000) bump('bad', `p95 ${fmt(r.latency.p95)}ms > 1000`);
  const e = r.errors;
  if (e.connErrors || e.disconnects || e.reconnects || e.healthFailures || e.lateJoinFailures) {
    bump('bad', `errors: connErr=${e.connErrors} disc=${e.disconnects} reconn=${e.reconnects} health=${e.healthFailures} lateFail=${e.lateJoinFailures}`);
  }
  // Prisma's engine threads can push process CPU past 100%; the JS thread is what pegs.
  const jsCpu = r.server.mainCpuAvg ?? r.server.cpuAvg;
  if (jsCpu != null && jsCpu >= 90) bump('bad', `server JS thread CPU avg ${fmt(jsCpu)}%`);
  if (r.serverCrash) bump('broken', `server process died (${JSON.stringify(r.serverCrash)})`);
  if (e.syncFailures) bump('broken', `${e.syncFailures} clients failed to connect+sync`);
  if (!r.converged || r.docMismatchRooms) bump('broken', `not converged (divergent rooms ${r.divergentRooms}, doc mismatches ${r.docMismatchRooms})`);
  if (r.deliveryMin != null && r.deliveryMin < 0.999) bump('broken', `probe saw only ${(r.deliveryMin * 100).toFixed(1)}% of edits`);
  return { level, reasons };
}

function fmt(v, digits = 0) {
  if (v == null || Number.isNaN(v)) return '-';
  return v >= 100 || digits === 0 ? Math.round(v).toString() : v.toFixed(digits);
}

function printStep(r) {
  const l = r.latency;
  console.log(
    [
      `editors=${r.editors} edits/s=${fmt(r.editsPerSec)} aw/s=${fmt(r.awarenessPerSec)}`,
      `latency ms p50=${fmt(l.p50, 1)} p95=${fmt(l.p95, 1)} p99=${fmt(l.p99, 1)} max=${fmt(l.max, 1)} (n=${l.samples}, delivered>=${r.deliveryMin == null ? '-' : (r.deliveryMin * 100).toFixed(2)}%)`,
      `connect p50/p95/max=${fmt(r.connect.p50)}/${fmt(r.connect.p95)}/${fmt(r.connect.max)} ms; late-join p95=${fmt(r.lateJoin.p95)} ms`,
      `errors ${JSON.stringify(r.errors)}`,
      `converged=${r.converged} in ${fmt(r.convergeMs)} ms; docMismatchRooms=${r.docMismatchRooms}; db drain=${r.drainMs == null ? `>${r.drainedRooms ?? '?'} rooms` : `${fmt(r.drainMs)} ms`}; unload=${fmt(r.unloadMs)} ms`,
      `server cpu avg/max=${fmt(r.server.cpuAvg)}/${fmt(r.server.cpuMax)}% (JS thread ${fmt(r.server.mainCpuAvg)}/${fmt(r.server.mainCpuMax)}%) rss max=${fmt(r.server.rssMax)}MB drain cpu=${fmt(r.server.cpuDrainAvg)}% peak conns=${r.peakConnections}`,
      `/health p50/p95/max=${fmt(r.health.p50, 1)}/${fmt(r.health.p95, 1)}/${fmt(r.health.max, 1)} ms; no-DB probe p50/p95/max=${fmt(r.loopProbe.p50, 1)}/${fmt(r.loopProbe.p95, 1)}/${fmt(r.loopProbe.max, 1)} ms`,
      `harness cpu sum avg/max=${fmt(r.harness.cpuSumAvg)}/${fmt(r.harness.cpuSumMax)}% (max worker ${fmt(r.harness.workerCpuMax)}%, worker EL p99 max ${fmt(r.harness.workerElP99Max, 1)} ms) coordinator=${fmt(r.harness.coordinatorCpuPct)}%`,
      `verdict: ${r.verdict.level.toUpperCase()} ${r.verdict.reasons.join('; ')}`,
    ].join('\n  '),
  );
}

function printTable(results) {
  console.log('\n| editors | edits/s | p50 | p95 | p99 | max | connect p95 | late-join p95 | errors | srv CPU avg/max % | JS thread % | RSS MB | /health p95 | DB drain | harness CPU % | verdict |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of results) {
    const e = r.errors;
    const errs = e.syncFailures + e.connErrors + e.disconnects + e.reconnects + e.healthFailures + e.lateJoinFailures;
    console.log(
      `| ${r.label} | ${fmt(r.editsPerSec)} | ${fmt(r.latency.p50, 1)} | ${fmt(r.latency.p95, 1)} | ${fmt(r.latency.p99, 1)} | ${fmt(r.latency.max, 1)} | ${fmt(r.connect.p95)} | ${fmt(r.lateJoin.p95)} | ${errs} | ${fmt(r.server.cpuAvg)}/${fmt(r.server.cpuMax)} | ${fmt(r.server.mainCpuAvg)} | ${fmt(r.server.rssMax)} | ${fmt(r.health.p95, 1)} | ${r.drainMs == null ? 'timeout' : `${(r.drainMs / 1000).toFixed(1)}s`} | ${fmt(r.harness.cpuSumAvg)} | ${r.verdict.level} |`,
    );
  }
}

async function spawnServer(cfg) {
  if (PROTECTED_PORTS.has(cfg.port)) throw new Error(`refusing to use protected port ${cfg.port}`);
  const busy = await fetch(`http://127.0.0.1:${cfg.port}/health`).then(() => true, () => false);
  if (busy) throw new Error(`port ${cfg.port} already in use`);
  const dbFiles = ['', '-wal', '-shm', '-journal'].map((s) => `${cfg.db}${s}`);
  for (const f of dbFiles) rmSync(f, { force: true });

  const env = {
    ...process.env,
    PORT: String(cfg.port),
    DATABASE_URL: `file:${cfg.db}`,
    CORS_ORIGIN: '*',
    COMPACT_EVERY_N_UPDATES: String(cfg.compactEvery),
    JOIN_CODE_LENGTH: '6',
    RATE_LIMIT_CREATE_MAX: '100000',
    RATE_LIMIT_LOOKUP_MAX: '100000',
    RATE_LIMIT_WS_MAX: '100000',
  };
  await execFileP(join(SERVER_DIR, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], { cwd: SERVER_DIR, env });
  const log = openSync(cfg.serverLog, 'w');
  const nodeArgs = cfg.serverNodeArgs ? cfg.serverNodeArgs.split(/\s+/).filter(Boolean) : [];
  const child = spawn(process.execPath, [...nodeArgs, 'dist/main.js'], {
    cwd: SERVER_DIR,
    env,
    stdio: ['ignore', log, log],
  });
  closeSync(log);
  let stopping = false;
  let crash = null;
  const exited = new Promise((r) =>
    child.once('exit', (code, signal) => {
      if (!stopping) {
        crash = { code, signal, at: new Date().toISOString() };
        console.error(`\n!!! server exited unexpectedly (code ${code}, signal ${signal}); log tail:`);
        try {
          console.error(readFileSync(cfg.serverLog, 'utf8').split('\n').slice(-40).join('\n'));
        } catch {
          /* no log */
        }
      }
      r();
    }),
  );

  const t0 = now();
  for (;;) {
    if (child.exitCode != null) throw new Error(`server exited early, see ${cfg.serverLog}`);
    const ok = await fetch(`${cfg.base}/health`).then((r) => r.ok, () => false);
    if (ok) break;
    if (now() - t0 > 30_000) throw new Error('server did not become healthy');
    await sleep(200);
  }
  console.log(`spawned server pid ${child.pid} on :${cfg.port} (db ${cfg.db}, log ${cfg.serverLog})`);

  return {
    pid: child.pid,
    crash: () => crash,
    async stop() {
      stopping = true;
      if (child.exitCode == null && child.signalCode == null) {
        child.kill('SIGTERM');
        const timedOut = await Promise.race([exited.then(() => false), sleep(20_000).then(() => true)]);
        if (timedOut) child.kill('SIGKILL');
      }
      for (const f of [...dbFiles, cfg.serverLog]) rmSync(f, { force: true });
      console.log(`stopped server pid ${child.pid}; removed ${cfg.db}* and ${cfg.serverLog}`);
    },
  };
}

async function runCoordinator(cfg) {
  const port = Number(new URL(cfg.base).port || 80);
  if (PROTECTED_PORTS.has(port)) throw new Error(`refusing to load protected port ${port}`);
  if (cfg.db) {
    const { DatabaseSync } = await import('node:sqlite');
    globalThis.__DatabaseSync = DatabaseSync;
  }

  const server = cfg.spawnServer ? await spawnServer(cfg) : null;
  const serverPid = server?.pid ?? (cfg.serverPid || (await findListenerPid(port)));
  if (!serverPid) console.warn('server pid unknown: CPU/RSS will not be sampled');

  const workerArgs = cfg.workerNodeArgs ? cfg.workerNodeArgs.split(/\s+/).filter(Boolean) : [];
  const workers = Array.from({ length: cfg.workers }, (_, i) => new WorkerHandle(i, workerArgs));
  const cleanup = async () => {
    for (const w of workers) {
      try {
        await w.request('leave', {}, 10_000);
        await w.request('exit', {}, 5_000);
      } catch {
        w.child.kill('SIGKILL');
      }
    }
    await server?.stop();
  };
  let interrupted = false;
  process.on('SIGINT', () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    console.log('\ninterrupted, cleaning up...');
    cleanup().finally(() => process.exit(130));
  });

  console.log(
    `target ${cfg.base} (pid ${serverPid || '?'}), ${cfg.workers} workers, rate ${cfg.rate}/s/editor, ` +
      `awareness every ${cfg.awarenessMs}ms, ${cfg.durationMs / 1000}s per step, steps ${cfg.steps.map((s) => (s.sessions === 1 ? s.perSession : `${s.sessions}x${s.perSession}`)).join(',')}`,
  );

  const results = [];
  let gid = 1;
  try {
    for (const step of cfg.steps) {
      const { result, nextGid } = await runStep(cfg, workers, step, gid, serverPid, server);
      gid = nextGid;
      results.push(result);
      if (cfg.out) await writeFile(cfg.out, JSON.stringify({ cfg, results }, null, 2));
      if (result.verdict.level === 'broken' && !cfg.continueOnBroken) {
        console.log('step is broken; stopping ramp');
        break;
      }
      await sleep(3000);
    }
  } finally {
    printTable(results);
    await cleanup();
  }
}

const cfg = parseConfig(process.argv.slice(2));
if (cfg.worker) {
  runWorker();
} else {
  runCoordinator(cfg).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
