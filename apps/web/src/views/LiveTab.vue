<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  eventLookup,
  readLineup,
  readLivePosition,
  type EntrySnapshot,
  type LiveSession,
} from '@/lib/session'
import { useDeepTick } from '@/lib/yjs'

const props = defineProps<{
  session: LiveSession
  code: string
}>()

const tick = useDeepTick(
  props.session.show,
  props.session.entries,
  props.session.events,
  props.session.meta,
)

const showLineup = computed(() => {
  void tick.value
  return readLineup(props.session)
})

const events = computed(() => {
  void tick.value
  return eventLookup(props.session.events)
})

const totalItems = computed(() => showLineup.value.length)

const livePosition = computed(() => {
  void tick.value
  return readLivePosition(props.session.meta, totalItems.value)
})

function getEventName(entry: EntrySnapshot): string {
  return events.value.name(entry) || 'no event'
}

function setPosition(pos: number) {
  if (pos < 0 || pos >= totalItems.value || pos === livePosition.value) return
  props.session.meta.set('livePosition', pos)
}

function jumpTo(index: number, entry: EntrySnapshot) {
  if (index === livePosition.value) return
  const act = [getEventName(entry), entry.people.join(', ')].filter(Boolean).join(' — ')
  if (!window.confirm(`Are you sure? Jump every display to act ${index + 1}: ${act}?`)) return
  setPosition(index)
}

function goNext() {
  setPosition(livePosition.value + 1)
}

function goPrevious() {
  setPosition(livePosition.value - 1)
}

function reset() {
  if (livePosition.value === 0) return
  if (!window.confirm('Are you sure? This moves every display back to the first act.')) return
  setPosition(0)
}

const listRef = ref<HTMLElement | null>(null)

watch(livePosition, async () => {
  await nextTick()
  listRef.value
    ?.querySelector('.band.now')
    ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
})

const router = useRouter()

const displayUrl = computed(() => {
  const { href } = router.resolve({ name: 'display', params: { code: props.code } })
  return new URL(href, location.origin).toString()
})

const copied = ref(false)

function openDisplay() {
  window.open(displayUrl.value, '_blank')
}

function copyDisplayLink() {
  const url = displayUrl.value
  const done = () => {
    copied.value = true
    setTimeout(() => (copied.value = false), 1500)
  }
  const fallback = () => window.prompt('Copy this link:', url)
  if (!navigator.clipboard) {
    fallback()
    return
  }
  navigator.clipboard.writeText(url).then(done, fallback)
}

function onKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
  const onButton = !!target?.closest('button, a')
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowDown':
    case 'PageDown':
      goNext()
      break
    case ' ':
      if (onButton) return
      goNext()
      break
    case 'ArrowLeft':
    case 'ArrowUp':
    case 'PageUp':
      goPrevious()
      break
    case 'Home':
      reset()
      break
    default:
      return
  }
  event.preventDefault()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="live">
    <div class="display-bar">
      <span class="display-label">Stage display</span>
      <button class="btn btn-secondary small" type="button" @click="openDisplay">Open</button>
      <button class="btn btn-secondary small" type="button" @click="copyDisplayLink">
        {{ copied ? 'Copied' : 'Copy link' }}
      </button>
      <span class="keys muted">← → or Space to step</span>
    </div>

    <div v-if="totalItems" ref="listRef" class="bands">
      <div
        v-for="(item, index) in showLineup"
        :key="item.slotId"
        class="band"
        :class="{ now: index === livePosition, past: index < livePosition }"
      >
        <button
          type="button"
          class="num"
          :disabled="index === livePosition"
          :aria-label="index === livePosition ? `Act ${index + 1}, on stage now` : `Jump to act ${index + 1}`"
          :title="index === livePosition ? 'On stage now' : 'Jump to this act'"
          @click="jumpTo(index, item.entry)"
        >
          <span v-if="index === livePosition" class="now-tag">Now</span>
          {{ index + 1 }}
        </button>
        <span class="event">
          {{ getEventName(item.entry) }}
          <span v-if="item.entry.name.trim()" class="entry-name">{{ item.entry.name }}</span>
        </span>
        <span class="people">
          <template v-for="(person, i) in item.entry.people" :key="person">
            <span class="p">{{ person }}<span v-if="i < item.entry.people.length - 1" class="sep"> ·</span></span>{{ ' ' }}
          </template>
        </span>
      </div>
    </div>
    <p v-else class="muted empty">
      The show is empty. Add acts on the Show tab to run it here.
    </p>

    <div class="controls" role="group" aria-label="Show controls">
      <span class="position">
        <strong>{{ totalItems ? livePosition + 1 : 0 }}</strong> / {{ totalItems }}
      </span>
      <button
        class="ctrl reset"
        type="button"
        :disabled="livePosition === 0"
        title="Back to the first act"
        @click="reset"
      >
        Reset
      </button>
      <button
        class="ctrl"
        type="button"
        :disabled="livePosition <= 0"
        aria-label="Previous act"
        @click="goPrevious"
      >
        ◀
      </button>
      <button
        class="ctrl next"
        type="button"
        :disabled="livePosition >= totalItems - 1"
        aria-label="Next act"
        @click="goNext"
      >
        Next ▶
      </button>
    </div>
  </div>
