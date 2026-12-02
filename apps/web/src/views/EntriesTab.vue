<script setup lang="ts">
import { computed, ref } from 'vue'
import EventInput from '@/components/EventInput.vue'
import PeopleInput from '@/components/PeopleInput.vue'
import AppButton from '@/components/ui/AppButton.vue'
import { randomId } from '@/lib/ids'
import { uniqueNames } from '@/lib/people'
import {
  createEntryMap,
  createShowSlotMap,
  eventLookup,
  findMapById,
  getOrCreateEvent,
  getOrCreatePerson,
  nameKey,
  readEntry,
  readEvent,
  readPerson,
  removeEntry,
  renameEvent,
  rosterFromEntries,
  setEntriesEvent,
  setEntryPeople,
  DEFAULT_EVENT_TYPES,
  type EntrySnapshot,
  type LiveSession,
} from '@/lib/session'
import { useDeepTick } from '@/lib/yjs'

const props = defineProps<{ session: LiveSession }>()

// Sample data for the "Add Sample Show" feature
const SAMPLE_PEOPLE = ['Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Sam', 'Quinn']

const SAMPLE_ENTRIES = [
  // Singles (3 entries with different people)
  { event: 'Singles', people: ['Alex'] },
  { event: 'Singles', people: ['Jordan'] },
  { event: 'Singles', people: ['Taylor'] },
  // Pairs (3 entries with different pairs)
  { event: 'Pairs', people: ['Morgan', 'Casey'] },
  { event: 'Pairs', people: ['Riley', 'Sam'] },
  { event: 'Pairs', people: ['Alex', 'Quinn'] },
  // DD3 - Double Dutch Threes (1 entry with 3 people)
  { event: 'DD3', people: ['Jordan', 'Taylor', 'Morgan'] },
  // DD4 - Double Dutch 4 (1 entry with 4 people)
  { event: 'DD4', people: ['Casey', 'Riley', 'Sam', 'Quinn'] },
  // Group Routine - all 8 people
  { event: 'Group Routine', people: [...SAMPLE_PEOPLE] },
  // Traveler - all 8 people
  { event: 'Traveler', people: [...SAMPLE_PEOPLE] },
]

type Mode = 'list' | 'byEvent'

function readSavedMode(): Mode {
  try {
    return localStorage.getItem('entriesMode') === 'byEvent' ? 'byEvent' : 'list'
  } catch {
    return 'list'
  }
}

const mode = ref<Mode>(readSavedMode())

const tick = useDeepTick(
  props.session.entries,
  props.session.events,
  props.session.people,
)

const entries = computed(() => {
  void tick.value
  return props.session.entries.toArray().map((m) => readEntry(m))
})

const events = computed(() => {
  void tick.value
  return eventLookup(props.session.events)
})

const eventOptions = computed(() => {
  void tick.value
  return props.session.events
    .toArray()
    .map((m) => readEvent(m).name)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
})

const roster = computed(() => {
  void tick.value
  const listed = props.session.people.toArray().map((m) => readPerson(m).name)
  return uniqueNames([...listed, ...rosterFromEntries(entries.value)]).sort(
    (a, b) => a.localeCompare(b),
  )
})

const isEmpty = computed(() => entries.value.length === 0)

type Section = {
  key: string
  eventId: string
  event: string
  entries: EntrySnapshot[]
}

const eventSections = computed<Section[]>(() => {
  const sections = new Map<string, Section>()
  for (const entry of entries.value) {
    const event = events.value.resolve(entry)
    const name = event?.name ?? entry.event.trim()
    const key = event?.id ?? `name:${nameKey(name)}`
    let section = sections.get(key)
    if (!section) {
      section = { key, eventId: event?.id ?? '', event: name, entries: [] }
      sections.set(key, section)
    }
    section.entries.push(entry)
  }
  return [...sections.values()]
})

function setMode(next: Mode) {
  mode.value = next
  try {
    localStorage.setItem('entriesMode', next)
  } catch {
    /* storage unavailable */
  }
}

function addEntry(eventName = '') {
  props.session.doc.transact(() => {
    const event = getOrCreateEvent(props.session, eventName)
    props.session.entries.push([
      createEntryMap({ event: event?.name ?? '', eventId: event?.id ?? '' }),
    ])
  })
}

