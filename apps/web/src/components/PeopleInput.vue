<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  applyAutocomplete,
  autocompleteCandidates,
  joinPeople,
  splitPeople,
  tokenBounds,
} from '@/lib/people'

const props = defineProps<{
  modelValue: string[]
  roster: string[]
  placeholder?: string
  /** Keep the field on one line (entries mobile rows). */
  compact?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string[]]
}>()

const text = ref(joinPeople(props.modelValue))
const caret = ref(text.value.length)
const inputRef = ref<HTMLTextAreaElement | null>(null)
const showDropdown = ref(false)
const selectedIndex = ref(0)
// The value when the user started typing; null until they edit. Only edits
// that differ from it are saved, so leaving an untouched box never
// overwrites what someone else wrote meanwhile.
const baseline = ref<string | null>(null)

function startEdit() {
  if (baseline.value === null) baseline.value = joinPeople(props.modelValue)
}

function resize() {
  const el = inputRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}

function onFormSubmit() {
  commit()
}

onMounted(() => {
  nextTick(resize)
  inputRef.value?.form?.addEventListener('submit', onFormSubmit)
})

onBeforeUnmount(() => {
  inputRef.value?.form?.removeEventListener('submit', onFormSubmit)
  commit()
})

watch(
  () => props.modelValue,
  (people) => {
    const joined = joinPeople(people)
    // Don't clobber separators the user is still typing — but do accept
    // an external clear (e.g. quick-add form reset after Enter).
    if (baseline.value !== null) {
      if (people.length === 0) {
        text.value = ''
        baseline.value = null
        showDropdown.value = false
      }
      return
    }
    if (joined !== text.value) text.value = joined
  },
)

watch([text, () => props.compact], () => nextTick(resize))

const matches = computed(() =>
  autocompleteCandidates(tokenBounds(text.value, caret.value).token, props.roster),
)

function syncCaret() {
  caret.value = inputRef.value?.selectionStart ?? text.value.length
}

function commit() {
  if (baseline.value === null) return
  const people = splitPeople(text.value)
  const joined = joinPeople(people)
  if (joined !== baseline.value) {
    emit('update:modelValue', people)
    baseline.value = joined
  }
}

function onInput(event: Event) {
  startEdit()
  text.value = (event.target as HTMLTextAreaElement).value
  syncCaret()
  selectedIndex.value = 0
  showDropdown.value = true
}

function onFocus() {
  showDropdown.value = true
  selectedIndex.value = 0
  syncCaret()
}

function onBlur() {
  commit()
  // Delay so a tap on a suggestion still lands if the browser blurred first
  setTimeout(() => {
    if (document.activeElement === inputRef.value) return
    baseline.value = null
    showDropdown.value = false
    text.value = joinPeople(props.modelValue)
  }, 150)
}

function selectSuggestion(suggestion: string) {
  const el = inputRef.value
  if (!el) return
  startEdit()
  const next = applyAutocomplete(text.value, caret.value, suggestion, {
    trailingSeparator: true,
  })
  text.value = next.value
  caret.value = next.caret
  commit()
  showDropdown.value = false
  selectedIndex.value = 0
  nextTick(() => {
    el.focus()
    el.setSelectionRange(next.caret, next.caret)
  })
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
  } else if (event.key === 'Enter') {
    event.preventDefault()
    commit()
    showDropdown.value = false
    const form = inputRef.value?.form
    if (form) {
      form.requestSubmit()
      // Drop the edit lock so a form reset (e.g. cleared draft) can show.
      baseline.value = null
      text.value = joinPeople(props.modelValue)
    } else {
      inputRef.value?.blur()
    }
  }
}
</script>

<template>
  <div class="people-wrap">
    <textarea
      ref="inputRef"
      class="field people-field"
      :class="{ compact }"
      rows="1"
      :value="text"
      :placeholder="placeholder ?? 'person, person'"
      @input="onInput"
      @keydown="onKeydown"
      @keyup="syncCaret"
      @click="syncCaret"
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
.people-wrap {
  width: 100%;
  position: relative;
}

.people-field {
  display: block;
  resize: none;
  overflow: hidden;
  line-height: 1.35;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  field-sizing: content;
}

.people-field.compact {
  min-height: var(--touch);
  /* Still grows via resize() when names wrap onto more lines */
  field-sizing: content;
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
