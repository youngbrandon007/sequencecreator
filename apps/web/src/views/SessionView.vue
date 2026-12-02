<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import SessionChrome from '@/components/SessionChrome.vue'
import TransferBar from '@/components/TransferBar.vue'
import {
  connectLiveSession,
  type LiveSession,
} from '@/lib/session'
import AnalysisTab from '@/views/AnalysisTab.vue'
import EntriesTab from '@/views/EntriesTab.vue'
import EventsTab from '@/views/EventsTab.vue'
import LiveTab from '@/views/LiveTab.vue'
import PeopleTab from '@/views/PeopleTab.vue'
import ShowTab from '@/views/ShowTab.vue'
import type { SessionTab } from '@/router'

const props = defineProps<{
  code: string
  viewCode: string
  title: string | null
  tab: SessionTab
}>()

const emit = defineEmits<{
  leave: []
  'update:title': [title: string | null]
}>()

const router = useRouter()

const TABS: { id: SessionTab; label: string }[] = [
  { id: 'events', label: 'Events' },
  { id: 'people', label: 'People' },
  { id: 'entries', label: 'Entries' },
  { id: 'show', label: 'Show' },
  { id: 'analysis', label: 'Analysis' },
  { id: 'live', label: 'Live' },
]

function selectTab(id: SessionTab) {
  if (id !== props.tab) router.replace({ name: 'session', params: { code: props.code, tab: id } })
}

const transferKind = computed(() =>
  props.tab === 'people' || props.tab === 'events' || props.tab === 'entries' || props.tab === 'show'
    ? props.tab
    : null,
)
const session = shallowRef<LiveSession | null>(null)
const connected = ref(false)
const synced = ref(false)

let live: LiveSession | null = null

const status = computed(() => {
  if (!connected.value) return 'Disconnected'
  if (!synced.value) return 'Connected — syncing…'
  return 'Connected — live'
})

function onStatus({ status: s }: { status: string }) {
  connected.value = s === 'connected'
}

function onSync(s: boolean) {
  synced.value = s
}

onMounted(() => {
  live = connectLiveSession(props.code)
  session.value = live
  live.provider.on('status', onStatus)
  live.provider.on('sync', onSync)
})

function disconnect() {
  session.value = null
  if (!live) return
  live.provider.off('status', onStatus)
  live.provider.off('sync', onSync)
  live.destroy()
  live = null
}

onUnmounted(disconnect)

function leave() {
  disconnect()
  emit('leave')
}
</script>

<template>
  <div>
    <div class="topbar">
      <SessionChrome
        :code="code"
        :title="title"
        :status="status"
        :connected="connected && synced"
        :session="session"
        @leave="leave"
        @update:title="emit('update:title', $event)"
      />

      <nav class="tabs" aria-label="Session sections">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          :class="{ on: tab === t.id }"
          :aria-current="tab === t.id ? 'page' : undefined"
          @click="selectTab(t.id)"
        >
          {{ t.label }}
        </button>
      </nav>
      <TransferBar v-if="session && transferKind" :kind="transferKind" :session="session" />
    </div>

    <PeopleTab v-if="session && tab === 'people'" :session="session" />
    <EventsTab v-else-if="session && tab === 'events'" :session="session" />
    <EntriesTab v-else-if="session && tab === 'entries'" :session="session" />
    <ShowTab v-else-if="session && tab === 'show'" :session="session" />
    <AnalysisTab v-else-if="session && tab === 'analysis'" :session="session" />
    <LiveTab
      v-else-if="session && tab === 'live'"
      :session="session"
      :view-code="viewCode"
    />
  </div>
</template>

<style scoped>
/* Full-bleed, pinned bar: cancels the app-shell padding around it */
.topbar {
  position: sticky;
  top: 0;
  z-index: 5;
  margin: -12px -10px 10px;
  padding: 0 10px;
  background: var(--bg);
  border-bottom: 1px solid var(--line);
}
@media (min-width: 768px) {
  .topbar {
    margin: -16px -20px 12px;
    padding: 0 20px;
  }
}
.tabs {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.tabs button {
  min-width: 0;
  min-height: 40px;
  padding: 0 2px;
  border: 0;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  background: none;
  color: var(--muted);
  font-weight: 600;
  font-size: 0.8rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tabs button:hover {
  color: var(--ink);
}
.tabs button.on {
  color: var(--ink);
  border-bottom-color: var(--accent);
}
@media (min-width: 768px) {
  .tabs button {
    font-size: 0.875rem;
  }
}
</style>
