<script setup lang="ts">
import { computed, ref } from 'vue'
import AppButton from '@/components/ui/AppButton.vue'
import {
  getOrCreatePerson,
  nameKey,
  personUsage,
  readPerson,
  removePerson,
  renamePerson,
  type LiveSession,
  type PersonSnapshot,
} from '@/lib/session'
import { useDeepTick } from '@/lib/yjs'
import { plural, vFocus } from '@/lib/ui'
const props = defineProps<{ session: LiveSession }>()

const tick = useDeepTick(props.session.people, props.session.entries)
const newPersonName = ref('')
const editingId = ref<string | null>(null)
const editingName = ref('')
const editingOriginal = ref('')

const sortedPeople = computed(() => {
  void tick.value
  return props.session.people
    .toArray()
    .map((m) => readPerson(m))
    .sort((a, b) => a.name.localeCompare(b.name))
})

const usage = computed(() => {
  void tick.value
  return personUsage(props.session)
})

function usageOf(person: PersonSnapshot): number {
  return usage.value.get(nameKey(person.name)) ?? 0
}

function addPerson() {
  getOrCreatePerson(props.session, newPersonName.value)
  newPersonName.value = ''
}

function confirmRemove(person: PersonSnapshot) {
  const count = usageOf(person)
  if (
    count &&
    !window.confirm(
      `Remove ${person.name}? They'll be taken out of ${plural(count, 'entry', 'entries')}.`,
    )
  ) {
    return
  }
  removePerson(props.session, person.id)
}

function startEditing(person: PersonSnapshot) {
  editingId.value = person.id
  editingName.value = person.name
  editingOriginal.value = person.name
}

function cancelEditing() {
  editingId.value = null
  editingName.value = ''
}

function saveEditing() {
  const id = editingId.value
  const name = editingName.value.trim()
  const original = editingOriginal.value
  cancelEditing()
  const person = sortedPeople.value.find((p) => p.id === id)
  if (!person || !name || name === original || name === person.name) return
  const other = sortedPeople.value.find(
    (p) => p.id !== id && nameKey(p.name) === nameKey(name),
  )
  if (
    other &&
    !window.confirm(`${other.name} already exists. Merge ${person.name} into ${other.name}?`)
  ) {
    return
  }
  renamePerson(props.session, person.id, name)
}

function onEditKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter') {
    saveEditing()
  } else if (event.key === 'Escape') {
    cancelEditing()
  }
}
</script>

<template>
  <div class="stack">
    <p class="muted blurb">
      Master list of people. Names auto-suggest in entries.
    </p>
    <div class="add-form">
      <input
        v-model="newPersonName"
        class="field"
        placeholder="Add a person..."
        autocapitalize="words"
        enterkeyhint="done"
        @keydown.enter="addPerson"
      />
      <AppButton @click="addPerson">Add</AppButton>
    </div>

    <div v-if="sortedPeople.length" class="people-list">
      <div
        v-for="person in sortedPeople"
        :key="person.id"
        class="person-row"
      >
        <template v-if="editingId === person.id">
          <input
            v-model="editingName"
            v-focus
            class="field edit-field"
            autocapitalize="words"
            enterkeyhint="done"
            @keydown="onEditKeydown"
            @blur="saveEditing"
          />
          <div class="actions">
            <button
              class="btn btn-ghost"
              type="button"
              @mousedown.prevent
              @click="saveEditing"
            >
              Save
            </button>
            <button
              class="btn btn-ghost"
              type="button"
              aria-label="Cancel"
              @mousedown.prevent
              @click="cancelEditing"
            >
              ✕
            </button>
          </div>
        </template>
        <template v-else>
          <span class="person-name">
            {{ person.name }}
            <span v-if="!usageOf(person)" class="unused">unused</span>
          </span>
          <div class="actions">
            <button
              class="btn btn-ghost"
              type="button"
              @click="startEditing(person)"
            >
              Edit
            </button>
            <button
              class="btn btn-ghost danger"
              type="button"
              :aria-label="`Remove ${person.name}`"
              @click="confirmRemove(person)"
            >
              ✕
            </button>
          </div>
        </template>
      </div>
    </div>

    <p v-else class="muted empty">
      No people yet. Add someone above or they'll appear when used in entries.
    </p>
  </div>
</template>

<style scoped>
.blurb {
  margin: 0;
  line-height: 1.35;
  font-size: 0.85rem;
}

.add-form {
  display: flex;
  gap: 6px;
}

.add-form .field {
  flex: 1;
}

.people-list {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}

.person-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  min-height: var(--touch);
  background: transparent;
}

.person-row + .person-row {
  border-top: 1px solid var(--line);
}

.person-name {
  font-weight: 500;
  font-size: 0.9rem;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.unused {
  margin-left: 6px;
  color: var(--muted);
  font-size: 0.75rem;
  font-weight: 500;
}

.edit-field {
  flex: 1;
  min-width: 0;
  padding: 4px 8px;
  min-height: 32px;
}

.actions {
  display: flex;
  gap: 2px;
  flex-shrink: 0;
}

.danger {
  color: var(--bad);
}

.empty {
  margin: 0;
  padding: 16px;
  text-align: center;
  font-size: 0.85rem;
}
</style>
