export type ShowAct = {
  id: string
  title: string
  event: string
  people: string[]
}

export type DistanceHit = {
  index: number
  nextIndex: number
  /** Number of entries between the two appearances (nextIndex - index - 1). */
  entriesBetween: number
}

export type DistanceMap = Record<string, DistanceHit[]>

/** A flattened conflict item with the name (person or event) attached */
export type Conflict = {
  name: string
  index: number
  nextIndex: number
  entriesBetween: number
}

/** Severity level based on how close entries are */
export type Severity = 'critical' | 'warning' | 'ok'

export function getSeverity(entriesBetween: number): Severity {
  if (entriesBetween <= 1) return 'critical'
  if (entriesBetween <= 3) return 'warning'
  return 'ok'
}

type Appearances = Map<string, { name: string; indexes: number[] }>

function record(map: Appearances, rawName: string, index: number): void {
  const name = rawName.trim()
  if (!name) return
  const key = name.toLowerCase()
  let item = map.get(key)
  if (!item) {
    item = { name, indexes: [] }
    map.set(key, item)
  }
  if (item.indexes[item.indexes.length - 1] !== index) item.indexes.push(index)
}

/** Distances between consecutive appearances of each person/event (names compared case-insensitively). */
export function analyzeShow(acts: ShowAct[]): {
  byPerson: DistanceMap
  byEvent: DistanceMap
} {
  const people: Appearances = new Map()
  const events: Appearances = new Map()

  acts.forEach((act, index) => {
    record(events, act.event, index)
    for (const person of act.people) record(people, person, index)
  })

  return { byPerson: toDistanceMap(people), byEvent: toDistanceMap(events) }
}

function toDistanceMap(appearances: Appearances): DistanceMap {
  const out: DistanceMap = {}
  for (const { name, indexes } of appearances.values()) {
    const hits = pairsFromIndexes(indexes)
    if (hits.length) out[name] = hits
  }
  return out
}

function pairsFromIndexes(indexes: number[]): DistanceHit[] {
  const hits: DistanceHit[] = []
  for (let i = 0; i < indexes.length - 1; i++) {
    const index = indexes[i]!
    const nextIndex = indexes[i + 1]!
    hits.push({ index, nextIndex, entriesBetween: nextIndex - index - 1 })
  }
  return hits
}

/**
 * Flatten a DistanceMap into a sorted list of conflicts.
 * Sorted by entriesBetween ascending (closest conflicts first).
 */
export function flattenAndSort(map: DistanceMap): Conflict[] {
  const conflicts: Conflict[] = []
  for (const [name, hits] of Object.entries(map)) {
    for (const hit of hits) {
      conflicts.push({ name, ...hit })
    }
  }
  return conflicts.sort(
    (a, b) => a.entriesBetween - b.entriesBetween || a.index - b.index,
  )
}
