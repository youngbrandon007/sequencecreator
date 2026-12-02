<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import AppButton from '@/components/ui/AppButton.vue'
import { fetchViewSession, SessionFetchError } from '@/lib/session'
import DisplayView from '@/views/DisplayView.vue'
import ReviewView from '@/views/ReviewView.vue'

const AUTO_RETRY_MS = 5_000

const props = defineProps<{
  code: string
  mode: 'review' | 'display'
}>()

const loading = ref(true)
const ready = ref(false)
const error = ref('')
const autoRetrying = ref(false)

let requestId = 0
let retryTimer: ReturnType<typeof setTimeout> | null = null

const loadingLabel = computed(() =>
  props.mode === 'review' ? 'Loading show order…' : 'Loading display…',
)

function clearRetryTimer() {
  if (retryTimer !== null) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  autoRetrying.value = false
}

async function load(code: string) {
  clearRetryTimer()
  const current = ++requestId
  loading.value = true
  ready.value = false
  error.value = ''
  try {
    await fetchViewSession(code)
    if (current !== requestId) return
    ready.value = true
  } catch (err) {
    if (current !== requestId) return
    if (err instanceof SessionFetchError && (err.kind === 'not-found' || err.kind === 'invalid')) {
      error.value = err.message
    } else {
      error.value =
        err instanceof SessionFetchError && err.status === 429
          ? err.message
          : 'Could not reach the server. Check your connection and try again.'
      autoRetrying.value = true
      retryTimer = setTimeout(() => {
        if (current === requestId) void load(code)
      }, AUTO_RETRY_MS)
    }
  } finally {
    if (current === requestId) loading.value = false
  }
}

watch(
  () => [props.code, props.mode] as const,
  ([code, mode]) => {
    document.title =
      mode === 'review'
        ? `Show · ${code} — Sequence Creator`
        : `Display · ${code} — Sequence Creator`
    void load(code)
  },
  { immediate: true },
)

onUnmounted(() => {
  requestId++
  clearRetryTimer()
})
</script>

<template>
  <ReviewView v-if="ready && mode === 'review'" :key="`review-${code}`" :code="code" />
  <DisplayView v-else-if="ready" :key="`display-${code}`" :code="code" />
  <div v-else class="app-shell">
    <p v-if="loading" class="boot-status muted">{{ loadingLabel }}</p>
    <div v-else-if="error" class="boot-error-box stack">
      <p class="boot-error">{{ error }}</p>
      <p v-if="autoRetrying" class="muted retry-note">Retrying automatically every 5 seconds…</p>
      <div class="row">
        <AppButton variant="secondary" @click="load(code)">Retry</AppButton>
        <RouterLink to="/">Back to start</RouterLink>
      </div>
    </div>
  </div>
</template>

<style scoped>
.boot-status {
  margin: 24px 0;
  font-size: 0.9rem;
}

.boot-error-box {
  margin: 24px 0;
}

.boot-error {
  color: var(--bad);
  margin: 0;
}

.retry-note {
  margin: 0;
  font-size: 0.85rem;
}
</style>