function updateField(id: string, field: 'name' | 'percentage', value: string) {
  findMapById(props.session.entries, id)?.set(field, value)
}

function updateEvent(id: string, value: string) {
  setEntriesEvent(props.session, [id], value)
}

function updatePeople(id: string, people: string[]) {
  const map = findMapById(props.session.entries, id)
  if (!map) return
  props.session.doc.transact(() => {
    const names = people.map((name) => getOrCreatePerson(props.session, name))
    setEntryPeople(map, uniqueNames(names))
  })
}

function renameSection(section: Section, input: HTMLInputElement) {
  const next = input.value.trim()
  if (!next) {
    input.value = section.event
    return
  }
  if (next === section.event) return
  if (section.eventId) {
    renameEvent(props.session, section.eventId, next)
  } else {
    setEntriesEvent(props.session, section.entries.map((e) => e.id), next)
  }
}

function loadSampleShow() {
  const session = props.session
  if (!session.provider.synced) return
  session.doc.transact(() => {
    if (session.entries.length > 0) return
    for (const name of SAMPLE_PEOPLE) getOrCreatePerson(session, name)
    for (const name of DEFAULT_EVENT_TYPES) getOrCreateEvent(session, name)
    for (const sample of SAMPLE_ENTRIES) {
      const id = randomId()
      const event = getOrCreateEvent(session, sample.event)
      const people = sample.people.map((name) => getOrCreatePerson(session, name))
      session.entries.push([
        createEntryMap({ id, event: event?.name ?? '', eventId: event?.id ?? '', people }),
      ])
      session.show.push([createShowSlotMap(id)])
    }
  })
}
</script>

<template>
  <div class="stack">
    <div v-if="isEmpty" class="empty-state">
      <div class="empty-content">
        <div class="empty-icon">🎪</div>
        <h2 class="empty-title">No entries yet</h2>
        <p class="empty-desc">
          Add your acts, or load a sample show to try it out.
        </p>
        <div class="empty-actions">
          <AppButton @click="addEntry()">Add entry</AppButton>
          <AppButton variant="secondary" @click="loadSampleShow">
            Load sample
          </AppButton>
        </div>
      </div>
    </div>

    <template v-else>
      <div class="row bar">
        <p class="muted blurb">
          Enter acts and people. Use commas (or ; / new lines) between people.
          Press <kbd>Tab</kbd> to autofill a matching name.
        </p>
        <div class="switch" role="group" aria-label="Entry layout">
          <button
            type="button"
            class="switch-btn"
            :class="{ on: mode === 'list' }"
            @click="setMode('list')"
          >
            Flat list
          </button>
          <button
            type="button"
            class="switch-btn"
            :class="{ on: mode === 'byEvent' }"
            @click="setMode('byEvent')"
          >
            By event
          </button>
        </div>
      </div>

      <div v-if="mode === 'list'">
        <div class="table">
          <div class="thead hide-sm">
            <span>Name</span>
            <span>Event</span>
            <span>People</span>
            <span>Lock %</span>
            <span />
          </div>
          <div
            v-for="entry in entries"
            :key="entry.id"
            class="trow"
          >
            <label class="mobile-label">Name</label>
            <input
              class="field"
              :value="entry.name"
              placeholder="optional title"
              @input="updateField(entry.id, 'name', ($event.target as HTMLInputElement).value)"
            />
            <label class="mobile-label">Event</label>
            <EventInput
              :model-value="events.name(entry)"
              :options="eventOptions"
              placeholder="event type"
              @update:model-value="updateEvent(entry.id, $event)"
            />
            <label class="mobile-label">People</label>
            <PeopleInput
              :model-value="entry.people"
              :roster="roster"
              @update:model-value="updatePeople(entry.id, $event)"
            />
            <label class="mobile-label">Lock %</label>
            <input
              class="field"
              :value="entry.percentage"
              placeholder="%"
              @input="updateField(entry.id, 'percentage', ($event.target as HTMLInputElement).value)"
            />
            <button
              class="btn btn-ghost danger"
              type="button"
              @click="removeEntry(session, entry.id)"
            >
              Remove
            </button>
          </div>
        </div>
        <div class="row actions">
          <AppButton @click="addEntry()">Add entry</AppButton>
        </div>
      </div>

      <div v-else class="stack">
        <div
          v-for="section in eventSections"
          :key="section.key"
          class="panel section"
        >
          <div class="section-head">
            <label class="label">Event section</label>
            <input
              class="field event-title"
              :value="section.event"
              placeholder="Untitled event"
              enterkeyhint="done"
              @change="renameSection(section, $event.target as HTMLInputElement)"
              @keydown.enter="($event.target as HTMLInputElement).blur()"
            />
          </div>
          <div
            v-for="entry in section.entries"
            :key="entry.id"
            class="act"
          >
            <input
              class="field"
              :value="entry.name"
              placeholder="optional title"
              @input="updateField(entry.id, 'name', ($event.target as HTMLInputElement).value)"
            />
            <PeopleInput
              :model-value="entry.people"
              :roster="roster"
              @update:model-value="updatePeople(entry.id, $event)"
            />
            <button
              class="btn btn-ghost danger"
              type="button"
              @click="removeEntry(session, entry.id)"
            >
              Remove
            </button>
          </div>
          <AppButton variant="secondary" @click="addEntry(section.event)">
            Add act in section
          </AppButton>
        </div>
        <AppButton @click="addEntry('New event')">Add event section</AppButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* Empty state styles */
