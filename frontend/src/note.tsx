import { useEffect, useSyncExternalStore } from 'react'

/** A few words about the button you just pressed, for a few seconds, and at most one thing to do
 *  about it. There is one, so a new message replaces the last instead of stacking. */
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
  note = { words, action }
  for (const l of listeners) l()
}

export function Note() {
  const now = useSyncExternalStore(subscribe, () => note)
  useEffect(() => {
    if (!now.words) return
    const hide = setTimeout(() => say(''), now.action ? 10_000 : 8000)
    return () => clearTimeout(hide)
  }, [now])
  return (
    <p role="status" className="note">
      {now.words && (
        <span className="appear flex items-center gap-4">
          <span className="min-w-0 flex-1">{now.words}</span>
          {now.action && (
            <button
              type="button"
              className="shrink-0 font-semibold underline underline-offset-4"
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
