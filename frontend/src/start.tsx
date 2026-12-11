import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router'
import { Home } from './home'
import { useInstalled } from './install'
import { Landing } from './landing'
import { useStored } from './stored'

/** "/" is home, except on your very first visit. */
export function Start() {
  const [entered, setEntered] = useStored('cue.entered', false)
  const installed = useInstalled()
  // "default" is a fresh arrival. Anything else came from inside cue: the landing page or a shared link.
  const inside = useLocation().key !== 'default'
  const home = entered || installed || inside
  const wasLanding = useRef(false)

  useEffect(() => {
    if (home) setEntered(() => true)
    // The address stays the same here, so app.tsx does not see a new page to start reading.
    if (home && wasLanding.current) document.querySelector('main')?.focus({ preventScroll: true })
    wasLanding.current = !home
  }, [home, setEntered])

  return home ? <Home /> : <Landing />
}
