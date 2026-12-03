import { useCallback } from 'react'
import { flushSync } from 'react-dom'
import { useStored } from './stored'

let revealing = false

/** White unless you pick dark. index.html reads the same key before the first paint. */
export function useDark(): [boolean, (from: Element) => void] {
  const [theme, setTheme] = useStored<'light' | 'dark'>('cue.theme', 'light')

  /** The new colours spread out from the button that was pressed. */
  const toggle = useCallback(
    (from: Element) => {
      const root = document.documentElement
      const change = () => {
        // The browser may run this a moment after the press, so flip what is there by then.
        flushSync(() =>
          setTheme((old) => {
            const next = old === 'dark' ? 'light' : 'dark'
            root.dataset.theme = next
            return next
          }),
        )
      }
      // Never a second reveal on top of a running one: overlapping transitions can crash the tab in Chrome.
      if (revealing || !('startViewTransition' in document) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        change()
        return
      }
      const box = from.getBoundingClientRect()
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
      const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
      revealing = true
      root.dataset.reveal = ''
      const transition = document.startViewTransition(change)
      transition.ready
        .then(() =>
          root.animate(
            { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
            { duration: 420, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' },
          ),
        )
        .catch(() => {}) // Skipped, for example by opening another page. The colours changed anyway.
      void transition.finished.finally(() => {
        revealing = false
        delete root.dataset.reveal
      })
    },
    [setTheme],
  )
  return [theme === 'dark', toggle]
}
