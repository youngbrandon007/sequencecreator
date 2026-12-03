import * as Y from 'yjs'
import { randomId } from './ids'
import {
  createEntryMap,
  createEventMap,
  createPersonMap,
  createShowSlotMap,
  eventLookup,
  getOrCreateEvent,
  getOrCreatePerson,
  readEntry,
  readEvent,
  readLineup,
  readLineupBeats,
  readLivePosition,
  readPerson,
  type LiveSession,
} from './session'
import type { ActRow, SessionBackup } from './transfer'

function clear(arr: Y.Array<Y.Map<unknown>>) {
  if (arr.length) arr.delete(0, arr.length)
}

function actKey(event: string, people: string[]): string {
  return [event.trim().toLowerCase(), people.map((p) => p.trim().toLowerCase()).join('\0')].join('|')
}

function countLabel(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

export function importPeople(session: LiveSession, names: string[]): string {
  let added = 0
  let skipped = 0
  session.doc.transact(() => {
    for (const name of names) {
      const before = session.people.length
      if (!getOrCreatePerson(session, name)) continue
      if (session.people.length > before) added++
      else skipped++
    }
  })
  if (!added) return 'Everyone in that list is already here.'
  const extra = skipped ? ` Skipped ${countLabel(skipped, 'person', 'people')} already in the list.` : ''
  return `Added ${countLabel(added, 'person', 'people')}.${extra}`
}

export function importEvents(session: LiveSession, names: string[]): string {
  let added = 0
  let skipped = 0
  session.doc.transact(() => {
    for (const name of names) {
      const before = session.events.length
      if (!getOrCreateEvent(session, name)) continue
      if (session.events.length > before) added++
      else skipped++
    }
  })
  if (!added) return 'Every event in that list is already here.'
  const extra = skipped ? ` Skipped ${countLabel(skipped, 'event', 'events')} already in the list.` : ''
  return `Added ${countLabel(added, 'event', 'events')}.${extra}`
}

export function importEntries(session: LiveSession, acts: ActRow[]): string {
  let added = 0
  let skipped = 0
  session.doc.transact(() => {
    const lookup = eventLookup(session.events)
    const keys = new Set(
      session.entries.toArray().map((map) => {
        const entry = readEntry(map)
        return actKey(lookup.name(entry), entry.people)
      }),
    )
    for (const act of acts) {
      const key = actKey(act.event, act.people)
      if (keys.has(key)) {
        skipped++
        continue
      }
      const event = getOrCreateEvent(session, act.event)
      const people = act.people.map((name) => getOrCreatePerson(session, name)).filter(Boolean)
      session.entries.push([
        createEntryMap({
          event: event?.name ?? act.event,
          eventId: event?.id ?? '',
          people,
          percentage: act.percentage,
        }),
      ])
      keys.add(key)
      added++
    }
  })
  if (!added) return 'Every act in that list is already here.'
  const extra = skipped ? ` Skipped ${countLabel(skipped, 'act', 'acts')} already in the list.` : ''
  return `Added ${countLabel(added, 'act', 'acts')}.${extra}`
}

/** Replaces the lineup. An act that is not already in the session is created. */
export function importShow(session: LiveSession, acts: ActRow[]): string {
  let created = 0
  session.doc.transact(() => {
    const lookup = eventLookup(session.events)
    const available = new Map<string, string[]>()
    for (const map of session.entries.toArray()) {
      const entry = readEntry(map)
      const key = actKey(lookup.name(entry), entry.people)
      const list = available.get(key) ?? []
      list.push(entry.id)
      available.set(key, list)
    }
    const entryIds: string[] = []
    for (const act of acts) {
      const key = actKey(act.event, act.people)
      const existing = available.get(key)?.shift()
      if (existing) {
        entryIds.push(existing)
        continue
      }
      const event = getOrCreateEvent(session, act.event)
      const people = act.people.map((name) => getOrCreatePerson(session, name)).filter(Boolean)
      const id = randomId()
      session.entries.push([
        createEntryMap({
          id,
          event: event?.name ?? act.event,
          eventId: event?.id ?? '',
          people,
        }),
      ])
      entryIds.push(id)
      created++
    }
    clear(session.show)
    for (let i = 0; i < entryIds.length; i++) {
      const withPrevious = i > 0 && acts[i]?.withPrevious === true
      session.show.push([
        createShowSlotMap(entryIds[i]!, { withPrevious }),
      ])
    }
  })
  const createdNote = created ? ` Created ${countLabel(created, 'new act', 'new acts')}.` : ''
  const beats = acts.reduce((n, act, i) => n + (i > 0 && act.withPrevious ? 0 : 1), 0)
  return `Show order is now ${countLabel(beats, 'spot', 'spots')} (${countLabel(acts.length, 'act', 'acts')}).${createdNote}`
}

export function readBackup(session: LiveSession): SessionBackup {
  const lineup = readLineup(session)
  const beatCount = readLineupBeats(session).length
  return {
    version: 1,
    people: session.people.toArray().map(readPerson),
    events: session.events.toArray().map(readEvent),
    entries: session.entries.toArray().map(readEntry),
    show: lineup.map((item) => ({
      id: item.slotId,
      entryId: item.entry.id,
      withPrevious: item.withPrevious,
    })),
    livePosition: readLivePosition(session.meta, beatCount),
  }
}

export function restoreBackup(session: LiveSession, backup: SessionBackup): void {
  session.doc.transact(() => {
    clear(session.people)
    clear(session.events)
    clear(session.entries)
    clear(session.show)
    for (const person of backup.people) {
      session.people.push([createPersonMap({ id: person.id || randomId(), name: person.name })])
    }
    for (const event of backup.events) {
      session.events.push([createEventMap({ id: event.id || randomId(), name: event.name })])
    }
    const entryIds = new Map<string, string>()
    for (const entry of backup.entries) {
      const id = entry.id || randomId()
      entryIds.set(entry.id, id)
      session.entries.push([
        createEntryMap({
          id,
          event: entry.event,
          eventId: entry.eventId,
          people: entry.people,
          percentage: entry.percentage,
        }),
      ])
    }
    for (const slot of backup.show) {
      const map = new Y.Map<unknown>()
      map.set('id', slot.id || randomId())
      map.set('entryId', entryIds.get(slot.entryId) ?? slot.entryId)
      map.set('withPrevious', slot.withPrevious === true)
      session.show.push([map])
    }
    session.meta.set('livePosition', backup.livePosition)
  })
}
