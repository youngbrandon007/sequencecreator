import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { randomId } from './ids'
import { splitPeople, uniqueNames } from './people'

export type SessionInfo = {
  code: string
  viewCode: string
  title: string | null
  createdAt: string
  lastActiveAt: string
}

/** Stage-display lookup — never includes the edit join code. */
export type ViewSessionInfo = {
  viewCode: string
  title: string | null
  createdAt: string
  lastActiveAt: string
}

export type EntrySnapshot = {
  id: string
  event: string
  eventId: string  // Links to event in events list; if empty, falls back to 'event' string
  people: string[]
  percentage: string
}

export type ShowSlotSnapshot = {
  id: string
  entryId: string
  /**
   * When true, this slot runs at the same time as the previous show slot
   * (and any earlier slots already joined to that beat).
   */
  withPrevious: boolean
}

const SCHEMA_VERSION = 2
const FETCH_TIMEOUT_MS = 10_000

export type SessionFetchErrorKind = 'not-found' | 'invalid' | 'network' | 'server'

export class SessionFetchError extends Error {
  readonly kind: SessionFetchErrorKind
  readonly status?: number

  constructor(message: string, kind: SessionFetchErrorKind, status?: number) {
    super(message)
    this.name = 'SessionFetchError'
    this.kind = kind
    this.status = status
  }
}

async function readErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string | string[] }
    if (Array.isArray(body?.message)) return body.message[0] ?? ''
    if (typeof body?.message === 'string') return body.message
  } catch {
    /* non-JSON error body */
  }
  return ''
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

// The page and the API share one address by default: the Vite dev server and the
// public server both forward /api and /yjs to the backend. Same-origin also keeps
// https pages on wss, which a phone needs outside the home network.
export function apiBase(): string {
  const override = import.meta.env?.VITE_API_BASE?.trim()
  return override ? stripTrailingSlash(override) : ''
}

export function wsBase(): string {
  const override = import.meta.env?.VITE_WS_BASE?.trim()
  if (override) return stripTrailingSlash(override)
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${location.host}/yjs`
}

async function fetchWithTimeout(input: string, init?: RequestInit): Promise<Response> {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return fetch(input, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export async function createSession(title?: string): Promise<SessionInfo> {
  let res: Response
  try {
    res = await fetchWithTimeout(`${apiBase()}/api/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(title ? { title } : {}),
    })
  } catch {
    throw new SessionFetchError(
      'Could not reach the server. Check your connection and try again.',
      'network',
    )
  }
  if (!res.ok) {
    const message =
      res.status === 429
        ? 'Too many requests. Wait a moment and try again.'
        : (await readErrorMessage(res)) || 'Failed to create session.'
    throw new SessionFetchError(
      message,
      res.status === 400 ? 'invalid' : res.status === 404 ? 'not-found' : 'server',
      res.status,
    )
  }
  return res.json()
}

async function fetchSessionResource<T>(
  path: string,
  notFoundMessage: string,
  invalidMessage: string,
): Promise<T> {
  let res: Response
  try {
    res = await fetchWithTimeout(`${apiBase()}${path}`)
  } catch {
    throw new SessionFetchError(
      'Could not reach the server. Check your connection and try again.',
      'network',
    )
  }
  if (res.status === 404) {
    throw new SessionFetchError(notFoundMessage, 'not-found', 404)
  }
  if (res.status === 400) {
    const message = (await readErrorMessage(res)) || invalidMessage
    throw new SessionFetchError(message, 'invalid', 400)
  }
  if (!res.ok) {
    const message =
      res.status === 429
        ? 'Too many requests. Wait a moment and try again.'
        : 'Could not reach the server. Check your connection and try again.'
    throw new SessionFetchError(message, 'server', res.status)
  }
  return res.json() as Promise<T>
}

