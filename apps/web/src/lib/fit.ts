import type { Directive } from 'vue'

type FitEl = HTMLElement & {
  _fitObserver?: ResizeObserver
  _fitPending?: boolean
}

const MIN = 8
const MAX = 400

/**
 * Finds one font-size for the element such that every descendant marked
 * [data-fit] shows without overflowing. Children should size type in em so
 * they scale with this root font-size.
 *
 * - [data-fit] — must fit width and height
 * - [data-fit="x"] — width only (height follows content)
 */
function fit(el: FitEl) {
  const cells = Array.from(el.querySelectorAll<HTMLElement>('[data-fit]'))
  if (!cells.length || !el.clientHeight || !el.clientWidth) return
  const max = Number(el.dataset.fitMax) || MAX

  const fits = () =>
    cells.every((c) => {
      if (c.clientWidth <= 0) return true
      const widthOk = c.scrollWidth <= c.clientWidth + 1
      if (c.dataset.fit === 'x') return widthOk
      if (c.clientHeight <= 0) return true
      return widthOk && c.scrollHeight <= c.clientHeight + 1
    })

  let lo = MIN
  let hi = max
  el.style.fontSize = `${hi}px`
  // Force layout before measuring.
  void el.offsetHeight
  if (fits()) return
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    el.style.fontSize = `${mid}px`
    void el.offsetHeight
    if (fits()) lo = mid
    else hi = mid
  }
  el.style.fontSize = `${lo}px`
}

function schedule(el: FitEl) {
  if (el._fitPending) return
  el._fitPending = true
  // rAF: wait for Vue DOM + CSS layout before measuring.
  requestAnimationFrame(() => {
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
