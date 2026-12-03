<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import {
  connectLiveSession,
  eventLookup,
  readLineupBeats,
  readLivePosition,
  type EntrySnapshot,
  type LiveSession,
} from '@/lib/session'
import { observeDeepAll } from '@/lib/yjs'

const props = defineProps<{
  code: string
}>()

const session = shallowRef<LiveSession | null>(null)
const connected = ref(false)
const synced = ref(false)
const tick = shallowRef(0)
const listRef = ref<HTMLElement | null>(null)

let live: LiveSession | null = null
let stopObserving: (() => void) | null = null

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

function getEventName(entry: EntrySnapshot): string {
  return (events.value?.name(entry) ?? entry.event) || 'no event'
}

watch(livePosition, async () => {
  await nextTick()
  listRef.value
    ?.querySelector('.band.now')
    ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
})

onMounted(() => {
  live = connectLiveSession(props.code)
  session.value = live
  live.provider.on('status', onStatus)
  live.provider.on('sync', onSync)
  stopObserving = observeDeepAll(
    [live.show, live.meta, live.events, live.entries],
    () => tick.value++,
  )
})

onUnmounted(() => {
  stopObserving?.()
  stopObserving = null
  if (!live) return
  live.provider.off('status', onStatus)
  live.provider.off('sync', onSync)
  live.destroy()
  live = null
  session.value = null
})
</script>

<template>
  <div class="review">
    <header class="top">
      <div class="status">
        <span class="status-dot" :class="{ on: connected && synced }" />
        <span v-if="!connected">Disconnected</span>
        <span v-else-if="!synced">Syncing…</span>
        <span v-else>Live</span>
      </div>
      <div class="position">
        <strong>{{ totalItems ? livePosition + 1 : 0 }}</strong> / {{ totalItems }}
      </div>
      <RouterLink class="display-link" :to="{ name: 'display', params: { code } }">
        Stage display
      </RouterLink>
    </header>

    <div v-if="totalItems" ref="listRef" class="bands">
      <div
        v-for="(beat, index) in showBeats"
        :key="beat.items.map((item) => item.slotId).join('+')"
        class="band"
        :class="{ now: index === livePosition, past: index < livePosition }"
      >
        <div class="num">
          <span v-if="index === livePosition" class="now-tag">Now</span>
          {{ index + 1 }}
        </div>
        <div class="beat-acts">
          <div v-for="item in beat.items" :key="item.slotId" class="beat-act">
            <div class="event">{{ getEventName(item.entry) }}</div>
            <div class="people">
              <template v-for="(person, i) in item.entry.people" :key="person">
                <span class="p"
                  >{{ person
                  }}<span v-if="i < item.entry.people.length - 1" class="sep"> ·</span></span
                >{{ ' ' }}
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
    <p v-else class="empty">The show is empty.</p>
  </div>
</template>

<style scoped>
.review {
  min-height: 100dvh;
  background: #0f1419;
  color: #f2f5f8;
  font-family: var(--font-sans), -apple-system, BlinkMacSystemFont, sans-serif;
  --accent: #7cc4ff;
  --line: rgba(255, 255, 255, 0.12);
  --dim: rgba(255, 255, 255, 0.55);
}

.top {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 12px 14px;
  padding-top: max(12px, env(safe-area-inset-top));
  border-bottom: 1px solid var(--line);
  background: rgba(15, 20, 25, 0.94);
  backdrop-filter: blur(8px);
}

.status {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--dim);
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #f07178;
}

.status-dot.on {
  background: #3ecf8e;
}

.position {
  font-family: var(--font-mono), monospace;
  font-size: 0.95rem;
  color: var(--dim);
}

.position strong {
  color: #fff;
  font-size: 1.1rem;
}

.display-link {
  margin-left: auto;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--accent);
  text-decoration: none;
}

.display-link:hover {
  text-decoration: underline;
}

.bands {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--line);
  padding-bottom: max(24px, env(safe-area-inset-bottom));
}

.band {
  display: grid;
  grid-template-columns: 3.4rem minmax(0, 1fr);
  grid-template-areas: 'num acts';
  align-items: center;
  column-gap: 10px;
  min-height: 56px;
  padding: 8px 14px 8px 8px;
  border-bottom: 1px solid var(--line);
  scroll-margin: 72px 0 24px;
}

.beat-acts {
  grid-area: acts;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.beat-act {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas:
    'event'
    'people';
  align-items: baseline;
}

.band:nth-child(even):not(.now) {
  background: rgba(255, 255, 255, 0.04);
}

.band.past {
  opacity: 0.45;
}

.band.now {
  background: #ffd400;
  color: #000;
  border-bottom-color: #ffd400;
}

.num {
  grid-area: num;
  justify-self: end;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-family: var(--font-mono), monospace;
  font-size: 1.05rem;
  font-weight: 700;
  line-height: 1;
  color: var(--dim);
}

.now-tag {
  font-family: var(--font-sans), sans-serif;
  font-size: 0.6rem;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  margin-bottom: 2px;
}

.now .num {
  color: rgba(0, 0, 0, 0.6);
}

.event {
  grid-area: event;
  min-width: 0;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--accent);
}

.now .event {
  color: rgba(0, 0, 0, 0.65);
}

.people {
  grid-area: people;
  min-width: 0;
  font-weight: 700;
  font-size: 1.05rem;
  line-height: 1.25;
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

.empty {
  margin: 0;
  padding: 40px 16px;
  text-align: center;
  color: var(--dim);
}

@media (min-width: 768px) {
  .band {
    grid-template-columns: 3.6rem minmax(0, 1fr);
    min-height: 60px;
  }

  .beat-act {
    grid-template-columns: minmax(0, 1fr) minmax(0, 2.2fr);
    grid-template-areas: 'event people';
  }

  .event,
  .people {
    font-size: 1.15rem;
  }
}
</style>
