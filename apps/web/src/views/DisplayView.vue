<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import {
  connectLiveSession,
  eventLookup,
  readLineupBeats,
  readLivePosition,
  type EntrySnapshot,
  type LineupBeat,
  type LiveSession,
} from '@/lib/session'
import { observeDeepAll } from '@/lib/yjs'
import { vFitGroup } from '@/lib/fit'

const ROWS = 6

const props = defineProps<{
  code: string
}>()

const session = shallowRef<LiveSession | null>(null)
const connected = ref(false)
const synced = ref(false)
const tick = shallowRef(0)

let live: LiveSession | null = null
let stopObserving: (() => void) | null = null
let wakeLock: WakeLockSentinel | null = null

async function acquireWakeLock() {
  if (document.visibilityState !== 'visible') return
  if (!('wakeLock' in navigator) || !navigator.wakeLock) return
  if (wakeLock && !wakeLock.released) return
  try {
    wakeLock = await navigator.wakeLock.request('screen')
  } catch {
    /* unsupported or blocked without user interaction */
  }
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    void acquireWakeLock()
  }
}

function onStatus({ status: s }: { status: string }) {
  connected.value = s === 'connected'
}

function onSync(s: boolean) {
  synced.value = s
}

const showBeats = computed(() => {
  void tick.value
  return session.value ? readLineupBeats(session.value) : []
})

const events = computed(() => {
  void tick.value
  return session.value ? eventLookup(session.value.events) : null
})

const totalItems = computed(() => showBeats.value.length)

const livePosition = computed(() => {
  void tick.value
  return session.value ? readLivePosition(session.value.meta, totalItems.value) : 0
})

const rows = computed(() => {
  const pos = livePosition.value
  return Array.from({ length: ROWS }, (_, i) => ({
    index: i,
    number: pos + i + 1,
    beat: (showBeats.value[pos + i] ?? null) as LineupBeat | null,
  }))
})

function getEventName(entry: EntrySnapshot): string {
  return (events.value?.name(entry) ?? entry.event) || 'no event'
}

onMounted(() => {
  live = connectLiveSession(props.code)
  session.value = live
  live.provider.on('status', onStatus)
  live.provider.on('sync', onSync)
  stopObserving = observeDeepAll(
    [live.show, live.meta, live.events, live.entries],
    () => tick.value++,
  )
  void acquireWakeLock()
  document.addEventListener('visibilitychange', onVisibilityChange)
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  void wakeLock?.release().catch(() => {})
  wakeLock = null
  stopObserving?.()
  stopObserving = null
  if (!live) return
  live.provider.off('status', onStatus)
  live.provider.off('sync', onSync)
  live.destroy()
  live = null
  session.value = null
})

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {})
  } else {
    document.documentElement.requestFullscreen?.().catch(() => {})
  }
}
</script>

<template>
  <div class="display-view" @dblclick="toggleFullscreen">
    <div class="status-bar">
      <span class="status-dot" :class="{ on: connected && synced }" />
      <span v-if="!connected">Disconnected</span>
      <span v-else-if="!synced">Syncing…</span>
      <span v-else>Live</span>
      <span v-if="totalItems > 0" class="position-badge">
        {{ livePosition + 1 }} / {{ totalItems }}
      </span>
      <RouterLink class="review-link" :to="{ name: 'view', params: { code } }">
        Full show
      </RouterLink>
    </div>

    <!-- One shared font-size for every band; v-fit-group shrinks it to fit width + height. -->
    <div
      v-fit-group
      class="bands"
      data-fit-max="72"
      :style="{ '--rows': ROWS }"
    >
      <div
        v-for="row in rows"
        :key="row.beat?.items.map((item) => item.slotId).join('+') ?? `empty-${row.index}`"
        class="band"
        :class="{ now: row.index === 0 && row.beat }"
      >
        <template v-if="row.beat">
          <div class="num" aria-hidden="true">
            <span v-if="row.index === 0" class="now-tag">Now</span>
            {{ row.number }}
          </div>
          <div class="text" data-fit>
            <div
              v-for="item in row.beat.items"
              :key="item.slotId"
              class="beat-act"
            >
              <div class="event" data-fit="x">{{ getEventName(item.entry) }}</div>
              <div v-if="item.entry.people.length" class="people" data-fit="x">
                <template v-for="(person, i) in item.entry.people" :key="person">
                  <span class="p"
                    >{{ person
                    }}<span v-if="i < item.entry.people.length - 1" class="sep"> ·</span></span
                  >{{ ' ' }}
                </template>
              </div>
            </div>
          </div>
        </template>
        <div
          v-else-if="row.index === 0 || rows[row.index - 1]?.beat"
          class="text end"
          data-fit
        >
          <div data-fit="x">{{ totalItems ? 'End of show' : 'Ready' }}</div>
        </div>
      </div>
    </div>

    <div class="fullscreen-hint">Double-click for fullscreen</div>
  </div>
