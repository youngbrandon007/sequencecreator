<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: string[]
    placeholder?: string
    /** Larger borderless look for by-event section titles. */
    variant?: 'default' | 'heading'
  }>(),
  { variant: 'default' },
)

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
const browsingAll = ref(false)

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
  const options = props.options
  if (browsingAll.value || !q) {
    return options.slice(0, 40)
  }
  return options
    .filter((name) => name.toLowerCase().includes(q))
    .sort((a, b) => {
      const aExact = a.toLowerCase() === q
      const bExact = b.toLowerCase() === q
      if (aExact !== bExact) return aExact ? -1 : 1
      const aStarts = a.toLowerCase().startsWith(q)
      const bStarts = b.toLowerCase().startsWith(q)
      if (aStarts !== bStarts) return aStarts ? -1 : 1
      return a.localeCompare(b)
    })
    .slice(0, 40)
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
  browsingAll.value = false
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
    browsingAll.value = false
    text.value = props.modelValue
  }, 150)
}

onBeforeUnmount(commit)

function selectSuggestion(suggestion: string) {
  startEdit()
  text.value = suggestion
  commit()
  showDropdown.value = false
  browsingAll.value = false
  selectedIndex.value = 0
}

function toggleList() {
  if (showDropdown.value && browsingAll.value) {
    showDropdown.value = false
    browsingAll.value = false
    return
  }
  browsingAll.value = true
  showDropdown.value = true
  selectedIndex.value = 0
  inputRef.value?.focus()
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
  } else if (open && event.key === 'Tab') {
    event.preventDefault()
    selectSuggestion(matches.value[selectedIndex.value]!)
  } else if (open && event.key === 'Escape') {
    showDropdown.value = false
    browsingAll.value = false
  } else if (event.key === 'Enter') {
    event.preventDefault()
    commit()
    showDropdown.value = false
    browsingAll.value = false
    const form = inputRef.value?.form
    if (form) {
      form.requestSubmit()
    } else {
      inputRef.value?.blur()
    }
  }
}
</script>

<template>
  <div class="event-wrap" :class="variant">
    <div class="combo">
      <input
        ref="inputRef"
        class="field event-field"
        :value="text"
        :placeholder="placeholder ?? 'event type'"
        :aria-expanded="showDropdown && matches.length > 0"
        aria-autocomplete="list"
        role="combobox"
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
      <button
        class="chevron"
        type="button"
        tabindex="-1"
        aria-label="Show event list"
        @mousedown.prevent
        @click="toggleList"
      >
        ▾
      </button>
    </div>
    <div
      v-if="showDropdown && matches.length > 0"
      class="dropdown"
      role="listbox"
    >
      <button
        v-for="(suggestion, index) in matches"
        :key="suggestion"
        type="button"
        tabindex="-1"
        class="dropdown-item"
        role="option"
        :class="{ selected: index === selectedIndex }"
        :aria-selected="index === selectedIndex"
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

.combo {
  display: flex;
  align-items: stretch;
  width: 100%;
  position: relative;
}

.event-field {
  padding-right: 2rem;
}

.chevron {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 2rem;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 0.75rem;
  line-height: 1;
  cursor: pointer;
}

.chevron:hover {
  color: var(--ink);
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
  max-height: 220px;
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

.event-wrap.heading .combo {
  align-items: center;
}

.event-wrap.heading .event-field {
  margin: 0;
  padding: 2px 2rem 2px 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 1.15rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.2;
  min-height: 1.6em;
  border-radius: 0;
}

.event-wrap.heading .event-field:focus {
  outline: none;
  box-shadow: 0 1px 0 var(--accent);
}

.event-wrap.heading .event-field::placeholder {
  color: var(--muted);
  font-weight: 600;
}

.event-wrap.heading .chevron {
  width: 1.75rem;
  font-size: 0.85rem;
}
</style>
