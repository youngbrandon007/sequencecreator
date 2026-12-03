export type ShowAct = {
  id: string
  title: string
  event: string
  people: string[]
}

/**
 * Collapse simultaneous acts into one analysis row so people sharing a beat
 * are not treated as back-to-back, and rest gaps use show time (beats).
 */
export function mergeConcurrentActs(actsPerBeat: ShowAct[][]): ShowAct[] {
  return actsPerBeat.map((acts, index) => {
    if (acts.length === 1) return acts[0]!
    const people: string[] = []
    const seenPeople = new Set<string>()
    const events: string[] = []
    const seenEvents = new Set<string>()
    for (const act of acts) {
      for (const person of act.people) {
        const key = person.trim().toLowerCase()
        if (!key || seenPeople.has(key)) continue
        seenPeople.add(key)
        people.push(person.trim())
      }
      const event = act.event.trim()
      if (!event) continue
      const eventKey = event.toLowerCase()
      if (seenEvents.has(eventKey)) continue
      seenEvents.add(eventKey)
      events.push(event)
    }
    return {
      id: acts.map((a) => a.id).join('+') || `beat-${index}`,
      title: acts.map((a) => a.title).filter(Boolean).join(' + '),
      event: events.join(' + '),
      people,
    }
  })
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

export type PlacementSuggestion = {
  /** 0-based insert index into the current show (or into the show-without-self for moves). */
  index: number
  /** 1-based spot number after insertion (for display). */
  spot: number
}

export type SwapSuggestion = {
  /** 0-based index of the other act to swap with. */
  withIndex: number
  /** 1-based spot number of that act. */
  spot: number
}

export type FixSuggestion =
  | ({ kind: 'move' } & PlacementSuggestion)
  | ({ kind: 'swap' } & SwapSuggestion)

function personKeys(act: ShowAct): string[] {
  const seen = new Set<string>()
  const keys: string[] = []
  for (const raw of act.people) {
    const key = raw.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    keys.push(key)
  }
  return keys
}

function appearanceIndexes(
  acts: ShowAct[],
  kind: 'person' | 'event',
  key: string,
): number[] {
  const indexes: number[] = []
  for (let i = 0; i < acts.length; i++) {
    const act = acts[i]!
    if (kind === 'event') {
      if (act.event.trim().toLowerCase() === key) indexes.push(i)
    } else if (act.people.some((p) => p.trim().toLowerCase() === key)) {
      indexes.push(i)
    }
  }
  return indexes
}

/**
 * Tightest gap from the act at `index` to another appearance of its people
 * or event. Higher is better; Infinity means no repeats.
 */
export function localSpacing(acts: ShowAct[], index: number): number {
  const act = acts[index]
  if (!act) return Number.POSITIVE_INFINITY
  const gaps: number[] = []

  for (const key of personKeys(act)) {
    const indexes = appearanceIndexes(acts, 'person', key)
    const at = indexes.indexOf(index)
    if (at > 0) gaps.push(indexes[at]! - indexes[at - 1]! - 1)
    if (at >= 0 && at < indexes.length - 1) {
      gaps.push(indexes[at + 1]! - indexes[at]! - 1)
    }
  }

  const eventKey = act.event.trim().toLowerCase()
  if (eventKey) {
    const indexes = appearanceIndexes(acts, 'event', eventKey)
    const at = indexes.indexOf(index)
    if (at > 0) gaps.push(indexes[at]! - indexes[at - 1]! - 1)
    if (at >= 0 && at < indexes.length - 1) {
      gaps.push(indexes[at + 1]! - indexes[at]! - 1)
    }
  }

  if (!gaps.length) return Number.POSITIVE_INFINITY
  return Math.min(...gaps)
}

type RepeatStats = { adjacent: number; near: number; warning: number }

function repeatStats(acts: ShowAct[]): RepeatStats {
  const { byPerson, byEvent } = analyzeShow(acts)
  let adjacent = 0
  let near = 0
  let warning = 0
  for (const hits of [...Object.values(byPerson), ...Object.values(byEvent)]) {
    for (const { entriesBetween } of hits) {
      if (entriesBetween <= 0) adjacent++
      else if (entriesBetween === 1) near++
      else if (entriesBetween <= 3) warning++
    }
  }
  return { adjacent, near, warning }
}

/**
 * Cost of a consecutive repeat. People weigh a bit more than events;
 * back-to-back (0) and nearly adjacent (1) dominate.
 */
function pairCost(entriesBetween: number, kind: 'person' | 'event'): number {
  const weight = kind === 'person' ? 1.25 : 1
  if (entriesBetween <= 0) return 1000 * weight
  if (entriesBetween === 1) return 450 * weight
  if (entriesBetween === 2) return 90 * weight
  if (entriesBetween === 3) return 35 * weight
  return (8 * weight) / entriesBetween
}

/** Lower is better. Used by Analysis and as a soft tie-break. */
export function spacingPenalty(acts: ShowAct[]): number {
  const { byPerson, byEvent } = analyzeShow(acts)
  let penalty = 0
  for (const hits of Object.values(byPerson)) {
    for (const { entriesBetween } of hits) penalty += pairCost(entriesBetween, 'person')
  }
  for (const hits of Object.values(byEvent)) {
    for (const { entriesBetween } of hits) penalty += pairCost(entriesBetween, 'event')
  }
  return penalty
}

/** True when this act sits on either side of a critical (≤1 between) repeat. */
export function inTightConflict(acts: ShowAct[], index: number): boolean {
  return localSpacing(acts, index) <= 1
}

function lineupWithInsert(
  acts: ShowAct[],
  candidate: ShowAct,
  index: number,
): ShowAct[] {
  return [...acts.slice(0, index), candidate, ...acts.slice(index)]
}

function lineupWithMove(
  acts: ShowAct[],
  fromIndex: number,
  toIndex: number,
): ShowAct[] {
  const without = acts.filter((_, i) => i !== fromIndex)
  return lineupWithInsert(without, acts[fromIndex]!, toIndex)
}

function lineupWithSwap(acts: ShowAct[], a: number, b: number): ShowAct[] {
  const next = acts.slice()
  const tmp = next[a]!
  next[a] = next[b]!
  next[b] = tmp
  return next
}

type CandidateScore = {
  local: number
  adjacent: number
  near: number
  warning: number
  soft: number
}

function scoreLineupForAct(acts: ShowAct[], actIndex: number): CandidateScore {
  const stats = repeatStats(acts)
  return {
    local: localSpacing(acts, actIndex),
    adjacent: stats.adjacent,
    near: stats.near,
    warning: stats.warning,
    soft: spacingPenalty(acts),
  }
}

/**
 * Prefer stronger spacing for the focus act and the show overall.
 * Equal local spacing can still win when global adjacent/near/soft improve
 * (e.g. moving a full-cast Traveler to the closer).
 */
function isBetterScore(next: CandidateScore, current: CandidateScore): boolean {
  if (next.adjacent > current.adjacent) return false
  if (next.local < current.local) return false
  const softOk = next.soft <= current.soft
  const adjBetter = next.adjacent < current.adjacent
  // Reject "local-only" wins that make the rest of the show worse.
  if (!softOk && !adjBetter) return false
  if (next.local > current.local) return true
  if (adjBetter) return true
  if (next.near < current.near) return true
  if (next.warning < current.warning) return true
  return next.soft < current.soft
}

/**
 * True if some act that was not back-to-back before becomes back-to-back after.
 * Blocks "fixes" that only hand the adjacent conflict to someone else (loops).
 */
function createsNewAdjacentVictim(before: ShowAct[], after: ShowAct[]): boolean {
  const prior = new Map<string, number>()
  for (let i = 0; i < before.length; i++) {
    prior.set(before[i]!.id, localSpacing(before, i))
  }
  for (let i = 0; i < after.length; i++) {
    const id = after[i]!.id
    const was = prior.get(id) ?? Number.POSITIVE_INFINITY
    if (was > 0 && localSpacing(after, i) === 0) return true
  }
  return false
}

/**
 * Allow edits that cut total adjacent repeats even if someone new becomes
 * adjacent; otherwise block pure conflict transfers.
 */
function isAllowedEdit(before: ShowAct[], after: ShowAct[]): boolean {
  const prior = repeatStats(before)
  const next = repeatStats(after)
  if (next.adjacent < prior.adjacent) return true
  if (next.adjacent > prior.adjacent) return false
  return !createsNewAdjacentVictim(before, after)
}

function isPreferredScore(
  next: CandidateScore,
  best: CandidateScore | null,
  preferSwap: boolean,
  bestIsSwap: boolean,
): boolean {
  if (!best) return true
  if (next.local !== best.local) return next.local > best.local
  if (next.adjacent !== best.adjacent) return next.adjacent < best.adjacent
  if (next.near !== best.near) return next.near < best.near
  if (next.warning !== best.warning) return next.warning < best.warning
  if (next.soft !== best.soft) return next.soft < best.soft
  // Tie: prefer swap over move.
  if (preferSwap && !bestIsSwap) return true
  return false
}

/**
 * Best insert index for `candidate` vs appending: better local spacing for
 * the new act, without adding back-to-back repeats.
 */
export function suggestInsertPosition(
  acts: ShowAct[],
  candidate: ShowAct,
): PlacementSuggestion | null {
  if (acts.length === 0) return null
  if (!personKeys(candidate).length && !candidate.event.trim()) return null

  const appendActs = lineupWithInsert(acts, candidate, acts.length)
  const appendScore = scoreLineupForAct(appendActs, acts.length)

  let bestIndex = -1
  let bestScore: CandidateScore | null = null

  for (let pos = 0; pos < acts.length; pos++) {
    const nextActs = lineupWithInsert(acts, candidate, pos)
    if (!isAllowedEdit(acts, nextActs)) continue
    const score = scoreLineupForAct(nextActs, pos)
    if (!isBetterScore(score, appendScore)) continue
    if (isPreferredScore(score, bestScore, false, false)) {
      bestScore = score
      bestIndex = pos
    }
  }

  if (bestIndex === -1 || !bestScore) return null
  return { index: bestIndex, spot: bestIndex + 1 }
}

function applyFix(
  acts: ShowAct[],
  fromIndex: number,
  fix: FixSuggestion,
): { acts: ShowAct[]; focusIndex: number } {
  if (fix.kind === 'swap') {
    return {
      acts: lineupWithSwap(acts, fromIndex, fix.withIndex),
      focusIndex: fix.withIndex,
    }
  }
  return {
    acts: lineupWithMove(acts, fromIndex, fix.index),
    focusIndex: fix.index,
  }
}

/** Critical conflict keys this act sits on (for clustering similar suggestions). */
function tightConflictKeys(acts: ShowAct[], index: number): string[] {
  const { byPerson, byEvent } = analyzeShow(acts)
  const keys: string[] = []
  for (const [name, hits] of Object.entries(byPerson)) {
    for (const hit of hits) {
      if (hit.entriesBetween > 1) continue
      if (hit.index !== index && hit.nextIndex !== index) continue
      keys.push(`person:${name.toLowerCase()}:${hit.index}:${hit.nextIndex}`)
    }
  }
  for (const [name, hits] of Object.entries(byEvent)) {
    for (const hit of hits) {
      if (hit.entriesBetween > 1) continue
      if (hit.index !== index && hit.nextIndex !== index) continue
      keys.push(`event:${name.toLowerCase()}:${hit.index}:${hit.nextIndex}`)
    }
  }
  return keys
}

function improvementDelta(before: CandidateScore, after: CandidateScore): number {
  return (
    (before.adjacent - after.adjacent) * 100_000 +
    (before.near - after.near) * 1_000 +
    (before.warning - after.warning) * 50 +
    (before.soft - after.soft) +
    (after.local - before.local) * 10
  )
}

type RankedFix = {
  fromIndex: number
  fix: FixSuggestion
  before: CandidateScore
  after: CandidateScore
  keys: string[]
  peopleCount: number
}

/** Prefer the stronger show-level fix when similar conflicts compete. */
function isBetterClusterWinner(candidate: RankedFix, winner: RankedFix): boolean {
  const candAdj = candidate.before.local === 0 ? 1 : 0
  const winAdj = winner.before.local === 0 ? 1 : 0
  if (candAdj !== winAdj) return candAdj > winAdj

  // Biggest cut in back-to-back repeats first (e.g. Traveler → end).
  const candAdjDrop = candidate.before.adjacent - candidate.after.adjacent
  const winAdjDrop = winner.before.adjacent - winner.after.adjacent
  if (candAdjDrop !== winAdjDrop) return candAdjDrop > winAdjDrop

  const candGain = candidate.after.local - candidate.before.local
  const winGain = winner.after.local - winner.before.local
  if (candGain !== winGain) return candGain > winGain

  if (candidate.fix.kind !== winner.fix.kind) {
    return candidate.fix.kind === 'swap'
  }

  if (candidate.peopleCount !== winner.peopleCount) {
    return candidate.peopleCount < winner.peopleCount
  }

  const candDelta = improvementDelta(candidate.before, candidate.after)
  const winDelta = improvementDelta(winner.before, winner.after)
  if (candDelta !== winDelta) return candDelta > winDelta
  return candidate.fromIndex < winner.fromIndex
}

/**
 * Raw per-act fix (before clustering). Prefer the move/swap that most improves
 * this act's people/event spacing without adding adjacent repeats.
 */
export function suggestFix(
  acts: ShowAct[],
  fromIndex: number,
): FixSuggestion | null {
  return suggestAllFixes(acts).get(fromIndex) ?? null
}

function suggestFixRaw(
  acts: ShowAct[],
  fromIndex: number,
): FixSuggestion | null {
  if (!inTightConflict(acts, fromIndex)) return null
  const candidate = acts[fromIndex]
  if (!candidate) return null
  if (!personKeys(candidate).length && !candidate.event.trim()) return null

  const currentScore = scoreLineupForAct(acts, fromIndex)
  let best: FixSuggestion | null = null
  let bestScore: CandidateScore | null = null
  let bestIsSwap = false

  for (let j = 0; j < acts.length; j++) {
    if (j === fromIndex) continue
    const nextActs = lineupWithSwap(acts, fromIndex, j)
    if (!isAllowedEdit(acts, nextActs)) continue
    const score = scoreLineupForAct(nextActs, j)
    if (!isBetterScore(score, currentScore)) continue
    if (isPreferredScore(score, bestScore, true, bestIsSwap)) {
      bestScore = score
      bestIsSwap = true
      best = { kind: 'swap', withIndex: j, spot: j + 1 }
    }
  }

  const withoutLen = acts.length - 1
  for (let pos = 0; pos <= withoutLen; pos++) {
    if (pos === fromIndex) continue
    const nextActs = lineupWithMove(acts, fromIndex, pos)
    if (!isAllowedEdit(acts, nextActs)) continue
    const score = scoreLineupForAct(nextActs, pos)
    if (!isBetterScore(score, currentScore)) continue
    if (isPreferredScore(score, bestScore, false, bestIsSwap)) {
      bestScore = score
      bestIsSwap = false
      best = { kind: 'move', index: pos, spot: pos + 1 }
    }
  }

  return best
}

/**
 * Best re-insert for an act stuck in a tight people/event conflict.
 */
export function suggestMovePosition(
  acts: ShowAct[],
  fromIndex: number,
): PlacementSuggestion | null {
  const fix = suggestFix(acts, fromIndex)
  if (!fix || fix.kind !== 'move') return null
  return { index: fix.index, spot: fix.spot }
}

/**
 * Best swap partner for an act stuck in a tight conflict.
 */
export function suggestSwap(
  acts: ShowAct[],
  fromIndex: number,
): SwapSuggestion | null {
  const fix = suggestFix(acts, fromIndex)
  if (!fix || fix.kind !== 'swap') return null
  return { withIndex: fix.withIndex, spot: fix.spot }
}

function rankFixAt(acts: ShowAct[], index: number): RankedFix | null {
  const fix = suggestFixRaw(acts, index)
  if (!fix) return null
  const keys = tightConflictKeys(acts, index)
  if (!keys.length) return null
  const applied = applyFix(acts, index, fix)
  const before = scoreLineupForAct(acts, index)
  const after = scoreLineupForAct(applied.acts, applied.focusIndex)
  return {
    fromIndex: index,
    fix,
    before,
    after,
    keys,
    peopleCount: personKeys(acts[index]!).length,
  }
}

function clusterRankedFixes(ranked: RankedFix[]): Map<number, FixSuggestion> {
  if (ranked.length <= 1) {
    const out = new Map<number, FixSuggestion>()
    for (const item of ranked) out.set(item.fromIndex, item.fix)
    return out
  }

  const parent = ranked.map((_, i) => i)
  function find(i: number): number {
    return parent[i] === i ? i : (parent[i] = find(parent[i]!))
  }
  function unite(a: number, b: number) {
    const pa = find(a)
    const pb = find(b)
    if (pa !== pb) parent[pb] = pa
  }

  for (let i = 0; i < ranked.length; i++) {
    for (let j = i + 1; j < ranked.length; j++) {
      const a = ranked[i]!
      const b = ranked[j]!
      const shareKey = a.keys.some((key) => b.keys.includes(key))
      const reciprocalSwap =
        a.fix.kind === 'swap' &&
        b.fix.kind === 'swap' &&
        a.fix.withIndex === b.fromIndex &&
        b.fix.withIndex === a.fromIndex
      if (shareKey || reciprocalSwap) unite(i, j)
    }
  }

  const clusters = new Map<number, RankedFix[]>()
  for (let i = 0; i < ranked.length; i++) {
    const root = find(i)
    const list = clusters.get(root) ?? []
    list.push(ranked[i]!)
    clusters.set(root, list)
  }

  const out = new Map<number, FixSuggestion>()
  for (const group of clusters.values()) {
    // Isolated single suggestion: keep it.
    // Similar conflicts with multiple suggestions: keep only the best.
    let winner = group[0]!
    for (let i = 1; i < group.length; i++) {
      if (isBetterClusterWinner(group[i]!, winner)) winner = group[i]!
    }
    out.set(winner.fromIndex, winner.fix)
  }
  return out
}

/** Yield so the browser can paint / handle input between heavy chunks. */
export function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(() => resolve(), { timeout: 48 })
    } else {
      setTimeout(resolve, 0)
    }
  })
}

