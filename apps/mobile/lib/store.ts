import { useSyncExternalStore } from 'react'

/** One value that lives outside the screens, for things drawn over all of them. */
export function createStore<Value>(initial: Value) {
  let value = initial
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  const get = () => value
  return {
    get,
    set(next: Value) {
      if (next === value) return
      value = next
      listeners.forEach((listener) => listener())
    },
    use: <Picked = Value>(pick: (value: Value) => Picked = (all) => all as unknown as Picked): Picked =>
      useSyncExternalStore(subscribe, () => pick(value), () => pick(value)),
  }
}
