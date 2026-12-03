<script setup lang="ts">
import Sortable from 'sortablejs'
import * as Y from 'yjs'
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import SortSelect from '@/components/SortSelect.vue'
import AppButton from '@/components/ui/AppButton.vue'
import {
  mergeConcurrentActs,
  suggestAllFixesAsync,
  suggestInsertPositionsAsync,
  yieldToMain,
  type FixSuggestion,
  type PlacementSuggestion,
  type ShowAct,
} from '@/lib/analysis'
import { randomId } from '@/lib/ids'
import {
  entryTitle,
  getEntryEventName,
  groupLineupIntoBeats,
  readEntry,
  readShowSlot,
  setSlotWithPrevious,
  type EntrySnapshot,
  type LineupItem,
  type LiveSession,
} from '@/lib/session'
import {
  compareLocale,
  readSortPref,
  writeSortPref,
} from '@/lib/sort-pref'

const UNUSED_SORT = ['added', 'event-asc', 'people-asc'] as const
type UnusedSort = (typeof UNUSED_SORT)[number]

const props = defineProps<{ session: LiveSession }>()

const tick = shallowRef(0)
const eventsTick = shallowRef(0)
const unusedSort = ref<UnusedSort>(readSortPref('showUnusedSort', 'added', UNUSED_SORT))
const showSuggestions = ref(readSortPref('showSuggestions', 'on', ['on', 'off'] as const) === 'on')
const unusedEl = ref<HTMLElement | null>(null)
const showEl = ref<HTMLElement | null>(null)

watch(unusedSort, (value) => writeSortPref('showUnusedSort', value))
watch(showSuggestions, (value) => writeSortPref('showSuggestions', value ? 'on' : 'off'))

const unusedSortOptions = [
  { value: 'added', label: 'Added order' },
  { value: 'event-asc', label: 'Event A–Z' },
  { value: 'people-asc', label: 'People A–Z' },
]
let unusedSortable: Sortable | null = null
let showSortable: Sortable | null = null
let entriesObserver: (() => void) | null = null
let showObserver: (() => void) | null = null
let eventsObserver: (() => void) | null = null
let isDragging = false
let pendingBump = false

function bump() {
  if (isDragging) {
    pendingBump = true
    return
  }
  tick.value++
}

function bumpEvents() {
  eventsTick.value++
}

const entries = computed(() => {
  void tick.value
  void eventsTick.value  // Re-compute when events change (for name updates)
  return props.session.entries.toArray().map((m) => readEntry(m))
})

// Get display name for an entry's event (looks up by eventId)
function getEventName(entry: ReturnType<typeof readEntry>): string {
  void eventsTick.value
  return getEntryEventName(entry, props.session.events) || 'no event'
}

const showSlots = computed(() => {
  void tick.value
  return props.session.show.toArray().map((m) => readShowSlot(m))
})

const entryById = computed(() => {
  const map = new Map(entries.value.map((e) => [e.id, e]))
  return map
})

const usedIds = computed(() => new Set(showSlots.value.map((s) => s.entryId)))

const unused = computed(() => {
  const list = entries.value.filter((e) => e.id && !usedIds.value.has(e.id))
  const mode = unusedSort.value
  if (mode === 'added') return list
  return [...list].sort((a, b) => {
    switch (mode) {
      case 'event-asc':
        return (
          compareLocale(getEventName(a), getEventName(b)) ||
          compareLocale(a.people.join(', '), b.people.join(', '))
        )
      case 'people-asc':
        return (
          compareLocale(a.people.join(', '), b.people.join(', ')) ||
          compareLocale(getEventName(a), getEventName(b))
        )
      default:
        return 0
    }
  })
})

const orderedShow = computed((): LineupItem[] =>
  showSlots.value
    .map((slot) => {
      const entry = entryById.value.get(slot.entryId)
      if (!entry) return null
      return {
        slotId: slot.id,
        entry,
        withPrevious: slot.withPrevious,
      }
    })
    .filter(Boolean) as LineupItem[],
)

