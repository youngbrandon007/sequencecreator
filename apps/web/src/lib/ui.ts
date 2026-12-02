import type { Directive } from 'vue'

/** Focus an element when it is inserted (`autofocus` only works on page load). */
export const vFocus: Directive<HTMLElement> = {
  mounted: (el) => el.focus(),
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}
