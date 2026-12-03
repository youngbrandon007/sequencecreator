<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import EventInput from '@/components/EventInput.vue'
import PeopleInput from '@/components/PeopleInput.vue'
import SortSelect from '@/components/SortSelect.vue'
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
import {
  compareLocale,
  compareNumber,
  readSortPref,
  writeSortPref,
} from '@/lib/sort-pref'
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
    return localStorage.getItem('entriesMode') === 'list' ? 'list' : 'byEvent'
  } catch {
    return 'byEvent'
  }
}

const ENTRY_SORT = [
  'added',
  'event-asc',
  'people-asc',
  'people-count-desc',
] as const
type EntrySort = (typeof ENTRY_SORT)[number]

const mode = ref<Mode>(readSavedMode())
const draftEvent = ref('')
const draftPeople = ref<string[]>([])
const sortMode = ref<EntrySort>(readSortPref('entriesSort', 'added', ENTRY_SORT))

watch(sortMode, (value) => writeSortPref('entriesSort', value))

const sortOptions = [
  { value: 'added', label: 'Added order' },
  { value: 'event-asc', label: 'Event A–Z' },
  { value: 'people-asc', label: 'People A–Z' },
  { value: 'people-count-desc', label: 'Most people' },
]

const tick = useDeepTick(
  props.session.entries,
  props.session.events,
  props.session.people,
)

const events = computed(() => {
  void tick.value
  return eventLookup(props.session.events)
})

function eventNameOf(entry: EntrySnapshot): string {
  return events.value.name(entry) || entry.event.trim() || 'Untitled event'
}

function peopleKey(entry: EntrySnapshot): string {
  return entry.people.join(', ')
}

/** Same event + same people (order-insensitive); empty acts are ignored. */
function duplicateKey(entry: EntrySnapshot): string | null {
  if (entry.people.length === 0) return null
  const event = events.value.resolve(entry)
  const eventPart = event?.id ?? `name:${nameKey(eventNameOf(entry))}`
  const peoplePart = entry.people.map(nameKey).sort().join('\0')
  return `${eventPart}\0${peoplePart}`
}

const duplicateIds = computed(() => {
  void tick.value
  const groups = new Map<string, string[]>()
  for (const entry of props.session.entries.toArray().map((m) => readEntry(m))) {
    const key = duplicateKey(entry)
    if (!key) continue
    const ids = groups.get(key)
    if (ids) ids.push(entry.id)
    else groups.set(key, [entry.id])
  }
  const dupes = new Set<string>()
  for (const ids of groups.values()) {
    if (ids.length < 2) continue
    for (const id of ids) dupes.add(id)
  }
  return dupes
})

function compareEntries(a: EntrySnapshot, b: EntrySnapshot): number {
  switch (sortMode.value) {
    case 'event-asc':
      return compareLocale(eventNameOf(a), eventNameOf(b)) || compareLocale(peopleKey(a), peopleKey(b))
    case 'people-asc':
      return compareLocale(peopleKey(a), peopleKey(b)) || compareLocale(eventNameOf(a), eventNameOf(b))
    case 'people-count-desc':
      return (
        compareNumber(b.people.length, a.people.length) ||
        compareLocale(peopleKey(a), peopleKey(b))
      )
    default:
      return 0
  }
}

const entries = computed(() => {
  void tick.value
  const list = props.session.entries.toArray().map((m) => readEntry(m))
  if (sortMode.value === 'added') return list
  return [...list].sort(compareEntries)
})

const eventOptions = computed(() => {
  void tick.value
  const fromSession = props.session.events
    .toArray()
    .map((m) => readEvent(m).name)
    .filter(Boolean)
  return uniqueNames([...DEFAULT_EVENT_TYPES, ...fromSession]).sort((a, b) =>
    a.localeCompare(b),
  )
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
  const list = [...sections.values()]
  if (sortMode.value !== 'added') {
    list.sort((a, b) => compareLocale(a.event, b.event))
    for (const section of list) {
      section.entries = [...section.entries].sort(compareEntries)
    }
  }
  return list
})

function setMode(next: Mode) {
  mode.value = next
  try {
    localStorage.setItem('entriesMode', next)
  } catch {
    /* storage unavailable */
  }
}