const showBeats = computed(() => groupLineupIntoBeats(orderedShow.value))

function toShowAct(entry: EntrySnapshot): ShowAct {
  return {
    id: entry.id,
    title: entryTitle(entry),
    event: getEventName(entry),
    people: entry.people,
  }
}

function analysisActs(): ShowAct[] {
  return mergeConcurrentActs(
    showBeats.value.map((beat) => beat.items.map((item) => toShowAct(item.entry))),
  )
}

function beatIndexForSlot(slotId: string): number {
  return showBeats.value.findIndex((beat) =>
    beat.items.some((item) => item.slotId === slotId),
  )
}

const suggestions = shallowRef(new Map<string, PlacementSuggestion>())
const fixSuggestions = shallowRef(new Map<string, FixSuggestion>())
const suggestionsPending = ref(false)

let suggestAbort: AbortController | null = null
let suggestTimer: ReturnType<typeof setTimeout> | null = null
let lastSuggestKey = ''

function suggestFingerprint(): string {
  const acts = analysisActs()
  const showPart = acts
    .map((a) => `${a.id}\t${a.event}\t${a.people.join(',')}`)
    .join('|')
  const unusedPart = unused.value
    .map((e) => `${e.id}\t${getEventName(e)}\t${e.people.join(',')}`)
    .join('|')
  return `${showSuggestions.value ? '1' : '0'}#${showPart}#${unusedPart}`
}

function clearSuggestions() {
  suggestions.value = new Map()
  fixSuggestions.value = new Map()
  suggestionsPending.value = false
}

async function runSuggestions(signal: AbortSignal) {
  if (!showSuggestions.value) {
    clearSuggestions()
    return
  }
  // Hide previous results until both insert + fix passes finish.
  suggestions.value = new Map()
  fixSuggestions.value = new Map()
  suggestionsPending.value = true
  // Let the Show tab paint before the first heavy chunk.
  await yieldToMain()
  if (signal.aborted) return

  const acts = analysisActs()
  const beats = showBeats.value
  const unusedCandidates = unused.value.map((entry) => ({
    id: entry.id,
    act: toShowAct(entry),
  }))

  const insertMap = await suggestInsertPositionsAsync(acts, unusedCandidates, {
    signal,
    chunkSize: 4,
  })
  if (signal.aborted) return

  const byIndex = await suggestAllFixesAsync(acts, { signal, chunkSize: 2 })
  if (signal.aborted) return

  const fixMap = new Map<string, FixSuggestion>()
  for (const [index, suggestion] of byIndex) {
    const lead = beats[index]?.items[0]
    if (lead) fixMap.set(lead.slotId, suggestion)
  }

  if (signal.aborted) return
  suggestions.value = insertMap
  fixSuggestions.value = fixMap
  suggestionsPending.value = false
}

function scheduleSuggestions() {
  const key = suggestFingerprint()
  if (suggestTimer != null) clearTimeout(suggestTimer)
  suggestAbort?.abort()
  suggestAbort = null

  if (!showSuggestions.value) {
    lastSuggestKey = key
    clearSuggestions()
    return
  }

  if (key === lastSuggestKey) return
  lastSuggestKey = key

  // Drop stale icons immediately; show again only when the full batch is ready.
  suggestions.value = new Map()
  fixSuggestions.value = new Map()
  suggestionsPending.value = true

  suggestTimer = setTimeout(() => {
    suggestTimer = null
    const ac = new AbortController()
    suggestAbort = ac
    void runSuggestions(ac.signal).catch((err: unknown) => {
      if (err instanceof Error && err.name === 'AbortError') return
      lastSuggestKey = ''
      suggestionsPending.value = false
    })
  }, 80)
}

watch([tick, eventsTick, unusedSort, showSuggestions], () => {
  scheduleSuggestions()
})

