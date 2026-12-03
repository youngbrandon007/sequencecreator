<script setup lang="ts">
import QRCode from 'qrcode'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  eventLookup,
  readLineupBeats,
  readLivePosition,
  type EntrySnapshot,
  type LineupBeat,
  type LiveSession,
} from '@/lib/session'
import { useDeepTick } from '@/lib/yjs'

const props = defineProps<{
  session: LiveSession
  viewCode: string
}>()

const tick = useDeepTick(
  props.session.show,
  props.session.entries,
  props.session.events,
  props.session.meta,
)

const showBeats = computed(() => {
  void tick.value
  return readLineupBeats(props.session)
})

const events = computed(() => {
  void tick.value
  return eventLookup(props.session.events)
})

const totalItems = computed(() => showBeats.value.length)

const livePosition = computed(() => {
  void tick.value
  return readLivePosition(props.session.meta, totalItems.value)
})

function getEventName(entry: EntrySnapshot): string {
  return events.value.name(entry) || 'no event'
}

function beatLabel(beat: LineupBeat): string {
  return beat.items
    .map((item) =>
      [getEventName(item.entry), item.entry.people.join(', ')].filter(Boolean).join(' — '),
    )
    .join(' + ')
}

function setPosition(pos: number) {
  if (pos < 0 || pos >= totalItems.value || pos === livePosition.value) return
  props.session.meta.set('livePosition', pos)
}

function jumpTo(index: number, beat: LineupBeat) {
  if (index === livePosition.value) return
  const act = beatLabel(beat)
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

const showOrderUrl = computed(() => {
  const { href } = router.resolve({ name: 'view', params: { code: props.viewCode } })
  return new URL(href, location.origin).toString()
})

const showOrderShort = computed(() => {
  try {
    const url = new URL(showOrderUrl.value)
    return `${url.host}${url.pathname}`
  } catch {
    return showOrderUrl.value
  }
})

const displayUrl = computed(() => {
  const { href } = router.resolve({ name: 'display', params: { code: props.viewCode } })
  return new URL(href, location.origin).toString()
})

const qrDataUrl = ref('')
const shareOpen = ref(false)
const copiedShow = ref(false)
const copiedDisplay = ref(false)

watch(
  showOrderUrl,
  async (url) => {
    try {
      qrDataUrl.value = await QRCode.toDataURL(url, {
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 280,
        color: { dark: '#111111', light: '#ffffff' },
      })
    } catch {
      qrDataUrl.value = ''
    }
  },
  { immediate: true },
)

watch(shareOpen, (open) => {
  document.body.style.overflow = open ? 'hidden' : ''
})

function openShare() {
  shareOpen.value = true
}

function closeShare() {
  shareOpen.value = false
}

function copyUrl(url: string, which: 'show' | 'display') {
  const mark = () => {
    if (which === 'show') {
      copiedShow.value = true
      setTimeout(() => (copiedShow.value = false), 1500)
    } else {
      copiedDisplay.value = true
      setTimeout(() => (copiedDisplay.value = false), 1500)
    }
  }
  const fallback = () => window.prompt('Copy this link:', url)
  if (!navigator.clipboard) {
    fallback()
    return
  }
  navigator.clipboard.writeText(url).then(mark, fallback)
}

function onKeydown(event: KeyboardEvent) {
  if (shareOpen.value) {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeShare()
    }
    return
  }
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
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  document.body.style.overflow = ''
})
</script>

