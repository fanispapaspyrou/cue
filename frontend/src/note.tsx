import { useEffect, useSyncExternalStore } from 'react'

/** A few words about the button you just pressed, for a few seconds, and at most one thing to do
 *  about it (Undo). There is one, so a new message replaces the last instead of hiding under it. */
interface Action {
  label: string
  run: () => void
}
let note: { words: string; action?: Action } = { words: '' }
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function say(words: string, action?: Action) {
  note = { words, action } // a new object every time, so the same words start their seconds again
  for (const l of listeners) l()
}

export function Note() {
  const now = useSyncExternalStore(subscribe, () => note)
  useEffect(() => {
    if (!now.words) return
    // Longer with something to do: reading and then reaching for Undo takes time.
    const hide = setTimeout(() => say(''), now.action ? 10_000 : 8000)
    return () => clearTimeout(hide)
  }, [now])
  return (
    <p role="status" className="fixed top-14 right-(--gutter) z-30 max-w-80 text-[0.9375rem]">
      {now.words && (
        <span className="appear flex items-center gap-4 rounded-lg border border-line bg-raised px-4 py-3">
          <span className="min-w-0 flex-1">{now.words}</span>
          {now.action && (
            <button
              type="button"
              className="link shrink-0 font-semibold"
              onClick={() => {
                const { run } = now.action!
                say('')
                run()
              }}
            >
              {now.action.label}
            </button>
          )}
        </span>
      )}
    </p>
  )
}
