<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{
  modelValue: string
  options: string[]
  placeholder?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const text = ref(props.modelValue)
const inputRef = ref<HTMLInputElement | null>(null)
const showDropdown = ref(false)
const selectedIndex = ref(0)
// The value when the user started typing; null until they edit. Only edits
// that differ from it are saved, so leaving an untouched box never
// overwrites what someone else wrote meanwhile.
const baseline = ref<string | null>(null)

function startEdit() {
  if (baseline.value === null) baseline.value = props.modelValue.trim()
}

watch(
  () => props.modelValue,
  (value) => {
    if (baseline.value === null && value !== text.value) text.value = value
  },
)

const matches = computed(() => {
  const q = text.value.trim().toLowerCase()
  if (!q) return props.options.slice(0, 10)
  return props.options
    .filter(
      (name) =>
        name.toLowerCase().includes(q) && name.toLowerCase() !== q,
    )
    .sort((a, b) => {
      const aStarts = a.toLowerCase().startsWith(q)
      const bStarts = b.toLowerCase().startsWith(q)
      if (aStarts !== bStarts) return aStarts ? -1 : 1
      return a.localeCompare(b)
    })
    .slice(0, 10)
})

function commit() {
  if (baseline.value === null) return
  const trimmed = text.value.trim()
  if (trimmed !== baseline.value) {
    emit('update:modelValue', trimmed)
    baseline.value = trimmed
  }
}

function onInput(event: Event) {
  startEdit()
  text.value = (event.target as HTMLInputElement).value
  selectedIndex.value = 0
  showDropdown.value = true
}

function onFocus() {
  showDropdown.value = true
  selectedIndex.value = 0
}

function onBlur() {
  commit()
  setTimeout(() => {
    if (document.activeElement === inputRef.value) return
    baseline.value = null
    showDropdown.value = false
    text.value = props.modelValue
  }, 150)
}

onBeforeUnmount(commit)

function selectSuggestion(suggestion: string) {
  startEdit()
  text.value = suggestion
  commit()
  showDropdown.value = false
  selectedIndex.value = 0
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  const open = showDropdown.value && matches.value.length > 0

  if (open && event.key === 'ArrowDown') {
    event.preventDefault()
    selectedIndex.value = (selectedIndex.value + 1) % matches.value.length
  } else if (open && event.key === 'ArrowUp') {
    event.preventDefault()
    selectedIndex.value =
      (selectedIndex.value - 1 + matches.value.length) % matches.value.length
  } else if (open && (event.key === 'Enter' || event.key === 'Tab')) {
    event.preventDefault()
    selectSuggestion(matches.value[selectedIndex.value]!)
  } else if (open && event.key === 'Escape') {
    showDropdown.value = false
  } else if (event.key === 'Enter') {
    event.preventDefault()
    inputRef.value?.blur()
  }
}
</script>

<template>
  <div class="event-wrap">
    <input
      ref="inputRef"
      class="field"
      :value="text"
      :placeholder="placeholder ?? 'event type'"
      @input="onInput"
      @keydown="onKeydown"
      @focus="onFocus"
      @blur="onBlur"
      autocomplete="off"
      autocapitalize="words"
      autocorrect="off"
      spellcheck="false"
      enterkeyhint="done"
    />
    <div
      v-if="showDropdown && matches.length > 0"
      class="dropdown"
    >
      <button
        v-for="(suggestion, index) in matches"
        :key="suggestion"
        type="button"
        tabindex="-1"
        class="dropdown-item"
        :class="{ selected: index === selectedIndex }"
        @mousedown.prevent
        @click="selectSuggestion(suggestion)"
      >
        {{ suggestion }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.event-wrap {
  width: 100%;
  position: relative;
}

.dropdown {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  z-index: 100;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  margin-top: 2px;
  max-height: 180px;
  overflow-y: auto;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
}

.dropdown-item {
  display: block;
  width: 100%;
  padding: 8px 10px;
  text-align: left;
  border: none;
  background: transparent;
  color: var(--ink);
  cursor: pointer;
  font-size: 0.85rem;
  min-height: var(--touch);
}

.dropdown-item:hover,
.dropdown-item.selected {
  background: color-mix(in srgb, var(--accent) 18%, transparent);
}
</style>