onMounted(() => {
  entriesObserver = () => bump()
  showObserver = () => bump()
  eventsObserver = () => bumpEvents()
  props.session.entries.observeDeep(entriesObserver)
  props.session.show.observeDeep(showObserver)
  props.session.events.observeDeep(eventsObserver)
  bump()
  bumpEvents()
  void nextTick(setupSortables)
  scheduleSuggestions()
})

onUnmounted(() => {
  if (suggestTimer != null) clearTimeout(suggestTimer)
  suggestAbort?.abort()
  if (entriesObserver) props.session.entries.unobserveDeep(entriesObserver)
  if (showObserver) props.session.show.unobserveDeep(showObserver)
  if (eventsObserver) props.session.events.unobserveDeep(eventsObserver)
  unusedSortable?.destroy()
  showSortable?.destroy()
})

// Sortable moves DOM nodes itself; put them back so Vue stays the only
// thing rendering the lists, then apply the change to Yjs.
function revertDom(evt: Sortable.SortableEvent) {
  const { item, from, oldIndex } = evt
  item.remove()
  from.insertBefore(item, oldIndex == null ? null : from.children[oldIndex] ?? null)
}

function nextBeatLeadSlotId(item: HTMLElement): string | null {
  let el = item.nextElementSibling
  while (el) {
    if (el.classList.contains('beat')) {
      const id = el.getAttribute('data-slot-id')
      if (id) return id
    }
    el = el.nextElementSibling
  }
  return null
}

function setupSortables() {
  if (!unusedEl.value || !showEl.value) return

  const dragCommon: Sortable.Options = {
    group: 'show-board',
    animation: 150,
    handle: '.handle',
    forceFallback: true,
    delay: 100,
    delayOnTouchOnly: true,
    touchStartThreshold: 5,
    onStart: () => {
      isDragging = true
    },
    onEnd: () => {
      isDragging = false
      if (pendingBump) {
        pendingBump = false
        tick.value++
      }
    },
  }

  unusedSortable = Sortable.create(unusedEl.value, {
    ...dragCommon,
    draggable: '.card',
    onAdd: (evt) => {
      const slotId = evt.item.getAttribute('data-slot-id')
      revertDom(evt)
      // Beats dragged here remove the whole same-time group.
      if (slotId) removeBeatByLeadSlot(slotId)
    },
  })

  showSortable = Sortable.create(showEl.value, {
    ...dragCommon,
    draggable: '.beat',
    filter: '.join-gap, .tool, .rail, .empty',
    onAdd: (evt) => {
      const entryId = evt.item.getAttribute('data-entry-id')
      const beforeSlotId = nextBeatLeadSlotId(evt.item)
      revertDom(evt)
      if (entryId) addEntryToShow(entryId, beforeSlotId)
    },
    onUpdate: (evt) => {
      const slotId = evt.item.getAttribute('data-slot-id')
      const to = [...evt.from.querySelectorAll(':scope > .beat')].indexOf(
        evt.item as HTMLElement,
      )
      revertDom(evt)
      if (!slotId || to < 0) return
      const from = showBeats.value.findIndex(
        (beat) => beat.items[0]?.slotId === slotId,
      )
      if (from < 0 || from === to) return
      moveBeat(from, to)
    },
  })
}

function slotIndex(slotId: string): number {
  for (let i = 0; i < props.session.show.length; i++) {
    const map = props.session.show.get(i)
    if (map instanceof Y.Map && map.get('id') === slotId) return i
  }
  return -1
}

function newSlot(
  entryId: string,
  id = randomId(),
  withPrevious = false,
): Y.Map<unknown> {
  const map = new Y.Map<unknown>()
  map.set('id', id)
  map.set('entryId', entryId)
  map.set('withPrevious', withPrevious)
  return map
}

function addEntryToShow(entryId: string, beforeSlotId: string | null = null) {
  props.session.doc.transact(() => {
    for (let i = 0; i < props.session.show.length; i++) {
      const slot = readShowSlot(props.session.show.get(i) as Y.Map<unknown>)
      if (slot.entryId === entryId) return
    }
    const before = beforeSlotId ? slotIndex(beforeSlotId) : -1
    const at = before === -1 ? props.session.show.length : before
    props.session.show.insert(at, [newSlot(entryId)])
  })
}

