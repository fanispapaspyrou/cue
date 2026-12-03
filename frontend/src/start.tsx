import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router'
import { Home } from './home'
import { useInstalled } from './install'
import { Landing } from './landing'
import { authEnabled, useSession } from './session'
import { useStored } from './stored'
import { useText } from './text'

/** "/" is home, except on your very first visit — and when hosted, always the public landing page
 *  until you are signed in. */
export function Start() {
  const t = useText()
  const session = useSession()
  const [entered, setEntered] = useStored('cue.entered', false)
  const installed = useInstalled()
  // "default" is a fresh arrival. Anything else came from inside cue: the landing page or a shared link.
  const inside = useLocation().key !== 'default'
  const signedOutHosted = authEnabled && !session.token
  const home = authEnabled ? Boolean(session.token) : entered || installed || inside
  const wasLanding = useRef(false)

  useEffect(() => {
    if (home) setEntered(() => true)
    // The address stays the same here, so app.tsx does not see a new page to start reading.
    if (home && wasLanding.current) document.querySelector('main')?.focus({ preventScroll: true })
    wasLanding.current = !home
  }, [home, setEntered])

  if (authEnabled && !session.ready) {
    return (
      <main tabIndex={-1} className="min-h-dvh outline-none">
        <title>cue</title>
        <p className="sr-only">{t.loading}</p>
      </main>
    )
  }
  if (signedOutHosted) return <Landing />
  return home ? <Home /> : <Landing />
}