.empty-state {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 200px;
}
.empty-content {
  text-align: center;
  max-width: 320px;
}
.empty-icon {
  font-size: 2rem;
  margin-bottom: 10px;
}
.empty-title {
  font-size: 1.1rem;
  font-weight: 600;
  margin: 0 0 6px;
  color: var(--ink);
}
.empty-desc {
  color: var(--muted);
  margin: 0 0 16px;
  line-height: 1.4;
  font-size: 0.85rem;
}
.empty-actions {
  display: flex;
  gap: 8px;
  justify-content: center;
  flex-wrap: wrap;
}

.bar {
  justify-content: space-between;
  align-items: flex-start;
  gap: 6px;
}
.blurb {
  margin: 0;
  max-width: 34rem;
  line-height: 1.35;
  font-size: 0.8rem;
}
kbd {
  font-family: var(--font-mono);
  font-size: 0.75em;
  border: 1px solid var(--line);
  border-radius: 3px;
  padding: 1px 4px;
}
.switch {
  display: inline-flex;
  border: 1px solid var(--line);
  border-radius: 999px;
  overflow: hidden;
  flex-shrink: 0;
}
.switch-btn {
  border: 0;
  background: transparent;
  color: var(--muted);
  padding: 6px 10px;
  min-height: 32px;
  font-size: 0.8rem;
}
.switch-btn.on {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
  color: var(--ink);
}
.table {
  display: grid;
  gap: 1px;
  background: var(--line);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.thead,
.trow {
  display: grid;
  gap: 6px;
  background: var(--bg);
}
.trow {
  padding: 6px 8px;
}
.trow:last-child {
  border-bottom-left-radius: var(--radius);
  border-bottom-right-radius: var(--radius);
}
@media (min-width: 900px) {
  .thead,
  .trow {
    grid-template-columns: 1.1fr 1fr 1.4fr 0.55fr auto;
    align-items: start;
  }
  .mobile-label {
    display: none;
  }
}
@media (max-width: 899px) {
  .hide-sm {
    display: none;
  }
  .trow {
    padding: 8px;
  }
  .thead + .trow {
    border-top-left-radius: var(--radius);
    border-top-right-radius: var(--radius);
  }
  .mobile-label {
    font-size: 0.7rem;
    color: var(--muted);
    margin-bottom: 2px;
  }
}
.thead {
  border-radius: var(--radius) var(--radius) 0 0;
  color: var(--muted);
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 6px 8px;
}
.actions {
  margin-top: 8px;
}
.section {
  padding: 8px 10px;
}
.section-head {
  margin-bottom: 8px;
}
.event-title {
  font-weight: 600;
  padding: 6px 8px;
  font-size: 0.9rem;
}
.act {
  display: grid;
  gap: 6px;
  padding: 6px 0;
  border-bottom: 1px solid var(--line);
}
.act:last-child {
  border-bottom: 0;
}
@media (min-width: 700px) {
  .act {
    grid-template-columns: 1fr 1.4fr auto;
    align-items: center;
  }
}
.danger {
  color: var(--bad);
}
</style>