function addEntry(eventName = '', people: string[] = []) {
  props.session.doc.transact(() => {
    const event = getOrCreateEvent(props.session, eventName)
    const names = people.map((name) => getOrCreatePerson(props.session, name))
    props.session.entries.push([
      createEntryMap({
        event: event?.name ?? '',
        eventId: event?.id ?? '',
        people: uniqueNames(names),
      }),
    ])
  })
}

function submitDraft() {
  const eventName = draftEvent.value.trim()
  const people = draftPeople.value
  if (!eventName && people.length === 0) return
  addEntry(eventName || 'New event', people)
  draftPeople.value = []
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

function renameSection(section: Section, nextName: string) {
  const next = nextName.trim()
  if (!next || nameKey(next) === nameKey(section.event)) return
  if (section.eventId) {
    renameEvent(props.session, section.eventId, next)
  } else {
    setEntriesEvent(
      props.session,
      section.entries.map((e) => e.id),
      next,
    )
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
    <div class="bar">
      <div class="bar-row">
        <div class="switch" role="group" aria-label="Entry layout">
          <button
            type="button"
            class="switch-btn"
            :class="{ on: mode === 'byEvent' }"
            @click="setMode('byEvent')"
          >
            By event
          </button>
          <button
            type="button"
            class="switch-btn"
            :class="{ on: mode === 'list' }"
            @click="setMode('list')"
          >
            Flat list
          </button>
        </div>
        <SortSelect v-model="sortMode" :options="sortOptions" />
      </div>
      <p class="muted blurb">
        Use commas between people. <kbd>Tab</kbd> autofills;
        <kbd>Enter</kbd> adds the entry.
      </p>
    </div>

    <form class="add-row" @submit.prevent="submitDraft">
      <EventInput
        v-model="draftEvent"
        :options="eventOptions"
        placeholder="Event"
      />
      <PeopleInput
        v-model="draftPeople"
        compact
        :roster="roster"
        placeholder="People"
      />
      <AppButton type="submit">Add</AppButton>
    </form>

    <div v-if="isEmpty" class="empty-state">
      <div class="empty-content">
        <div class="empty-icon">🎪</div>
        <h2 class="empty-title">No entries yet</h2>
        <p class="empty-desc">
          Pick an event and people above, or load a sample show.
        </p>
        <div class="empty-actions">
          <AppButton variant="secondary" @click="loadSampleShow">
            Load sample
          </AppButton>
        </div>
      </div>
    </div>

    <div v-else-if="mode === 'list'" class="list-mode">
      <div class="table">
        <div class="thead">
          <span>Event</span>
          <span>People</span>
          <span class="thr-actions" />
        </div>
        <div
          v-for="entry in entries"
          :key="entry.id"
          class="trow"
        >
          <EventInput
            :model-value="events.name(entry)"
            :options="eventOptions"
            placeholder="Event"
            @update:model-value="updateEvent(entry.id, $event)"
          />
          <PeopleInput
            compact
            :model-value="entry.people"
            :roster="roster"
            @update:model-value="updatePeople(entry.id, $event)"
          />
          <div class="row-actions">
            <span
              v-if="duplicateIds.has(entry.id)"
              class="dup-warn"
              title="Same event and people as another entry"
            >
              Duplicate
            </span>
            <button
              class="btn btn-ghost danger remove"
              type="button"
              aria-label="Remove entry"
              @click="removeEntry(session, entry.id)"
            >
              <span class="remove-x" aria-hidden="true">×</span>
              <span class="remove-label">Remove</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-else class="by-event">
      <section
        v-for="section in eventSections"
        :key="section.key"
        class="section"
      >
        <header class="section-head">
          <EventInput
            class="section-event"
            variant="heading"
            :model-value="section.event"
            :options="eventOptions"
            placeholder="Untitled event"
            @update:model-value="renameSection(section, $event)"
          />
          <span class="section-count">
            {{ section.entries.length }}
            {{ section.entries.length === 1 ? 'act' : 'acts' }}
          </span>
        </header>

        <div class="acts">
          <div
            v-for="entry in section.entries"
            :key="entry.id"
            class="act"
          >
            <PeopleInput
              compact
              :model-value="entry.people"
              :roster="roster"
              @update:model-value="updatePeople(entry.id, $event)"
            />
            <div class="row-actions">
              <span
                v-if="duplicateIds.has(entry.id)"
                class="dup-warn"
                title="Same event and people as another entry"
              >
                Duplicate
              </span>
              <button
                class="btn btn-ghost danger remove"
                type="button"
                aria-label="Remove act"
                @click="removeEntry(session, entry.id)"
              >
                <span class="remove-x" aria-hidden="true">×</span>
                <span class="remove-label">Remove</span>
              </button>
            </div>
          </div>
        </div>

        <button
          class="add-in-section"
          type="button"
          @click="addEntry(section.event)"
        >
          + Add act
        </button>
      </section>

      <AppButton @click="addEntry('New event')">Add event</AppButton>
    </div>
  </div>
</template>

<style scoped>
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

.add-row {
  display: grid;
  grid-template-columns: minmax(6rem, 0.9fr) minmax(0, 1.4fr) auto;
  gap: 6px;
  align-items: start;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--accent) 6%, transparent);
}

.bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bar-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}
.blurb {
  margin: 0;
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
  padding: 6px 12px;
  min-height: 36px;
  font-size: 0.8rem;
  font-weight: 600;
}
.switch-btn.on {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
  color: var(--ink);
}

