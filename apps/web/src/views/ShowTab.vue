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
import { randomId } from '@/lib/ids'
import {
  entryTitle,
  getEntryEventName,
  readEntry,
  readShowSlot,
  type LiveSession,
} from '@/lib/session'
import {
  compareLocale,
  readSortPref,
  writeSortPref,
} from '@/lib/sort-pref'

const UNUSED_SORT = ['added', 'event-asc', 'title-asc', 'people-asc'] as const
type UnusedSort = (typeof UNUSED_SORT)[number]

const props = defineProps<{ session: LiveSession }>()

const tick = shallowRef(0)
const eventsTick = shallowRef(0)
const unusedSort = ref<UnusedSort>(readSortPref('showUnusedSort', 'added', UNUSED_SORT))
const unusedEl = ref<HTMLElement | null>(null)
const showEl = ref<HTMLElement | null>(null)

watch(unusedSort, (value) => writeSortPref('showUnusedSort', value))

const unusedSortOptions = [
  { value: 'added', label: 'Added order' },
  { value: 'event-asc', label: 'Event A–Z' },
  { value: 'title-asc', label: 'Title A–Z' },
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
          compareLocale(entryTitle(a), entryTitle(b))
        )
      case 'title-asc':
        return compareLocale(entryTitle(a), entryTitle(b))
      case 'people-asc':
        return (
          compareLocale(a.people.join(', '), b.people.join(', ')) ||
          compareLocale(entryTitle(a), entryTitle(b))
        )
      default:
        return 0
    }
  })
})

const orderedShow = computed(() =>
  showSlots.value
    .map((slot) => {
      const entry = entryById.value.get(slot.entryId)
      if (!entry) return null
      return { slotId: slot.id, entry }
    })
    .filter(Boolean) as { slotId: string; entry: ReturnType<typeof readEntry> }[],
)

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
})

onUnmounted(() => {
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

function nextSlotId(item: HTMLElement): string | null {
  let el = item.nextElementSibling
  while (el) {
    const id = el.getAttribute('data-slot-id')
    if (id) return id
    el = el.nextElementSibling
  }
  return null
}

function setupSortables() {
  if (!unusedEl.value || !showEl.value) return

  const common: Sortable.Options = {
    group: 'show-board',
    animation: 150,
    handle: '.handle',
    draggable: '.card',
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
    ...common,
    onAdd: (evt) => {
      const slotId = evt.item.getAttribute('data-slot-id')
      revertDom(evt)
      if (slotId) removeSlotById(slotId)
    },
  })

  showSortable = Sortable.create(showEl.value, {
    ...common,
    onAdd: (evt) => {
      const entryId = evt.item.getAttribute('data-entry-id')
      const beforeSlotId = nextSlotId(evt.item)
      revertDom(evt)
      if (entryId) addEntryToShow(entryId, beforeSlotId)
    },
    onUpdate: (evt) => {
      const slotId = evt.item.getAttribute('data-slot-id')
      const beforeSlotId = nextSlotId(evt.item)
      revertDom(evt)
      if (slotId) moveSlot(slotId, beforeSlotId)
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

function newSlot(entryId: string, id = randomId()): Y.Map<unknown> {
  const map = new Y.Map<unknown>()
  map.set('id', id)
  map.set('entryId', entryId)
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
    if (index !== -1) props.session.show.delete(index, 1)
  })
}

function moveSlot(slotId: string, beforeSlotId: string | null) {
  if (slotId === beforeSlotId) return
  props.session.doc.transact(() => {
    const from = slotIndex(slotId)
    if (from === -1) return
    const map = props.session.show.get(from) as Y.Map<unknown>
    const entryId = String(map.get('entryId') ?? '')
    props.session.show.delete(from, 1)
    const before = beforeSlotId ? slotIndex(beforeSlotId) : -1
    const to = before === -1 ? props.session.show.length : before
    props.session.show.insert(to, [newSlot(entryId, slotId)])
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

function addTap(entryId: string) {
  addEntryToShow(entryId)
}
</script>

<template>
  <div class="stack">
    <div class="row bar">
      <p class="muted blurb">
        Drag unused acts into the show order using the ⋮⋮ handle, or use
        <strong>Add</strong> / <strong>Remove</strong> buttons.
      </p>
      <div class="row">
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
            <button class="btn btn-secondary" type="button" @click="addTap(entry.id)">
              Add
            </button>
          </article>
          <p v-if="!unused.length" class="muted empty">All acts are in the show.</p>
        </div>
      </section>

      <section class="panel column">
        <h3>Show order ({{ orderedShow.length }})</h3>
        <div ref="showEl" class="list">
          <article
            v-for="(item, index) in orderedShow"
            :key="item.slotId"
            class="card"
            :data-entry-id="item.entry.id"
            :data-slot-id="item.slotId"
          >
            <button class="handle" type="button" aria-label="Drag">⋮⋮</button>
            <div class="num">{{ index + 1 }}</div>
            <div class="body">
              <strong>{{ entryTitle(item.entry) }}</strong>
              <p class="muted meta">
                {{ getEventName(item.entry) }}
                <span v-if="item.entry.people.length">
                  · {{ item.entry.people.join(', ') }}
                </span>
              </p>
            </div>
            <button
              class="btn btn-ghost danger"
              type="button"
              @click="removeSlotById(item.slotId)"
            >
              Remove
            </button>
          </article>
          <p v-if="!orderedShow.length" class="muted empty">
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
  display: flex;
  flex-direction: column;
  min-height: 80px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}
.card {
  display: grid;
  grid-template-columns: auto auto 1fr auto;
  gap: 6px;
  align-items: center;
  padding: 4px 8px;
  min-height: var(--touch);
  background: var(--bg);
}
.card + .card {
  border-top: 1px solid var(--line);
}
.handle {
  border: 0;
  background: transparent;
  color: var(--muted);
  cursor: grab;
  min-width: 28px;
  min-height: var(--touch);
  font-size: 0.85rem;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.num {
  font-family: var(--font-mono);
  color: var(--muted);
  width: 1.4rem;
  font-size: 0.8rem;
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