</template>

<style scoped>
.display-view {
  position: fixed;
  inset: 0;
  background: #000;
  color: #fff;
  overflow: hidden;
  font-family: var(--font-sans), -apple-system, BlinkMacSystemFont, sans-serif;
  --accent: #7cc4ff;
  --dim: rgba(255, 255, 255, 0.5);
}

.status-bar {
  position: absolute;
  top: 1.2vh;
  left: 1.6vw;
  right: 1.6vw;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 0.6vw;
  font-size: 1.8vh;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--dim);
  pointer-events: none;
}

.status-dot {
  width: 1.1vh;
  height: 1.1vh;
  border-radius: 50%;
  background: #f07178;
}

.status-dot.on {
  background: #3ecf8e;
}

.position-badge {
  margin-left: auto;
  font-family: var(--font-mono), monospace;
  font-size: 2.2vh;
  letter-spacing: 0;
}

.review-link {
  pointer-events: auto;
  margin-left: 1.2vw;
  font-size: 1.6vh;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--dim);
  text-decoration: none;
}

.review-link:hover {
  color: #fff;
}

.fullscreen-hint {
  position: absolute;
  bottom: 1vh;
  right: 1.4vw;
  font-size: 1.5vh;
  color: rgba(255, 255, 255, 0.28);
  pointer-events: none;
}

:fullscreen .fullscreen-hint {
  display: none;
}

.bands {
  height: 100%;
  display: grid;
  grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
  padding: 4.5vh 0 2.5vh;
  /* Starting size; v-fit-group overwrites this in px so em children scale. */
  font-size: 32px;
  line-height: 1.05;
}

.band {
  min-height: 0;
  min-width: 0;
  display: flex;
  align-items: stretch;
  gap: 0.45em;
  padding: 0.35em 2vw;
  box-sizing: border-box;
}

.band:nth-child(even):not(.now) {
  background: rgba(255, 255, 255, 0.08);
}

.band.now {
  background: #ffd400;
  color: #000;
}

.num {
  flex: 0 0 auto;
  min-width: 1.35em;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-end;
  font-family: var(--font-mono), monospace;
  font-size: 0.88em;
  font-weight: 700;
  line-height: 1;
  color: var(--dim);
}

.now-tag {
  font-family: var(--font-sans), sans-serif;
  font-size: 0.4em;
  font-weight: 800;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  margin-bottom: 0.12em;
}

.now .num {
  color: rgba(0, 0, 0, 0.55);
}

.text {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 0.2em;
  font-weight: 800;
  font-size: 1em;
  line-height: 1.12;
}

.beat-act {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.6fr);
  align-items: center;
  column-gap: 0.65em;
  min-width: 0;
}

.event {
  min-width: 0;
  overflow: hidden;
  color: var(--accent);
}

.now .event {
  color: rgba(0, 0, 0, 0.62);
}

.people {
  min-width: 0;
  overflow: hidden;
}

.p {
  white-space: nowrap;
}

.sep {
  color: var(--dim);
}

.now .sep {
  color: rgba(0, 0, 0, 0.4);
}

.end {
  display: flex;
  align-items: center;
  color: var(--dim);
}
</style>
