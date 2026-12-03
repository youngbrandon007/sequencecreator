<script setup lang="ts">
import { ref } from 'vue'
import {
  eventLookup,
  readEntry,
  readEvent,
  readLineup,
  readPerson,
  type LiveSession,
} from '@/lib/session'
import {
  actText,
  entriesCsv,
  eventsCsv,
  showCsv,
  parseEntries,
  parseEvents,
  parsePeople,
  parseShow,
  peopleCsv,
  aiPrompt,
  type ActRow,
} from '@/lib/transfer'
import { importEntries, importEvents, importPeople, importShow } from '@/lib/transfer-apply'

const props = defineProps<{
  kind: 'people' | 'events' | 'entries' | 'show'
  session: LiveSession
}>()

const pasting = ref(false)
const draft = ref('')
const message = ref('')
const messageBad = ref(false)
const copied = ref<'list' | 'prompt' | null>(null)
const fileRef = ref<HTMLInputElement | null>(null)

const PLACEHOLDERS: Record<typeof props.kind, string> = {
  people: 'One person per line, or several separated by commas',
  events: 'One event per line',
  entries: 'One act per line, like: Pairs — Morgan, Casey',
  show: 'Lineup order. Same-time acts: ＆ Pairs — Blake, Dylan',
}

function acts(): ActRow[] {
  const lookup = eventLookup(props.session.events)
  if (props.kind === 'show') {
    return readLineup(props.session).map((item, index) => ({
      event: lookup.name(item.entry),
      people: item.entry.people,
      percentage: item.entry.percentage,
      line: index + 1,
      withPrevious: item.withPrevious,
    }))
  }
  return props.session.entries.toArray().map(readEntry).map((entry, index) => ({
    event: lookup.name(entry),
    people: entry.people,
    percentage: entry.percentage,
    line: index + 1,
  }))
}

function currentText(): string {
  if (props.kind === 'people') {
    return props.session.people
      .toArray()
      .map((map) => readPerson(map).name)
      .sort((a, b) => a.localeCompare(b))
      .join('\n')
  }
  if (props.kind === 'events') {
    return props.session.events
      .toArray()
      .map((map) => readEvent(map).name)
      .sort((a, b) => a.localeCompare(b))
      .join('\n')
  }
  return acts().map(actText).join('\n')
}

function currentCsv(): string {
  if (props.kind === 'people') {
    return peopleCsv(
      props.session.people
        .toArray()
        .map((map) => readPerson(map).name)
        .sort((a, b) => a.localeCompare(b)),
    )
  }
  if (props.kind === 'events') {
    return eventsCsv(
      props.session.events
        .toArray()
        .map((map) => readEvent(map).name)
        .sort((a, b) => a.localeCompare(b)),
    )
  }
  return props.kind === 'entries' ? entriesCsv(acts()) : showCsv(acts())
}

function note(text: string, bad = false) {
  message.value = text
  messageBad.value = bad
}

async function writeClipboard(text: string, which: 'list' | 'prompt') {
  const done = () => {
    copied.value = which
    note(
      which === 'prompt'
        ? 'Prompt copied. Add your list under Source, then paste the answer here.'
        : '',
    )
    setTimeout(() => {
      if (copied.value === which) copied.value = null
    }, 1500)
  }
  try {
    await navigator.clipboard.writeText(text)
    done()
  } catch {
    window.prompt('Copy:', text)
  }
}

async function copy() {
  const text = currentText()
  if (!text) {
    note('Nothing to copy.')
    return
  }
  await writeClipboard(text, 'list')
}

function copyPrompt() {
  writeClipboard(aiPrompt(props.kind), 'prompt')
}

function download() {
  const csv = currentCsv()
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${props.kind}.csv`
  link.click()
  URL.revokeObjectURL(url)
  note('CSV downloaded.')
}

function applyText(text: string, source: 'paste' | 'file'): boolean {
  if (props.kind === 'people') {
    const parsed = parsePeople(text, source)
    if (!parsed.ok) {
      note(parsed.error, true)
      return false
    }
    note(importPeople(props.session, parsed.value))
    return true
  }
  if (props.kind === 'events') {
    const parsed = parseEvents(text, source)
    if (!parsed.ok) {
      note(parsed.error, true)
      return false
    }
    note(importEvents(props.session, parsed.value))
    return true
  }
  const parsed = props.kind === 'entries' ? parseEntries(text, source) : parseShow(text, source)
  if (!parsed.ok) {
    note(parsed.error, true)
    return false
  }
  if (props.kind === 'show' && props.session.show.length) {
    const count = parsed.value.length
    if (!window.confirm(`Replace the show order with ${count} ${count === 1 ? 'act' : 'acts'}?`)) {
      return false
    }
  }
  note(
    props.kind === 'entries'
      ? importEntries(props.session, parsed.value)
      : importShow(props.session, parsed.value),
  )
  return true
}

function applyPaste() {
  if (applyText(draft.value, 'paste')) {
    pasting.value = false
    draft.value = ''
  }
}

function openFile() {
  if (fileRef.value) fileRef.value.value = ''
  fileRef.value?.click()
}

async function onFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  applyText(await file.text(), 'file')
}
</script>

<template>
  <div class="transfer">
    <div class="tools">
      <button type="button" @click="copy">{{ copied === 'list' ? 'Copied' : 'Copy' }}</button>
      <button type="button" :class="{ on: pasting }" @click="pasting = !pasting">Paste</button>
      <button type="button" @click="copyPrompt">{{ copied === 'prompt' ? 'Copied' : 'Prompt' }}</button>
      <button type="button" @click="download">Export</button>
      <button type="button" @click="openFile">Import</button>
      <input
        ref="fileRef"
        class="file"
        type="file"
        accept=".csv,text/csv,.txt,text/plain"
        @change="onFile"
      />
      <span v-if="message" class="note" :class="{ bad: messageBad }">{{ message }}</span>
    </div>
    <div v-if="pasting" class="paste">
      <textarea
        v-model="draft"
        class="field"
        rows="5"
        :placeholder="PLACEHOLDERS[kind]"
      />
      <div class="tools">
        <button type="button" @click="applyPaste">
          {{ kind === 'show' ? 'Replace lineup' : 'Add' }}
        </button>
        <button type="button" @click="pasting = false">Cancel</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.transfer {
  border-top: 1px solid var(--line);
}
.tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  min-height: 36px;
}
.tools button {
  min-height: 32px;
  padding: 0 6px;
  border: 0;
  background: none;
  color: var(--muted);
  font-size: 0.85rem;
}
.tools button:hover,
.tools button.on {
  color: var(--ink);
}
.file {
  display: none;
}
.note {
  flex: 1 1 12rem;
  margin-left: auto;
  color: var(--muted);
  font-size: 0.75rem;
  line-height: 1.3;
}
.note.bad {
  color: var(--bad);
}
.paste {
  padding-bottom: 8px;
}
.paste textarea {
  min-height: 7rem;
}
</style>
