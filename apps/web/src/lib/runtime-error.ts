import { ref } from 'vue'

export const runtimeError = ref<string | null>(null)

export function reportRuntimeError(err: unknown): void {
  console.error('[Sequence Creator]', err)
  const message =
    err instanceof Error && err.message.trim()
      ? err.message.trim()
      : 'An unexpected error occurred.'
  runtimeError.value = message
}

export function clearRuntimeError(): void {
  runtimeError.value = null
}