<template>
  <div class="live">
    <div class="share-bar">
      <button class="btn btn-secondary small share-btn" type="button" @click="openShare">
        Share live show
      </button>
      <span class="stage-label">Stage</span>
      <a class="btn btn-secondary small" :href="displayUrl" target="_blank" rel="noopener">Open</a>
      <button
        class="btn btn-secondary small"
        type="button"
        @click="copyUrl(displayUrl, 'display')"
      >
        {{ copiedDisplay ? 'Copied' : 'Copy' }}
      </button>
      <span class="keys muted">← → or Space</span>
    </div>

    <Teleport to="body">
      <div
        v-if="shareOpen"
        class="share-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-sheet-title"
      >
        <button class="share-backdrop" type="button" aria-label="Close" @click="closeShare" />
        <div class="share-panel">
          <div class="share-panel-top">
            <h2 id="share-sheet-title" class="share-panel-title">Show order</h2>
            <button class="btn btn-ghost share-close" type="button" @click="closeShare">
              Close
            </button>
          </div>
          <p class="share-panel-hint muted">Scan or share this short link for the full lineup.</p>
          <div class="share-qr">
            <img v-if="qrDataUrl" :src="qrDataUrl" width="280" height="280" alt="Show order QR code" />
          </div>
          <a class="share-link" :href="showOrderUrl" target="_blank" rel="noopener">
            {{ showOrderShort }}
          </a>
          <div class="share-actions">
            <a class="btn btn-secondary" :href="showOrderUrl" target="_blank" rel="noopener">
              Open
            </a>
            <button class="btn" type="button" @click="copyUrl(showOrderUrl, 'show')">
              {{ copiedShow ? 'Copied' : 'Copy link' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <div v-if="totalItems" ref="listRef" class="bands">
      <div
        v-for="(beat, index) in showBeats"
        :key="beat.items.map((item) => item.slotId).join('+')"
        class="band"
        :class="{ now: index === livePosition, past: index < livePosition }"
      >
        <button
          type="button"
          class="num"
          :disabled="index === livePosition"
          :aria-label="index === livePosition ? `Act ${index + 1}, on stage now` : `Jump to act ${index + 1}`"
          :title="index === livePosition ? 'On stage now' : 'Jump to this act'"
          @click="jumpTo(index, beat)"
        >
          <span v-if="index === livePosition" class="now-tag">Now</span>
          {{ index + 1 }}
        </button>
        <div class="beat-acts">
          <div v-for="item in beat.items" :key="item.slotId" class="beat-act">
            <span class="event">{{ getEventName(item.entry) }}</span>
            <span class="people">
              <template v-for="(person, i) in item.entry.people" :key="person">
                <span class="p"
                  >{{ person
                  }}<span v-if="i < item.entry.people.length - 1" class="sep"> ·</span></span
                >{{ ' ' }}
              </template>
            </span>
          </div>
        </div>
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

.share-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
}

.share-btn {
  font-weight: 700;
}

.stage-label {
  margin-left: 4px;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--muted);
}

a.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-decoration: none;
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

.share-sheet {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: stretch;
  justify-content: center;
}

.share-backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.72);
  cursor: pointer;
}

.share-panel {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-height: 100%;
  margin: 0 auto;
  padding: max(16px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom));
  background: var(--bg);
  overflow: auto;
}

@media (min-width: 560px) {
  .share-sheet {
    align-items: center;
    padding: 24px;
  }
  .share-panel {
    min-height: 0;
    width: min(100%, 28rem);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.45);
    max-height: min(92dvh, 40rem);
  }
}

.share-panel-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}

.share-panel-title {
  margin: 0;
  font-size: 1.25rem;
  font-weight: 700;
}

.share-close {
  color: var(--muted);
}

.share-panel-hint {
  margin: 0;
  width: 100%;
  font-size: 0.85rem;
  line-height: 1.35;
}

.share-qr {
  width: min(70vw, 280px);
  aspect-ratio: 1;
  border-radius: var(--radius);
  background: #fff;
  overflow: hidden;
}

.share-qr img {
  display: block;
  width: 100%;
  height: 100%;
}

.share-link {
  font-family: var(--font-mono);
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.35;
  color: var(--accent);
  text-align: center;
  word-break: break-all;
  text-decoration: none;
}

.share-link:hover {
  text-decoration: underline;
}

.share-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
  width: 100%;
}

.bands {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--line);
}

.band {
  display: grid;
  grid-template-columns: 3.6rem minmax(0, 1fr);
  grid-template-areas: 'num acts';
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
    grid-template-columns: 3.8rem minmax(0, 1fr);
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