function removeSlotById(slotId: string) {
  props.session.doc.transact(() => {
    const index = slotIndex(slotId)
    if (index === -1) return
    const removed = readShowSlot(props.session.show.get(index) as Y.Map<unknown>)
    const nextMap =
      index + 1 < props.session.show.length
        ? (props.session.show.get(index + 1) as Y.Map<unknown>)
        : null
    const next = nextMap ? readShowSlot(nextMap) : null
    props.session.show.delete(index, 1)
    // If we removed a beat leader, the follower becomes the new leader.
    if (!removed.withPrevious && next?.withPrevious && nextMap) {
      setSlotWithPrevious(nextMap, false)
    }
  })
}

/** Remove every act in the same-time group that starts at this lead slot. */
function removeBeatByLeadSlot(leadSlotId: string) {
  const beatIndex = beatIndexForSlot(leadSlotId)
  if (beatIndex === -1) {
    removeSlotById(leadSlotId)
    return
  }
  removeBeat(beatIndex)
}

function removeBeat(beatIndex: number) {
  const beat = showBeats.value[beatIndex]
  if (!beat?.items.length) return
  const start = slotIndex(beat.items[0]!.slotId)
  if (start === -1) return
  const count = beat.items.length
  props.session.doc.transact(() => {
    props.session.show.delete(start, count)
    // The following beat must not stay marked as continuing this one.
    if (start < props.session.show.length) {
      const map = props.session.show.get(start) as Y.Map<unknown>
      if (readShowSlot(map).withPrevious) setSlotWithPrevious(map, false)
    }
  })
}

/** Run this act at the same time as the one above it. */
function joinWithPrevious(slotId: string) {
  props.session.doc.transact(() => {
    const index = slotIndex(slotId)
    if (index <= 0) return
    const map = props.session.show.get(index) as Y.Map<unknown>
    setSlotWithPrevious(map, true)
  })
}

/** Split this act onto its own beat (followers stay grouped under it). */
function splitFromPrevious(slotId: string) {
  props.session.doc.transact(() => {
    const index = slotIndex(slotId)
    if (index <= 0) return
    const map = props.session.show.get(index) as Y.Map<unknown>
    setSlotWithPrevious(map, false)
  })
}

function addAllUnused() {
  props.session.doc.transact(() => {
    for (const entry of unused.value) {
      props.session.show.push([newSlot(entry.id)])
    }
  })
}

function clearShow() {
  if (!orderedShow.value.length) return
  if (!window.confirm('Are you sure? This clears the whole show order.')) return
  props.session.doc.transact(() => {
    props.session.show.delete(0, props.session.show.length)
  })
}

function addToEnd(entryId: string) {
  addEntryToShow(entryId)
}

function addToStart(entryId: string) {
  const beforeSlotId = orderedShow.value[0]?.slotId ?? null
  addEntryToShow(entryId, beforeSlotId)
}

function suggestionFor(entryId: string) {
  return suggestions.value.get(entryId) ?? null
}

function fixSuggestionFor(slotId: string) {
  return fixSuggestions.value.get(slotId) ?? null
}

function fixSpot(slotId: string): number | null {
  return fixSuggestionFor(slotId)?.spot ?? null
}

function fixIsSwap(slotId: string): boolean {
  return fixSuggestionFor(slotId)?.kind === 'swap'
}

function fixIsMove(slotId: string): boolean {
  return fixSuggestionFor(slotId)?.kind === 'move'
}

function fixMoveIndex(slotId: string): number | null {
  const suggestion = fixSuggestionFor(slotId)
  return suggestion?.kind === 'move' ? suggestion.index : null
}

/** Suggested "after N" for unused adds (null when start — use the start button). */
function addAfterNumber(entryId: string): number | null {
  const suggestion = suggestionFor(entryId)
  if (!suggestion || suggestion.index === 0) return null
  return suggestion.index
}

