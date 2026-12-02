import { useCallback } from 'react'
import { useStored } from './stored'

/** White unless you pick dark. index.html reads the same key before the first paint. */
export function useDark(): [boolean, () => void] {
  const [theme, setTheme] = useStored<'light' | 'dark'>('cue.theme', 'light')
  const toggle = useCallback(() => setTheme((x) => (x === 'dark' ? 'light' : 'dark')), [setTheme])
  return [theme === 'dark', toggle]
}
