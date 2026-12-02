<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppButton from '@/components/ui/AppButton.vue'
import { fetchSession, SessionFetchError } from '@/lib/session'
import { rememberTab, SESSION_TAB_LABELS, type SessionTab } from '@/router'
import SessionView from '@/views/SessionView.vue'

const props = defineProps<{
  code: string
  tab: SessionTab
}>()

const router = useRouter()
const loading = ref(true)
const ready = ref(false)
const title = ref<string | null>(null)
const viewCode = ref('')
const error = ref('')

let requestId = 0

async function load(code: string) {
  const current = ++requestId
  loading.value = true
  ready.value = false
  error.value = ''
  title.value = null
  viewCode.value = ''
  try {
    const session = await fetchSession(code)
    if (current !== requestId) return
    title.value = session.title
    viewCode.value = session.viewCode
    ready.value = true
  } catch (err) {
    if (current !== requestId) return
    if (
      err instanceof SessionFetchError &&
      (err.kind === 'not-found' || err.kind === 'invalid' || err.status === 429)
    ) {
      error.value = err.message
    } else {
      error.value = 'Could not reach the server. Check your connection and try again.'
    }
  } finally {
    if (current === requestId) loading.value = false
  }
}

watch(
  () => props.code,
  (code) => {
    void load(code)
  },
  { immediate: true },
)

watch(
  () => [props.code, props.tab] as const,
  ([code, tab]) => rememberTab(code, tab),
  { immediate: true },
)

watch(
  () => [props.code, props.tab, title.value] as const,
  ([code, tab, sessionTitle]) => {
    const label = SESSION_TAB_LABELS[tab] ?? tab
    document.title = `${sessionTitle?.trim() || code} · ${label} — Sequence Creator`
  },
  { immediate: true },
)
</script>

<template>
  <div class="app-shell">
    <p v-if="loading" class="boot-status muted">Loading session…</p>
    <div v-else-if="error" class="boot-error-box stack">
      <p class="boot-error">{{ error }}</p>
      <div class="row">
        <AppButton variant="secondary" @click="load(code)">Retry</AppButton>
        <RouterLink to="/">Back to start</RouterLink>
      </div>
    </div>
    <SessionView
      v-else-if="ready"
      :key="code"
      :code="code"
      :view-code="viewCode"
      :title="title"
      :tab="tab"
      @leave="router.push('/')"
      @update:title="title = $event"
    />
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
</style>
