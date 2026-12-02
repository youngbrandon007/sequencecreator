import type { Directive } from 'vue'

type FitEl = HTMLElement & {
  _fitObserver?: ResizeObserver
  _fitPending?: boolean
}

const MIN = 10
const MAX = 400

// Finds one font-size for the element such that every descendant marked
// [data-fit] (sized by layout, text sized in em) shows its content without
// overflowing, so all cells share the same text size. data-fit="x" checks
// width only, for cells whose height follows their content.
function fit(el: FitEl) {
  const cells = Array.from(el.querySelectorAll<HTMLElement>('[data-fit]'))
  if (!cells.length || !el.clientHeight) return
  const max = Number(el.dataset.fitMax) || MAX
  const fits = () =>
    cells.every(
      (c) =>
        c.scrollWidth <= c.clientWidth + 1 &&
        (c.dataset.fit === 'x' || c.scrollHeight <= c.clientHeight + 1),
    )
  let lo = MIN
  let hi = max
  el.style.fontSize = `${hi}px`
  if (fits()) return
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    el.style.fontSize = `${mid}px`
    if (fits()) lo = mid
    else hi = mid
  }
  el.style.fontSize = `${lo}px`
}

// A microtask rather than requestAnimationFrame so fitting still happens in
// tabs that are not painting (background windows, sleeping screens).
function schedule(el: FitEl) {
  if (el._fitPending) return
  el._fitPending = true
  queueMicrotask(() => {
    el._fitPending = false
    if (el.isConnected) fit(el)
  })
}

export const vFitGroup: Directive<FitEl> = {
  mounted(el) {
    el._fitObserver = new ResizeObserver(() => schedule(el))
    el._fitObserver.observe(el)
    schedule(el)
    document.fonts?.ready.then(() => schedule(el))
  },
  updated(el) {
    schedule(el)
  },
  unmounted(el) {
    el._fitObserver?.disconnect()
  },
}
