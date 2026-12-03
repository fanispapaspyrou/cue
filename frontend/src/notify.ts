import { useCallback, useSyncExternalStore } from 'react'
import { useStored } from './stored'

/** On iPhones this is only there once cue is installed. */
const supported = () => 'Notification' in window
const permission = () => (supported() ? Notification.permission : 'denied')

// One answer for the whole app: the bell asks, and app.tsx sends.
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  // It can also change in the browser's own settings while cue is open.
  document.addEventListener('visibilitychange', listener)
  return () => {
    listeners.delete(listener)
    document.removeEventListener('visibilitychange', listener)
  }
}

/** The bell. It is on when the browser allows notifications and you did not switch them off here. */
export function useNotify() {
  const [wanted, setWanted] = useStored('cue.notify', true)
  const allowed = useSyncExternalStore(subscribe, permission)
  const on = wanted && allowed === 'granted'

  /** What happened, so the bell can say it. */
  const toggle = useCallback(async (): Promise<'on' | 'off' | 'blocked' | 'unsupported' | 'unanswered'> => {
    if (!supported()) return 'unsupported'
    if (on) {
      setWanted(() => false)
      return 'off'
    }
    const answer = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
    for (const l of listeners) l()
    if (answer === 'default') return 'unanswered'
    if (answer === 'denied') return 'blocked'
    setWanted(() => true)
    return 'on'
  }, [on, setWanted])

  return { on, toggle }
}

/** Phones only show notifications that come from the service worker. `npm run dev` has none. */
export async function notify(title: string, body: string, path: string) {
  const options = { body, tag: path, icon: '/icons/192.png', data: path }
  try {
    const worker = await navigator.serviceWorker?.getRegistration()
    if (worker?.active) await worker.showNotification(title, options)
    else void new Notification(title, options)
  } catch {
    // This browser will not show it. The "New" mark is still there.
  }
}
