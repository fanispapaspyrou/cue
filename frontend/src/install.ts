import { useSyncExternalStore } from 'react'

/** Chrome, Edge and Android hand the page this event when cue can be installed. */
interface InstallOffer extends Event {
  prompt: () => Promise<unknown>
}

/** Remembered, because in a normal tab the browser does not say that cue is already on this device. */
const KEY = 'cue.installed'
function remember(yes: boolean) {
  installed = yes
  // Browsers without this event never tell us that cue was removed, so do not remember it there.
  if (!('onbeforeinstallprompt' in window)) return
  try {
    if (yes) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    // Storage is blocked: known for this visit only.
  }
}
function remembered() {
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    return false
  }
}

const inApp = () =>
  matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && navigator.standalone === true)

let offer: InstallOffer | null = null
let installed = remembered()
if (inApp()) remember(true)
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((l) => l())

// The offer can come before anything is drawn, so listen from the start (main.tsx imports this early).
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault() // cue's own button asks, not a banner
  offer = e as InstallOffer
  if (!inApp()) remember(false) // It is only offered when cue is not there, so it was removed.
  tell()
})
window.addEventListener('appinstalled', () => {
  remember(true)
  offer = null
  tell()
})

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const useInstalled = () => useSyncExternalStore(subscribe, () => installed)

/** Opens the browser's install window. False when there is none to open: then say how to do it by hand. */
export function askToInstall(): boolean {
  if (!offer) return false
  void offer.prompt().catch(() => {})
  offer = null // it works once
  return true
}

/** Where the install option hides in browsers that will not open it for us. */
export function installWay(): 'iphone' | 'mac' | 'firefox' | 'menu' {
  const ua = navigator.userAgent
  // iPads say they are Macs, but Macs have no touch screen.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iphone'
  if (/Firefox/.test(ua) && !/Android/.test(ua)) return 'firefox'
  if (/Macintosh/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) return 'mac'
  return 'menu'
}
