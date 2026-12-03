import { useEffect, useSyncExternalStore } from 'react'

/** A few words about the button you just pressed, for a few seconds. There is one, so a new message
 *  replaces the last instead of hiding under it. */
let note = { words: '' }
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function say(words: string) {
  note = { words } // a new object every time, so the same words start their seconds again
  for (const l of listeners) l()
}

export function Note() {
  const now = useSyncExternalStore(subscribe, () => note)
  useEffect(() => {
    if (!now.words) return
    const hide = setTimeout(() => say(''), 8000)
    return () => clearTimeout(hide)
  }, [now])
  return (
    <p role="status" className="fixed top-14 right-(--gutter) z-30 max-w-72 text-[0.9375rem]">
      {now.words && <span className="appear block rounded-lg border border-line bg-raised px-4 py-3">{now.words}</span>}
    </p>
  )
}