.table {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}
.thead,
.trow {
  display: grid;
  grid-template-columns: minmax(5.5rem, 0.85fr) minmax(0, 1.4fr) auto;
  gap: 6px;
  align-items: start;
  padding: 6px 8px;
  background: var(--bg);
}
.thead {
  color: var(--muted);
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  border-bottom: 1px solid var(--line);
  background: rgba(255, 255, 255, 0.02);
}
.trow + .trow {
  border-top: 1px solid var(--line);
}
.thr-actions {
  width: 2.5rem;
}

.row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-height: var(--touch);
}

.dup-warn {
  flex-shrink: 0;
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--warn);
  line-height: 1.1;
  white-space: nowrap;
}

.remove {
  flex-shrink: 0;
  width: 2.5rem;
  min-width: 2.5rem;
  min-height: var(--touch);
  padding: 0;
}
.remove-x {
  font-size: 1.35rem;
  line-height: 1;
  font-weight: 500;
}
.remove-label {
  display: none;
}

.by-event {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.section {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
  background: rgba(255, 255, 255, 0.02);
}

.section-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px 8px;
  border-bottom: 1px solid var(--line);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}

.section-event {
  flex: 1;
  min-width: 0;
}

.section-count {
  flex-shrink: 0;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.acts {
  display: flex;
  flex-direction: column;
}

.act {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  align-items: start;
  padding: 6px 8px 6px 12px;
}
.act + .act {
  border-top: 1px solid var(--line);
}

.add-in-section {
  display: block;
  width: 100%;
  margin: 0;
  padding: 10px 12px;
  border: 0;
  border-top: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
  font-size: 0.85rem;
  font-weight: 600;
  text-align: left;
}
.add-in-section:hover {
  color: var(--ink);
  background: rgba(255, 255, 255, 0.03);
}

.danger {
  color: var(--bad);
}

@media (max-width: 699px) {
  .blurb {
    display: none;
  }
  .bar-row {
    justify-content: stretch;
  }
  .switch {
    width: 100%;
  }
  .switch-btn {
    flex: 1;
  }
  .add-row {
    grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.2fr) auto;
    padding: 6px;
  }
  .thead {
    display: none;
  }
  .trow,
  .act {
    padding-top: 4px;
    padding-bottom: 4px;
  }
}

@media (min-width: 700px) {
  .act .remove {
    width: auto;
    min-width: 0;
    padding: 0 8px;
  }
  .act .remove-x {
    display: none;
  }
  .act .remove-label {
    display: inline;
  }
}

@media (min-width: 900px) {
  .thead,
  .trow {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr) auto;
  }
  .trow .remove {
    width: auto;
    min-width: 0;
    padding: 0 8px;
  }
  .trow .remove-x {
    display: none;
  }
  .trow .remove-label {
    display: inline;
  }
}
</style>