export async function fetchSession(code: string): Promise<SessionInfo> {
  return fetchSessionResource<SessionInfo>(
    `/api/sessions/${encodeURIComponent(code)}`,
    `Session ${code} not found.`,
    `Invalid session code "${code}".`,
  )
}

export async function updateSessionTitle(
  code: string,
  title: string | null,
): Promise<SessionInfo> {
  let res: Response
  try {
    res = await fetchWithTimeout(`${apiBase()}/api/sessions/${encodeURIComponent(code)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: title ?? '' }),
    })
  } catch {
    throw new SessionFetchError(
      'Could not reach the server. Check your connection and try again.',
      'network',
    )
  }
  if (res.status === 404) {
    throw new SessionFetchError(`Session ${code} not found.`, 'not-found', 404)
  }
  if (res.status === 400) {
    const message = (await readErrorMessage(res)) || 'Invalid workspace name.'
    throw new SessionFetchError(message, 'invalid', 400)
  }
  if (!res.ok) {
    const message =
      res.status === 429
        ? 'Too many requests. Wait a moment and try again.'
        : 'Could not update the workspace name.'
    throw new SessionFetchError(message, 'server', res.status)
  }
  return res.json()
}

export async function fetchViewSession(viewCode: string): Promise<ViewSessionInfo> {
  return fetchSessionResource<ViewSessionInfo>(
    `/api/view/${encodeURIComponent(viewCode)}`,
    `Display ${viewCode} not found.`,
    `Invalid display code "${viewCode}".`,
  )
}

export type PersonSnapshot = {
  id: string
  name: string
}

export type EventSnapshot = {
  id: string
  name: string
}

export type LiveSession = {
  doc: Y.Doc
  provider: WebsocketProvider
  entries: Y.Array<Y.Map<unknown>>
  show: Y.Array<Y.Map<unknown>>
  people: Y.Array<Y.Map<unknown>>
  events: Y.Array<Y.Map<unknown>>
  meta: Y.Map<unknown>
  destroy: () => void
}

export function connectLiveSession(code: string): LiveSession {
  const doc = new Y.Doc()
  const meta = doc.getMap('meta')
  const entries = doc.getArray<Y.Map<unknown>>('entries')
  const show = doc.getArray<Y.Map<unknown>>('show')
  const people = doc.getArray<Y.Map<unknown>>('people')
  const events = doc.getArray<Y.Map<unknown>>('events')
  const provider = new WebsocketProvider(wsBase(), code, doc)

  doc.transact(() => {
    if (!meta.has('schemaVersion')) {
      meta.set('schemaVersion', SCHEMA_VERSION)
    }
  })

  return {
    doc,
    provider,
    entries,
    show,
    people,
    events,
    meta,
    destroy: () => {
      provider.destroy()
      doc.destroy()
    },
  }
}

/** Case/whitespace-insensitive key for comparing person and event names. */
export function nameKey(name: string): string {
  return name.trim().toLowerCase()
}

function idOf(map: Y.Map<unknown>): string {
  return String(map.get('id') ?? '')
}

function indexOfId(arr: Y.Array<Y.Map<unknown>>, id: string): number {
  if (!id) return -1
  return arr.toArray().findIndex((m) => idOf(m) === id)
}

export function findMapById(
  arr: Y.Array<Y.Map<unknown>>,
  id: string,
): Y.Map<unknown> | null {
  const index = indexOfId(arr, id)
  return index === -1 ? null : arr.get(index)
}

function deleteById(arr: Y.Array<Y.Map<unknown>>, id: string): void {
  const index = indexOfId(arr, id)
  if (index !== -1) arr.delete(index, 1)
}

export function readEntry(map: Y.Map<unknown>): EntrySnapshot {
  const peopleArr = map.get('people')
  let people: string[] = []
  if (peopleArr instanceof Y.Array) {
    people = peopleArr.toArray().map(String)
  } else if (typeof peopleArr === 'string') {
    people = splitPeople(peopleArr)
  }
  return {
    id: idOf(map),
    event: String(map.get('event') ?? ''),
    eventId: String(map.get('eventId') ?? ''),
    people,
    percentage: String(map.get('percentage') ?? ''),
  }
}

export function readShowSlot(map: Y.Map<unknown>): ShowSlotSnapshot {
  return {
    id: idOf(map),
    entryId: String(map.get('entryId') ?? ''),
    withPrevious: map.get('withPrevious') === true,
  }
}

export function createShowSlotMap(
  entryId: string,
  opts?: { id?: string; withPrevious?: boolean },
): Y.Map<unknown> {
  const map = new Y.Map<unknown>()
  map.set('id', opts?.id ?? randomId())
  map.set('entryId', entryId)
  map.set('withPrevious', opts?.withPrevious === true)
  return map
}

export function setSlotWithPrevious(map: Y.Map<unknown>, withPrevious: boolean): void {
  map.set('withPrevious', withPrevious)
}

export function createEntryMap(
  partial?: Partial<EntrySnapshot>,
): Y.Map<unknown> {
  const map = new Y.Map<unknown>()
  map.set('id', partial?.id ?? randomId())
  map.set('event', partial?.event ?? '')
  map.set('eventId', partial?.eventId ?? '')
  map.set('percentage', partial?.percentage ?? '')
  const people = new Y.Array<string>()
  people.push(partial?.people ?? [])
  map.set('people', people)
  return map
}

export function setEntryPeople(map: Y.Map<unknown>, people: string[]): void {
  let arr = map.get('people')
  if (!(arr instanceof Y.Array)) {
    arr = new Y.Array<string>()
    map.set('people', arr)
  }
  const yarr = arr as Y.Array<string>
  yarr.delete(0, yarr.length)
  if (people.length) yarr.push(people)
}

function setEntryEvent(map: Y.Map<unknown>, event: EventSnapshot | null): void {
  map.set('event', event?.name ?? '')
  map.set('eventId', event?.id ?? '')
}

/** Delete an entry and any show slots that reference it. */
export function removeEntry(session: LiveSession, id: string): void {
  session.doc.transact(() => {
    deleteById(session.entries, id)
    for (let i = session.show.length - 1; i >= 0; i--) {
      if (readShowSlot(session.show.get(i)).entryId === id) session.show.delete(i, 1)
    }
  })
}

export function entryTitle(entry: EntrySnapshot, eventName?: string): string {
  const people = entry.people.join(', ')
  const event = (eventName ?? entry.event).trim() || 'act'
  return people ? `${event} — ${people}` : event
}

export function rosterFromEntries(entries: EntrySnapshot[]): string[] {
  return uniqueNames(entries.flatMap((e) => e.people)).sort((a, b) =>
    a.localeCompare(b),
  )
}

export type LineupItem = {
  slotId: string
  entry: EntrySnapshot
  withPrevious: boolean
}

/** One moment in the show — one or more acts running at the same time. */
export type LineupBeat = {
  items: LineupItem[]
}

/** Show order resolved to entries; slots whose entry no longer exists are skipped. */
export function readLineup(session: LiveSession): LineupItem[] {
  const byId = new Map<string, EntrySnapshot>()
  for (const map of session.entries.toArray()) {
    const entry = readEntry(map)
    byId.set(entry.id, entry)
  }
  const out: LineupItem[] = []
  for (const map of session.show.toArray()) {
    const slot = readShowSlot(map)
    const entry = byId.get(slot.entryId)
    if (entry) {
      out.push({
        slotId: slot.id,
        entry,
        withPrevious: slot.withPrevious,
      })
    }
  }
  return out
}

/** Group consecutive `withPrevious` slots into simultaneous beats. */
export function groupLineupIntoBeats(lineup: LineupItem[]): LineupBeat[] {
  const beats: LineupBeat[] = []
  for (const item of lineup) {
    if (item.withPrevious && beats.length > 0) {
      beats[beats.length - 1]!.items.push(item)
    } else {
      beats.push({ items: [item] })
    }
  }
  return beats
}

export function readLineupBeats(session: LiveSession): LineupBeat[] {
  return groupLineupIntoBeats(readLineup(session))
}

/** Live position clamped to the current lineup length. */
export function readLivePosition(meta: Y.Map<unknown>, length: number): number {
  const raw = meta.get('livePosition')
  const pos = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : 0
  return Math.max(0, Math.min(pos, length - 1))
}

// People helpers
export function readPerson(map: Y.Map<unknown>): PersonSnapshot {
  return {
    id: idOf(map),
    name: String(map.get('name') ?? ''),
  }
}

export function createPersonMap(
  partial?: Partial<PersonSnapshot>,
): Y.Map<unknown> {
  const map = new Y.Map<unknown>()
  map.set('id', partial?.id ?? randomId())
  map.set('name', partial?.name ?? '')
  return map
}

/** Return the existing person's name (matched case-insensitively) or add a new one. */
export function getOrCreatePerson(session: LiveSession, name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return ''
  const key = nameKey(trimmed)
  for (const map of session.people.toArray()) {
    const existing = readPerson(map).name
    if (nameKey(existing) === key) return existing
  }
  session.doc.transact(() => {
    session.people.push([createPersonMap({ name: trimmed })])
  })
  return trimmed
}

/** Number of entries each person (by nameKey) appears in. */
export function personUsage(session: LiveSession): Map<string, number> {
  const counts = new Map<string, number>()
  for (const map of session.entries.toArray()) {
    for (const person of new Set(readEntry(map).people.map(nameKey))) {
      counts.set(person, (counts.get(person) ?? 0) + 1)
    }
  }
  return counts
}

function replacePersonInEntries(
  session: LiveSession,
  from: string,
  to: string | null,
): void {
  const key = nameKey(from)
  if (!key) return
  for (const map of session.entries.toArray()) {
    const people = readEntry(map).people
    if (!people.some((p) => nameKey(p) === key)) continue
    const next = people.flatMap((p) => (nameKey(p) === key ? (to ? [to] : []) : [p]))
    setEntryPeople(map, uniqueNames(next))
  }
}

/** Rename a person everywhere; renaming onto an existing name merges the two. */
export function renamePerson(session: LiveSession, id: string, nextName: string): void {
  const name = nextName.trim()
  const map = findMapById(session.people, id)
  if (!name || !map) return
  const oldName = readPerson(map).name
  if (oldName === name) return
  const other = session.people
    .toArray()
    .map(readPerson)
    .find((p) => p.id !== id && nameKey(p.name) === nameKey(name))
  session.doc.transact(() => {
    if (other) deleteById(session.people, id)
    else map.set('name', name)
    replacePersonInEntries(session, oldName, other?.name ?? name)
  })
}

/** Remove a person from the list and from every entry. */
export function removePerson(session: LiveSession, id: string): void {
  const map = findMapById(session.people, id)
  if (!map) return
  const name = readPerson(map).name
  session.doc.transact(() => {
    deleteById(session.people, id)
    replacePersonInEntries(session, name, null)
  })
}

// Event helpers
export function readEvent(map: Y.Map<unknown>): EventSnapshot {
  return {
    id: idOf(map),
    name: String(map.get('name') ?? ''),
  }
}

export function createEventMap(
  partial?: Partial<EventSnapshot>,
): Y.Map<unknown> {
  const map = new Y.Map<unknown>()
  map.set('id', partial?.id ?? randomId())
  map.set('name', partial?.name ?? '')
  return map
}

// Default event types
export const DEFAULT_EVENT_TYPES = [
  'Singles',
  'Pairs',
  'DD3',
  'DD4',
  'Group Routine',
  'Traveler',
]

/** Return the existing event (matched case-insensitively) or add a new one. */
export function getOrCreateEvent(
  session: LiveSession,
  name: string,
): EventSnapshot | null {
  const trimmed = name.trim()
  if (!trimmed) return null
  const key = nameKey(trimmed)
  for (const map of session.events.toArray()) {
    const event = readEvent(map)
    if (nameKey(event.name) === key) return event
  }
  const event = { id: randomId(), name: trimmed }
  session.doc.transact(() => {
    session.events.push([createEventMap(event)])
  })
  return event
}

export type EventLookup = {
  /** Event an entry belongs to: by eventId, then by legacy event name. */
  resolve: (entry: EntrySnapshot) => EventSnapshot | null
  /** Display name for an entry's event. */
  name: (entry: EntrySnapshot) => string
}

export function eventLookup(events: Y.Array<Y.Map<unknown>>): EventLookup {
  const byId = new Map<string, EventSnapshot>()
  const byName = new Map<string, EventSnapshot>()
  for (const map of events.toArray()) {
    const event = readEvent(map)
    if (event.id) byId.set(event.id, event)
    const key = nameKey(event.name)
    if (key && !byName.has(key)) byName.set(key, event)
  }
  const resolve = (entry: EntrySnapshot) =>
    (entry.eventId ? byId.get(entry.eventId) : undefined) ??
    byName.get(nameKey(entry.event)) ??
    null
  return {
    resolve,
    name: (entry) => resolve(entry)?.name ?? entry.event.trim(),
  }
}

export function getEntryEventName(
  entry: EntrySnapshot,
  eventsArray: Y.Array<Y.Map<unknown>>,
): string {
  return eventLookup(eventsArray).name(entry)
}

/** Number of entries linked to each event id. */
export function eventUsage(session: LiveSession): Map<string, number> {
  const lookup = eventLookup(session.events)
  const counts = new Map<string, number>()
  for (const map of session.entries.toArray()) {
    const id = lookup.resolve(readEntry(map))?.id
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

function entryMapsForEvent(session: LiveSession, eventId: string): Y.Map<unknown>[] {
  const lookup = eventLookup(session.events)
  return session.entries
    .toArray()
    .filter((map) => lookup.resolve(readEntry(map))?.id === eventId)
}

/** Point the given entries at an event (or clear it), creating the event if needed. */
export function setEntriesEvent(
  session: LiveSession,
  entryIds: string[],
  eventName: string,
): void {
  session.doc.transact(() => {
    const event = getOrCreateEvent(session, eventName)
    for (const id of entryIds) {
      const map = findMapById(session.entries, id)
      if (map) setEntryEvent(map, event)
    }
  })
}

/** Rename an event everywhere; renaming onto an existing name merges the two. */
export function renameEvent(session: LiveSession, id: string, nextName: string): void {
  const name = nextName.trim()
  const map = findMapById(session.events, id)
  if (!name || !map) return
  const linked = entryMapsForEvent(session, id)
  const other = session.events
    .toArray()
    .map(readEvent)
    .find((e) => e.id !== id && nameKey(e.name) === nameKey(name))
  session.doc.transact(() => {
    if (other) {
      deleteById(session.events, id)
    } else {
      map.set('name', name)
    }
    for (const entry of linked) setEntryEvent(entry, other ?? { id, name })
  })
}

/** Remove an event and unlink every entry that used it. */
export function removeEvent(session: LiveSession, id: string): void {
  const linked = entryMapsForEvent(session, id)
  session.doc.transact(() => {
    deleteById(session.events, id)
    for (const entry of linked) setEntryEvent(entry, null)
  })
}

/** Remove every event that no entry uses. */
export function removeUnusedEvents(session: LiveSession): void {
  const used = eventUsage(session)
  session.doc.transact(() => {
    for (let i = session.events.length - 1; i >= 0; i--) {
      if (!used.has(idOf(session.events.get(i)))) session.events.delete(i, 1)
    }
  })
}
