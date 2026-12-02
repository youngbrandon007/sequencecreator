<script setup lang="ts">
import { clearRuntimeError, runtimeError } from '@/lib/runtime-error'

function reload() {
  location.reload()
}
</script>

<template>
  <div v-if="runtimeError" class="runtime-banner" role="alert">
    <span class="runtime-message">Something went wrong: {{ runtimeError }}</span>
    <span class="runtime-actions">
      <button type="button" class="runtime-btn" @click="reload">Reload</button>
      <button type="button" class="runtime-btn" @click="clearRuntimeError">Dismiss</button>
    </span>
  </div>
  <RouterView />
</template>

<style scoped>
.runtime-banner {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  background: color-mix(in srgb, var(--bad) 18%, var(--bg));
  border-bottom: 1px solid var(--bad);
  color: var(--ink);
  font-size: 0.875rem;
}

.runtime-message {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.runtime-actions {
  display: flex;
  flex: none;
  gap: 8px;
}

.runtime-btn {
  padding: 4px 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--ink);
  font-size: 0.8rem;
  font-weight: 600;
}
</style>