export type SuggestAsyncOptions = {
  signal?: AbortSignal
  /** Acts (or unused entries) processed before yielding. Default 2. */
  chunkSize?: number
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Aborted')
    err.name = 'AbortError'
    throw err
  }
}

/**
 * All show fixes, clustered by shared tight conflicts. When similar conflicts
 * would produce several suggestions, only the strongest option in each cluster
 * is kept (avoids suggestion piles / loops around the same problem).
 */
export function suggestAllFixes(acts: ShowAct[]): Map<number, FixSuggestion> {
  const ranked: RankedFix[] = []
  for (let i = 0; i < acts.length; i++) {
    const item = rankFixAt(acts, i)
    if (item) ranked.push(item)
  }
  return clusterRankedFixes(ranked)
}

/**
 * Same as suggestAllFixes, but yields between chunks so large shows don't
 * freeze the UI thread.
 */
export async function suggestAllFixesAsync(
  acts: ShowAct[],
  opts: SuggestAsyncOptions = {},
): Promise<Map<number, FixSuggestion>> {
  const chunkSize = Math.max(1, opts.chunkSize ?? 2)
  const ranked: RankedFix[] = []
  for (let i = 0; i < acts.length; i++) {
    throwIfAborted(opts.signal)
    const item = rankFixAt(acts, i)
    if (item) ranked.push(item)
    if ((i + 1) % chunkSize === 0) await yieldToMain()
  }
  throwIfAborted(opts.signal)
  return clusterRankedFixes(ranked)
}

/**
 * Best insert spots for many unused entries, chunked for the UI thread.
 */
export async function suggestInsertPositionsAsync(
  acts: ShowAct[],
  candidates: { id: string; act: ShowAct }[],
  opts: SuggestAsyncOptions = {},
): Promise<Map<string, PlacementSuggestion>> {
  const chunkSize = Math.max(1, opts.chunkSize ?? 4)
  const map = new Map<string, PlacementSuggestion>()
  for (let i = 0; i < candidates.length; i++) {
    throwIfAborted(opts.signal)
    const candidate = candidates[i]!
    const suggestion = suggestInsertPosition(acts, candidate.act)
    if (suggestion) map.set(candidate.id, suggestion)
    if ((i + 1) % chunkSize === 0) await yieldToMain()
  }
  return map
}
