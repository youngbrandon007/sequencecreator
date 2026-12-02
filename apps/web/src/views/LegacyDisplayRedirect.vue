<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppButton from '@/components/ui/AppButton.vue'
import { fetchSession, SessionFetchError } from '@/lib/session'

const props = defineProps<{
  code: string
}>()

const router = useRouter()
const loading = ref(true)
const error = ref('')

let requestId = 0

async function load(code: string) {
  const current = ++requestId
  loading.value = true
  error.value = ''
  try {
    const session = await fetchSession(code)
    if (current !== requestId) return
    await router.replace({ name: 'display', params: { code: session.viewCode } })
  } catch (err) {
    if (current !== requestId) return
    if (err instanceof SessionFetchError && (err.kind === 'not-found' || err.kind === 'invalid')) {
      error.value = err.message
    } else {
      error.value =
        err instanceof SessionFetchError && err.status === 429
          ? err.message
          : 'Could not reach the server. Check your connection and try again.'
    }
  } finally {
    if (current === requestId) loading.value = false
  }
}

watch(
  () => props.code,
  (code) => {
    document.title = `Display · ${code} — Sequence Creator`
    void load(code)
  },
  { immediate: true },
)

onUnmounted(() => {
  requestId++
})
</script>

<template>
  <div class="app-shell">
    <p v-if="loading" class="boot-status muted">Opening display…</p>
    <div v-else-if="error" class="boot-error-box stack">
      <p class="boot-error">{{ error }}</p>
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
</style>