</template>

<style scoped>
.live {
  /* Room so the floating controls never cover the last act */
  padding-bottom: 88px;
}

.display-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
}

.display-label {
  font-weight: 600;
  font-size: 0.85rem;
  margin-right: 4px;
}

.btn.small {
  min-height: 32px;
  padding: 0 10px;
  font-size: 0.8rem;
}

.keys {
  margin-left: auto;
  font-size: 0.75rem;
}

@media (hover: none) {
  .keys {
    display: none;
  }
}

.bands {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--line);
}

.band {
  display: grid;
  grid-template-columns: 3.6rem minmax(0, 1fr);
  grid-template-areas:
    'num event'
    'num people';
  align-items: center;
  column-gap: 10px;
  width: 100%;
  min-height: 56px;
  padding: 6px 12px 6px 6px;
  border: 0;
  border-bottom: 1px solid var(--line);
  background: none;
  color: var(--ink);
  text-align: left;
  scroll-margin: 12px 0 96px;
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
  justify-content: center;
  min-width: var(--touch);
  min-height: var(--touch);
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.04);
  font-family: var(--font-mono);
  font-size: 1.1rem;
  font-weight: 700;
  line-height: 1;
  color: var(--muted);
}

.now-tag {
  font-family: var(--font-sans);
  font-size: 0.6rem;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  margin-bottom: 2px;
}

.num:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--ink);
}

.num:disabled {
  cursor: default;
}

.now .num {
  border-color: transparent;
  background: none;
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

.entry-name {
  margin-left: 6px;
  font-weight: 500;
  color: var(--muted);
}

.now .entry-name {
  color: rgba(0, 0, 0, 0.55);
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
  color: var(--muted);
}

.now .sep {
  color: rgba(0, 0, 0, 0.4);
}

@media (min-width: 768px) {
  .band {
    grid-template-columns: 3.8rem minmax(0, 1fr) minmax(0, 2.2fr);
    grid-template-areas: 'num event people';
    min-height: 60px;
  }

  .event,
  .people {
    font-size: 1.15rem;
  }
}

.empty {
  padding: 24px 0;
  text-align: center;
}

.controls {
  position: fixed;
  right: max(12px, env(safe-area-inset-right));
  bottom: max(12px, env(safe-area-inset-bottom));
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--bg-elevated);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
}

.position {
  padding: 0 6px;
  font-family: var(--font-mono);
  font-size: 0.85rem;
  color: var(--muted);
  white-space: nowrap;
}

.position strong {
  font-size: 1.1rem;
  color: var(--ink);
}

.ctrl {
  min-width: var(--touch);
  min-height: var(--touch);
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--ink);
  font-weight: 700;
  font-size: 0.95rem;
}

.ctrl:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.ctrl.reset {
  border: 0;
  background: none;
  color: var(--muted);
  font-weight: 600;
  font-size: 0.8rem;
  padding: 0 6px;
}

.ctrl.next {
  min-width: 96px;
  border-color: var(--accent);
  background: var(--accent);
  color: var(--accent-ink);
}
</style>
