<script setup lang="ts">
import { computed } from 'vue'
import {
  analyzeShow,
  flattenAndSort,
  getSeverity,
  type Conflict,
  type ShowAct,
} from '@/lib/analysis'
import {
  entryTitle,
  eventLookup,
  readLineup,
  type LiveSession,
} from '@/lib/session'
import { useDeepTick } from '@/lib/yjs'

const props = defineProps<{ session: LiveSession }>()

const tick = useDeepTick(props.session.entries, props.session.show, props.session.events)

const acts = computed<ShowAct[]>(() => {
  void tick.value
  const events = eventLookup(props.session.events)
  return readLineup(props.session).map(({ slotId, entry }) => {
    const event = events.name(entry)
    return {
      id: slotId,
      title: entryTitle(entry, event),
      event,
      people: entry.people,
    }
  })
})

const analysis = computed(() => analyzeShow(acts.value))

const peopleConflicts = computed<Conflict[]>(() =>
  flattenAndSort(analysis.value.byPerson),
)

const eventConflicts = computed<Conflict[]>(() =>
  flattenAndSort(analysis.value.byEvent),
)

function summarize(conflicts: Conflict[]) {
  let critical = 0
  let warning = 0
  for (const c of conflicts) {
    const severity = getSeverity(c.entriesBetween)
    if (severity === 'critical') critical++
    else if (severity === 'warning') warning++
  }
  return { critical, warning, total: conflicts.length }
}

const peopleSummary = computed(() => summarize(peopleConflicts.value))
const eventSummary = computed(() => summarize(eventConflicts.value))

function getTitle(index: number): string {
  return acts.value[index]?.title ?? `Entry ${index + 1}`
}
</script>

<template>
  <div class="stack">
    <p v-if="acts.length < 2" class="panel muted">
      Add at least two entries to the show to see conflict analysis.
    </p>

    <template v-else>
      <!-- People Conflicts Section -->
      <section class="section">
        <header class="section-header">
          <h3>People Conflicts</h3>
          <div class="badges" v-if="peopleSummary.total > 0">
            <span v-if="peopleSummary.critical" class="badge critical">{{ peopleSummary.critical }} critical</span>
            <span v-if="peopleSummary.warning" class="badge warning">{{ peopleSummary.warning }} warning</span>
          </div>
        </header>

        <p v-if="peopleConflicts.length === 0" class="muted empty">
          No one appears in more than one act.
        </p>

        <ul v-else class="conflict-list">
          <li
            v-for="conflict in peopleConflicts"
            :key="`${conflict.name}-${conflict.index}`"
            class="conflict-item"
            :class="getSeverity(conflict.entriesBetween)"
          >
            <span class="distance">{{ conflict.entriesBetween }}</span>
            <span class="name">{{ conflict.name }}</span>
            <span class="positions">
              #{{ conflict.index + 1 }} → #{{ conflict.nextIndex + 1 }}
            </span>
            <span class="entries muted">
              {{ getTitle(conflict.index) }} → {{ getTitle(conflict.nextIndex) }}
            </span>
          </li>
        </ul>
      </section>

      <!-- Event Conflicts Section -->
      <section class="section">
        <header class="section-header">
          <h3>Event Conflicts</h3>
          <div class="badges" v-if="eventSummary.total > 0">
            <span v-if="eventSummary.critical" class="badge critical">{{ eventSummary.critical }} critical</span>
            <span v-if="eventSummary.warning" class="badge warning">{{ eventSummary.warning }} warning</span>
          </div>
        </header>

        <p v-if="eventConflicts.length === 0" class="muted empty">
          No event appears more than once.
        </p>

        <ul v-else class="conflict-list">
          <li
            v-for="conflict in eventConflicts"
            :key="`${conflict.name}-${conflict.index}`"
            class="conflict-item"
            :class="getSeverity(conflict.entriesBetween)"
          >
            <span class="distance">{{ conflict.entriesBetween }}</span>
            <span class="name">{{ conflict.name }}</span>
            <span class="positions">
              #{{ conflict.index + 1 }} → #{{ conflict.nextIndex + 1 }}
            </span>
          </li>
        </ul>
      </section>

      <!-- Legend -->
      <div class="legend">
        <span class="legend-item">
          <span class="dot critical"></span> 0–1 between (critical)
        </span>
        <span class="legend-item">
          <span class="dot warning"></span> 2–3 between (warning)
        </span>
        <span class="legend-item">
          <span class="dot ok"></span> 4+ between (ok)
        </span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.section {
  background: color-mix(in srgb, var(--panel) 92%, black);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 10px 12px;
}

.section + .section {
  margin-top: 8px;
}

.section-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.section-header h3 {
  font-family: var(--font-sans);
  font-size: 0.85rem;
  font-weight: 600;
  margin: 0;
  color: var(--ink);
}

.badges {
  display: flex;
  gap: 6px;
}

.badge {
  font-size: 0.7rem;
  padding: 2px 6px;
  border-radius: 3px;
  font-weight: 500;
}

.badge.critical {
  background: color-mix(in srgb, var(--bad) 20%, transparent);
  color: var(--bad);
}

.badge.warning {
  background: color-mix(in srgb, var(--warn) 20%, transparent);
  color: var(--warn);
}

.empty {
  font-size: 0.8rem;
  margin: 0;
}

.conflict-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.conflict-item {
  display: grid;
  grid-template-columns: 32px 1fr auto;
  gap: 8px;
  align-items: baseline;
  padding: 4px 0;
  font-size: 0.8rem;
  border-top: 1px solid var(--line);
}

.conflict-item:first-child {
  border-top: none;
}

.conflict-item .distance {
  font-weight: 700;
  font-size: 0.85rem;
  font-family: var(--font-mono);
  text-align: center;
  padding: 2px 4px;
  border-radius: 3px;
}

.conflict-item.critical .distance {
  background: color-mix(in srgb, var(--bad) 25%, transparent);
  color: var(--bad);
}

.conflict-item.warning .distance {
  background: color-mix(in srgb, var(--warn) 20%, transparent);
  color: var(--warn);
}

.conflict-item.ok .distance {
  background: color-mix(in srgb, var(--ok) 15%, transparent);
  color: var(--ok);
}

.conflict-item .name {
  font-weight: 500;
  color: var(--ink);
}

.conflict-item .positions {
  font-family: var(--font-mono);
  font-size: 0.75rem;
  color: var(--muted);
  white-space: nowrap;
}

.conflict-item .entries {
  grid-column: 2 / -1;
  font-size: 0.75rem;
  margin-top: -2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.legend {
  display: flex;
  gap: 14px;
  font-size: 0.7rem;
  color: var(--muted);
  padding: 6px 0;
}

.legend-item {
  display: flex;
  align-items: center;
  gap: 4px;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dot.critical {
  background: var(--bad);
}

.dot.warning {
  background: var(--warn);
}

.dot.ok {
  background: var(--ok);
}
</style>