/** Current beat number of the act you'd land after (null = start/end). */
function moveAfterNumber(slotId: string): number | null {
  const suggestion = fixSuggestionFor(slotId)
  if (!suggestion || suggestion.kind !== 'move' || suggestion.index === 0) return null
  const fromBeat = beatIndexForSlot(slotId)
  if (fromBeat === -1) return null
  if (suggestion.index >= showBeats.value.length - 1) return null
  const prevInWithout = suggestion.index - 1
  const originalIndex = prevInWithout < fromBeat ? prevInWithout : prevInWithout + 1
  return originalIndex + 1
}

function moveIsToEnd(slotId: string): boolean {
  const suggestion = fixSuggestionFor(slotId)
  if (!suggestion || suggestion.kind !== 'move') return false
  return suggestion.index >= showBeats.value.length - 1
}

function addAtSuggested(entryId: string) {
  const suggestion = suggestionFor(entryId)
  if (!suggestion) {
    addEntryToShow(entryId)
    return
  }
  const beforeSlotId = showBeats.value[suggestion.index]?.items[0]?.slotId ?? null
  addEntryToShow(entryId, beforeSlotId)
}

function rewriteShowFromBeats(
  beats: { slotId: string; entryId: string }[][],
) {
  if (props.session.show.length) {
    props.session.show.delete(0, props.session.show.length)
  }
  const maps: Y.Map<unknown>[] = []
  for (const beat of beats) {
    beat.forEach((item, i) => {
      maps.push(newSlot(item.entryId, item.slotId, i > 0))
    })
  }
  if (maps.length) props.session.show.insert(0, maps)
}

function currentBeatPlan(): { slotId: string; entryId: string }[][] {
  return showBeats.value.map((beat) =>
    beat.items.map((item) => ({
      slotId: item.slotId,
      entryId: item.entry.id,
    })),
  )
}

function moveBeat(fromBeat: number, toBeat: number) {
  props.session.doc.transact(() => {
    const plan = currentBeatPlan()
    if (fromBeat < 0 || fromBeat >= plan.length) return
    const [block] = plan.splice(fromBeat, 1)
    if (!block) return
    // toBeat is the insert index in the lineup-without-this-beat (suggestion index).
    const at = Math.max(0, Math.min(toBeat, plan.length))
    plan.splice(at, 0, block)
    rewriteShowFromBeats(plan)
  })
}

function swapBeats(a: number, b: number) {
  if (a === b) return
  props.session.doc.transact(() => {
    const plan = currentBeatPlan()
    if (a < 0 || b < 0 || a >= plan.length || b >= plan.length) return
    const tmp = plan[a]!
    plan[a] = plan[b]!
    plan[b] = tmp
    rewriteShowFromBeats(plan)
  })
}

function applyFixSuggestion(slotId: string) {
  const suggestion = fixSuggestionFor(slotId)
  if (!suggestion) return
  const fromBeat = beatIndexForSlot(slotId)
  if (fromBeat === -1) return
  if (suggestion.kind === 'swap') {
    swapBeats(fromBeat, suggestion.withIndex)
    return
  }
  moveBeat(fromBeat, suggestion.index)
}
</script>

