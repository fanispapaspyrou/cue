import { useCallback, useSyncExternalStore } from 'react'

/** State kept in localStorage. Falls back to memory when storage is blocked or full. */
const cache = new Map<string, unknown>()
const listeners = new Set<() => void>()

function read<T>(key: string, initial: T): T {
  if (!cache.has(key)) {
    let value: unknown = initial
    try {
      value = JSON.parse(localStorage.getItem(key) ?? 'null') ?? initial
    } catch {
      // blocked or corrupt: start fresh
    }
    cache.set(key, value)
  }
  return cache.get(key) as T
}

function subscribe(listener: () => void) {
  // Another tab changed something: forget what we cached and read again.
  const onStorage = () => {
    cache.clear()
    listener()
  }
  listeners.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** Removes these keys for good, from memory and from this browser. */
export function forget(...keys: string[]) {
  for (const key of keys) {
    cache.delete(key)
    try {
      localStorage.removeItem(key)
    } catch {
      // blocked: it was only ever in memory
    }
  }
  for (const l of listeners) l()
}

/** `initial` must be a constant, so every render sees the same reference. */
export function useStored<T>(key: string, initial: T): [T, (update: (old: T) => T) => void] {
  const value = useSyncExternalStore(subscribe, () => read(key, initial))
  const update = useCallback(
    (change: (old: T) => T) => {
      const old = read(key, initial)
      const next = change(old)
      if (next === old) return
      cache.set(key, next)
      try {
        localStorage.setItem(key, JSON.stringify(next))
      } catch {
        // kept in memory for this visit
      }
      for (const l of listeners) l()
    },
    [key, initial],
  )
  return [value, update]
}
