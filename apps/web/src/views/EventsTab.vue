<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import SortSelect from '@/components/SortSelect.vue'
import AppButton from '@/components/ui/AppButton.vue'
import {
  eventUsage,
  getOrCreateEvent,
  nameKey,
  readEvent,
  removeEvent,
  removeUnusedEvents,
  renameEvent,
  DEFAULT_EVENT_TYPES,
  type EventSnapshot,
  type LiveSession,
} from '@/lib/session'
import {
  compareLocale,
  compareNumber,
  readSortPref,
  writeSortPref,
} from '@/lib/sort-pref'
import { useDeepTick } from '@/lib/yjs'
import { plural, vFocus } from '@/lib/ui'

const EVENT_SORT = [
  'added',
  'name-asc',
  'name-desc',
  'used-desc',
  'used-asc',
  'unused-first',
] as const
type EventSort = (typeof EVENT_SORT)[number]

const props = defineProps<{ session: LiveSession }>()

const tick = useDeepTick(props.session.events, props.session.entries)
const newEventName = ref('')
const editingId = ref<string | null>(null)
const editingName = ref('')
const editingOriginal = ref('')
const sortMode = ref<EventSort>(readSortPref('eventsSort', 'added', EVENT_SORT))

watch(sortMode, (value) => writeSortPref('eventsSort', value))

const sortOptions = [
  { value: 'added', label: 'Added order' },
  { value: 'name-asc', label: 'Name A–Z' },
  { value: 'name-desc', label: 'Name Z–A' },
  { value: 'used-desc', label: 'Most used' },
  { value: 'used-asc', label: 'Least used' },
  { value: 'unused-first', label: 'Unused first' },
]

const usage = computed(() => {
  void tick.value
  return eventUsage(props.session)
})

const sortedEvents = computed(() => {
  void tick.value
  const list = props.session.events.toArray().map((m) => readEvent(m))
  const usageMap = usage.value
  const mode = sortMode.value
  if (mode === 'added') return list
  return list.sort((a, b) => {
    const ua = usageMap.get(a.id) ?? 0
    const ub = usageMap.get(b.id) ?? 0
    switch (mode) {
      case 'name-desc':
        return compareLocale(b.name, a.name)
      case 'used-desc':
        return compareNumber(ub, ua) || compareLocale(a.name, b.name)
      case 'used-asc':
        return compareNumber(ua, ub) || compareLocale(a.name, b.name)
      case 'unused-first':
        return compareNumber(Number(ua > 0), Number(ub > 0)) || compareLocale(a.name, b.name)
      default:
        return compareLocale(a.name, b.name)
    }
  })
})

const unusedCount = computed(
  () => sortedEvents.value.filter((event) => !usage.value.has(event.id)).length,
)

function addEvent() {
  getOrCreateEvent(props.session, newEventName.value)
  newEventName.value = ''
}

function confirmRemove(event: EventSnapshot) {
  const count = usage.value.get(event.id) ?? 0
  if (
    count &&
    !window.confirm(
      `Remove ${event.name}? ${plural(count, 'entry', 'entries')} will be left without an event.`,
    )
  ) {
    return
  }
  removeEvent(props.session, event.id)
}

function startEditing(event: EventSnapshot) {
  editingId.value = event.id
  editingName.value = event.name
  editingOriginal.value = event.name
}

function cancelEditing() {
  editingId.value = null
  editingName.value = ''
}

function saveEditing() {
  const id = editingId.value
  const name = editingName.value.trim()
  const original = editingOriginal.value
  cancelEditing()
  const event = sortedEvents.value.find((e) => e.id === id)
  if (!event || !name || name === original || name === event.name) return
  const other = sortedEvents.value.find(
    (e) => e.id !== id && nameKey(e.name) === nameKey(name),
  )
  if (
    other &&
    !window.confirm(`${other.name} already exists. Merge ${event.name} into ${other.name}?`)
  ) {
    return
  }
  renameEvent(props.session, event.id, name)
}

function onEditKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter') {
    saveEditing()
  } else if (event.key === 'Escape') {
    cancelEditing()
  }
}

function loadDefaults() {
  props.session.doc.transact(() => {
    for (const name of DEFAULT_EVENT_TYPES) getOrCreateEvent(props.session, name)
  })
}
</script>

<template>
  <div class="stack">
    <div class="toolbar">
      <p class="muted blurb">
        Master list of event types. Names auto-suggest when creating entries.
      </p>
      <SortSelect v-model="sortMode" :options="sortOptions" />
    </div>
    <div class="add-form">
      <input
        v-model="newEventName"
        class="field"
        placeholder="Add an event type..."
        autocapitalize="words"
        enterkeyhint="done"
        @keydown.enter="addEvent"
      />
      <AppButton @click="addEvent">Add</AppButton>
      <AppButton
        v-if="unusedCount"
        variant="secondary"
        @click="removeUnusedEvents(session)"
      >
        Clear {{ unusedCount }} unused
      </AppButton>
    </div>

    <div v-if="sortedEvents.length" class="events-list">
      <div
        v-for="event in sortedEvents"
        :key="event.id"
        class="event-row"
      >
        <template v-if="editingId === event.id">
          <input
            v-model="editingName"
            v-focus
            class="field edit-field"
            autocapitalize="words"
            enterkeyhint="done"
            @keydown="onEditKeydown"
            @blur="saveEditing"
          />
          <div class="actions">
            <button
              class="btn btn-ghost"
              type="button"
              @mousedown.prevent
              @click="saveEditing"
            >
              Save
            </button>
            <button
              class="btn btn-ghost"
              type="button"
              aria-label="Cancel"
              @mousedown.prevent
              @click="cancelEditing"
            >
              ✕
            </button>
          </div>
        </template>
        <template v-else>
          <span class="event-name">
            {{ event.name }}
            <span v-if="!usage.has(event.id)" class="unused">unused</span>
          </span>
          <div class="actions">
            <button
              class="btn btn-ghost"
              type="button"
              @click="startEditing(event)"
            >
              Edit
            </button>
            <button
              class="btn btn-ghost danger"
              type="button"
              :aria-label="`Remove ${event.name}`"
              @click="confirmRemove(event)"
            >
              ✕
            </button>
          </div>
        </template>
      </div>
    </div>

    <div v-else class="empty-state">
      <p class="muted empty">
        No event types yet. Add one above or load defaults.
      </p>
      <AppButton variant="secondary" @click="loadDefaults">
        Load defaults
      </AppButton>
    </div>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}

.blurb {
  margin: 0;
  line-height: 1.35;
  font-size: 0.85rem;
}

.add-form {
  display: flex;
  gap: 6px;
}

.add-form .field {
  flex: 1;
}

.events-list {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}

.event-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  min-height: var(--touch);
  background: transparent;
}

.event-row + .event-row {
  border-top: 1px solid var(--line);
}

.event-name {
  font-weight: 500;
  font-size: 0.9rem;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.unused {
  margin-left: 6px;
  color: var(--muted);
  font-size: 0.75rem;
  font-weight: 500;
}

.edit-field {
  flex: 1;
  min-width: 0;
  padding: 4px 8px;
  min-height: 32px;
}

.actions {
  display: flex;
  gap: 2px;
  flex-shrink: 0;
}

.danger {
  color: var(--bad);
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.empty {
  margin: 0;
  padding: 16px;
  text-align: center;
  font-size: 0.85rem;
}
</style>