<template>
  <div class="stack">
    <div class="row bar">
      <p class="muted blurb">
        Drag with ⋮⋮, or use
        <strong>↥</strong> start / <strong>↧</strong> end.
        <strong>⨝</strong> runs an act at the same time as the one above
        (<strong>⟕</strong> splits it back out).
        <strong>↳#</strong> / <strong>⇄#</strong> appear when a move or swap
        spaces people and events better without new back-to-backs.
      </p>
      <div class="row bar-actions">
        <label class="suggest-toggle">
          <input v-model="showSuggestions" type="checkbox" />
          Suggestions
          <span v-if="suggestionsPending" class="suggest-pending" aria-live="polite"
            >…</span
          >
        </label>
        <AppButton variant="secondary" :disabled="!unused.length" @click="addAllUnused">
          Add all
        </AppButton>
        <AppButton variant="ghost" :disabled="!orderedShow.length" @click="clearShow">
          Clear show
        </AppButton>
      </div>
    </div>

    <div class="board">
      <section class="panel column">
        <div class="column-head">
          <h3>Unused ({{ unused.length }})</h3>
          <SortSelect v-model="unusedSort" :options="unusedSortOptions" label="Sort" />
        </div>
        <div ref="unusedEl" class="list">
          <article
            v-for="entry in unused"
            :key="entry.id"
            class="card"
            :data-entry-id="entry.id"
          >
            <button class="handle" type="button" aria-label="Drag">⋮⋮</button>
            <div class="body">
              <strong>{{ entryTitle(entry) }}</strong>
              <p class="muted meta">
                {{ getEventName(entry) }}
                <span v-if="entry.people.length"> · {{ entry.people.join(', ') }}</span>
              </p>
            </div>
            <div
              class="rail add-rail"
              :class="{ 'with-suggest': showSuggestions }"
            >
              <button
                class="tool"
                :class="{
                  suggest: showSuggestions && suggestionFor(entry.id)?.index === 0,
                }"
                type="button"
                title="Add at start"
                aria-label="Add at start"
                @click="addToStart(entry.id)"
              >
                <span class="glyph" aria-hidden="true">↥</span>
              </button>
              <button
                v-if="showSuggestions && !suggestionsPending"
                class="tool suggest"
                type="button"
                :disabled="addAfterNumber(entry.id) == null"
                :title="
                  addAfterNumber(entry.id) != null
                    ? `Add after ${addAfterNumber(entry.id)}`
                    : 'No better mid-show spot'
                "
                :aria-label="
                  addAfterNumber(entry.id) != null
                    ? `Add after ${addAfterNumber(entry.id)}`
                    : 'No suggested spot'
                "
                @click="addAtSuggested(entry.id)"
              >
                <span class="glyph" aria-hidden="true">↳</span>
                <span class="spot">{{ addAfterNumber(entry.id) ?? '–' }}</span>
              </button>
              <button
                class="tool"
                type="button"
                title="Add to end"
                aria-label="Add to end"
                @click="addToEnd(entry.id)"
              >
                <span class="glyph" aria-hidden="true">↧</span>
              </button>
            </div>
          </article>
          <p v-if="!unused.length" class="muted empty">All acts are in the show.</p>
        </div>
      </section>

      <section class="panel column">
        <h3>Show order ({{ showBeats.length }})</h3>
        <div ref="showEl" class="list">
          <template v-for="(beat, beatIndex) in showBeats" :key="beat.items[0]!.slotId">
            <div
              v-if="beatIndex > 0 && beat.items.length === 1"
              class="join-gap"
            >
              <div class="rail show-rail">
                <span class="rail-slot" aria-hidden="true" />
                <button
                  class="tool join-btn"
                  type="button"
                  title="Same time as the spot above"
                  aria-label="Same time as the spot above"
                  @click="joinWithPrevious(beat.items[0]!.slotId)"
                >
                  <span class="glyph" aria-hidden="true">⨝</span>
                </button>
                <span class="rail-slot" aria-hidden="true" />
              </div>
            </div>
            <article
              class="beat"
              :class="{ multi: beat.items.length > 1 }"
              :data-slot-id="beat.items[0]!.slotId"
            >
              <button class="handle" type="button" aria-label="Drag spot">⋮⋮</button>
              <div class="num">{{ beatIndex + 1 }}</div>
              <div class="beat-acts">
                <template
                  v-for="(item, rowIndex) in beat.items"
                  :key="item.slotId"
                >
                  <button
                    v-if="rowIndex > 0"
                    class="tool split-btn"
                    type="button"
                    title="Give this act its own number"
                    aria-label="Give this act its own number"
                    @click="splitFromPrevious(item.slotId)"
                  >
                    <span class="glyph" aria-hidden="true">⟕</span>
                  </button>
                  <div class="beat-act">
                    <strong>{{ entryTitle(item.entry, getEventName(item.entry)) }}</strong>
                  </div>
                </template>
              </div>
              <div class="rail show-rail">
                <div class="rail-slot">
                  <template
                    v-if="
                      showSuggestions &&
                      !suggestionsPending &&
                      beat.items.length === 1
                    "
                  >
                    <button
                      v-if="fixIsSwap(beat.items[0]!.slotId)"
                      class="tool suggest"
                      type="button"
                      :title="`Swap with ${fixSpot(beat.items[0]!.slotId)}`"
                      :aria-label="`Swap with spot ${fixSpot(beat.items[0]!.slotId)}`"
                      @click="applyFixSuggestion(beat.items[0]!.slotId)"
                    >
                      <span class="glyph" aria-hidden="true">⇄</span>
                      <span class="spot">{{ fixSpot(beat.items[0]!.slotId) }}</span>
                    </button>
                    <button
                      v-else-if="fixIsMove(beat.items[0]!.slotId)"
                      class="tool suggest"
                      type="button"
                      :title="
                        fixMoveIndex(beat.items[0]!.slotId) === 0
                          ? 'Move to start'
                          : moveIsToEnd(beat.items[0]!.slotId)
                            ? 'Move to end'
                            : `Move after ${moveAfterNumber(beat.items[0]!.slotId)}`
                      "
                      :aria-label="
                        fixMoveIndex(beat.items[0]!.slotId) === 0
                          ? 'Move to start'
                          : moveIsToEnd(beat.items[0]!.slotId)
                            ? 'Move to end'
                            : `Move after ${moveAfterNumber(beat.items[0]!.slotId)}`
                      "
                      @click="applyFixSuggestion(beat.items[0]!.slotId)"
                    >
                      <template v-if="fixMoveIndex(beat.items[0]!.slotId) === 0">
                        <span class="glyph" aria-hidden="true">↥</span>
                      </template>
                      <template v-else-if="moveIsToEnd(beat.items[0]!.slotId)">
                        <span class="glyph" aria-hidden="true">↧</span>
                      </template>
                      <template v-else>
                        <span class="glyph" aria-hidden="true">↳</span>
                        <span class="spot">{{
                          moveAfterNumber(beat.items[0]!.slotId)
                        }}</span>
                      </template>
                    </button>
                  </template>
                </div>
                <div class="rail-slot" aria-hidden="true" />
                <div class="rail-slot">
                  <button
                    class="tool danger"
                    type="button"
                    title="Remove spot"
                    aria-label="Remove spot from show"
                    @click="removeBeat(beatIndex)"
                  >
                    <span class="glyph" aria-hidden="true">×</span>
                  </button>
                </div>
              </div>
            </article>
          </template>
          <p v-if="!showBeats.length" class="muted empty">
            Drag acts here to build the lineup.
          </p>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.bar {
  justify-content: space-between;
  align-items: flex-start;
  gap: 6px;
}
.bar-actions {
  align-items: center;
}
.suggest-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--muted);
  user-select: none;
  white-space: nowrap;
}
.suggest-toggle input {
  width: 1rem;
  height: 1rem;
  accent-color: var(--accent);
}
.suggest-pending {
  color: var(--muted);
  font-weight: 500;
}
.blurb {
  margin: 0;
  max-width: 36rem;
  line-height: 1.35;
  font-size: 0.8rem;
}
.board {
  display: grid;
  gap: 8px;
}
@media (min-width: 860px) {
  .board {
    grid-template-columns: 1fr 1fr;
    align-items: start;
  }
}
.column {
  padding: 8px 10px;
}
.column-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.column-head h3 {
  margin: 0;
}
.column h3 {
  font-family: var(--font-sans);
  font-size: 0.85rem;
  margin-bottom: 8px;
}
.list {
  --tool: 1.85rem;
  --tool-gap: 3px;
  --rail-show: calc(3 * var(--tool) + 2 * var(--tool-gap));
  --rail-add: calc(2 * var(--tool) + var(--tool-gap));
  --rail-add-suggest: calc(3 * var(--tool) + 2 * var(--tool-gap));
  display: flex;
  flex-direction: column;
  min-height: 80px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}
