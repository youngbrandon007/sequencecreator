import type * as Y from 'yjs'
import { onScopeDispose, shallowRef, type ShallowRef } from 'vue'

type Observable = Y.AbstractType<any>

/** Observe several shared types deeply with one callback; returns the disposer. */
export function observeDeepAll(types: Observable[], fn: () => void): () => void {
  const handler = () => fn()
  for (const t of types) t.observeDeep(handler)
  return () => {
    for (const t of types) t.unobserveDeep(handler)
  }
}

/** Counter that bumps on any deep change to `types`; read it inside computeds to re-evaluate. */
export function useDeepTick(...types: Observable[]): ShallowRef<number> {
  const tick = shallowRef(0)
  onScopeDispose(observeDeepAll(types, () => tick.value++))
  return tick
}
