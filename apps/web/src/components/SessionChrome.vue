<script setup lang="ts">
import { ref } from 'vue'
import { parseBackup } from '@/lib/transfer'
import { readBackup, restoreBackup } from '@/lib/transfer-apply'
import type { LiveSession } from '@/lib/session'

const props = defineProps<{
  code: string
  title: string | null
  status: string
  connected: boolean
  session: LiveSession | null
}>()

defineEmits<{ leave: [] }>()

const note = ref('')
const noteBad = ref(false)
const fileRef = ref<HTMLInputElement | null>(null)

function setNote(text: string, bad = false) {
  note.value = text
  noteBad.value = bad
}

function backup() {
  if (!props.session) return
  const json = JSON.stringify(readBackup(props.session), null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${props.code}-backup.json`
  link.click()
  URL.revokeObjectURL(url)
  setNote('Backup downloaded.')
}

function openRestore() {
  if (fileRef.value) fileRef.value.value = ''
  fileRef.value?.click()
}

async function onRestore(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file || !props.session) return
  const parsed = parseBackup(await file.text())
  if (!parsed.ok) {
    setNote(parsed.error, true)
    return
  }
  if (!window.confirm('Replace this session with the backup? This updates every open display.')) return
  restoreBackup(props.session, parsed.value)
  setNote('Backup restored.')
}
</script>

<template>
  <header class="chrome">
    <span class="dot" :class="{ on: connected }" :title="status" />
    <span class="code">{{ code }}</span>
    <span v-if="title" class="title">{{ title }}</span>
    <span v-if="!connected" class="status">{{ status }}</span>
    <span v-else-if="note" class="note" :class="{ bad: noteBad }">{{ note }}</span>
    <span class="tools">
      <template v-if="session">
        <button type="button" @click="backup">Backup</button>
        <button type="button" @click="openRestore">Restore</button>
        <input
          ref="fileRef"
          class="file"
          type="file"
          accept=".json,application/json"
          @change="onRestore"
        />
      </template>
      <button class="leave" type="button" @click="$emit('leave')">Leave</button>
    </span>
  </header>
</template>

<style scoped>
.chrome {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  min-width: 0;
}
.dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--bad);
}
.dot.on {
  background: var(--ok);
}
.code {
  font-family: var(--font-mono);
  font-size: 0.95rem;
  font-weight: 600;
  letter-spacing: 0.12em;
}
.title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
  font-size: 0.85rem;
}
.status {
  color: var(--warn);
  font-size: 0.75rem;
  white-space: nowrap;
}
.tools {
  margin-left: auto;
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
}
.tools button {
  min-height: 32px;
  padding: 0 6px;
  border: 0;
  background: none;
  color: var(--muted);
  font-size: 0.85rem;
}
.tools button:hover {
  color: var(--ink);
}
.file {
  display: none;
}
.note {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
  font-size: 0.75rem;
}
.note.bad {
  color: var(--bad);
}
</style>