.card,
.beat {
  display: grid;
  grid-template-columns: 1.5rem 1.35rem minmax(0, 1fr) var(--rail-show);
  gap: 6px;
  align-items: center;
  padding: 5px 8px;
  min-height: calc(var(--tool) + 10px);
  background: var(--bg);
}
.card {
  grid-template-columns: 1.5rem minmax(0, 1fr) var(--rail-add);
}
.card:has(.add-rail.with-suggest) {
  grid-template-columns: 1.5rem minmax(0, 1fr) var(--rail-add-suggest);
}
.card + .card,
.beat + .beat {
  border-top: 1px solid var(--line);
}
.rail {
  display: grid;
  gap: var(--tool-gap);
  align-items: center;
  justify-items: center;
}
.show-rail {
  width: var(--rail-show);
  grid-template-columns: repeat(3, var(--tool));
}
.add-rail {
  width: var(--rail-add);
  grid-template-columns: repeat(2, var(--tool));
}
.add-rail.with-suggest {
  width: var(--rail-add-suggest);
  grid-template-columns: repeat(3, var(--tool));
}
.rail-slot {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--tool);
  height: var(--tool);
}
.join-gap {
  position: relative;
  z-index: 2;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  box-sizing: border-box;
  height: 0;
  padding: 0 8px;
  border-top: 1px solid var(--line);
  overflow: visible;
}
.join-gap .join-btn {
  background: var(--bg);
  box-shadow: 0 0 0 1px var(--line);
}
.beat-acts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  min-width: 0;
  gap: 6px;
}
.beat-act {
  flex: 1 1 7.5rem;
  min-width: 0;
}
.beat-act strong {
  font-size: 0.9rem;
  font-weight: 600;
  line-height: 1.25;
}
.tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 1px;
  box-sizing: border-box;
  width: var(--tool);
  min-width: var(--tool);
  height: var(--tool);
  min-height: var(--tool);
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--ink);
  font-size: 0.8rem;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}
.tool:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  border-color: color-mix(in srgb, var(--accent) 35%, var(--line));
}
.tool.suggest:not(:disabled) {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.tool:disabled {
  color: var(--muted);
  border-color: var(--line);
  background: transparent;
  opacity: 0.45;
  cursor: not-allowed;
}
.tool.danger {
  color: var(--bad);
  border-color: transparent;
  background: transparent;
}
.tool.danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--bad) 12%, transparent);
  border-color: color-mix(in srgb, var(--bad) 25%, transparent);
}
.tool.split-btn {
  opacity: 0.85;
}
.tool.split-btn:hover {
  opacity: 1;
}
.tool .glyph {
  font-size: 1.05em;
  line-height: 1;
}
.tool .spot {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 0.78em;
  font-weight: 700;
  color: inherit;
  min-width: 0.7em;
  text-align: center;
}
.handle {
  border: 0;
  background: transparent;
  color: var(--muted);
  cursor: grab;
  width: 1.5rem;
  min-width: 1.5rem;
  height: var(--tool);
  min-height: var(--tool);
  padding: 0;
  font-size: 0.8rem;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.num {
  font-family: var(--font-mono);
  color: var(--muted);
  width: 1.35rem;
  font-size: 0.78rem;
  text-align: center;
}
.body {
  min-width: 0;
}
.body strong {
  display: block;
  font-size: 0.85rem;
}
.meta {
  margin: 1px 0 0;
  font-size: 0.75rem;
}
.empty {
  margin: 0;
  padding: 12px 8px;
  font-size: 0.8rem;
}
.danger {
  color: var(--bad);
}

/* Sortable.js states */
.card.sortable-chosen {
  opacity: 0.9;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
}
.card.sortable-ghost {
  opacity: 0.4;
}
.handle:active {
  cursor: grabbing;
}
</style>
