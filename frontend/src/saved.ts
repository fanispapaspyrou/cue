import type { Data } from './feed'

/** The last good data, so cue still opens without internet. Not localStorage: courses can outgrow it. */
const CACHE = 'cue-data'
const KEY = '/saved'

export interface Saved {
  data: Data
  /** When it was loaded, in ms. */
  at: number
}

export async function save(data: Data) {
  try {
    const cache = await caches.open(CACHE)
    await cache.put(KEY, Response.json({ data, at: Date.now() } satisfies Saved))
  } catch {
    // Storage is blocked or full: cue then needs internet to open.
  }
}

export async function readSaved(): Promise<Saved | null> {
  try {
    const found = await (await caches.open(CACHE)).match(KEY)
    return found ? ((await found.json()) as Saved) : null
  } catch {
    return null
  }
}

/** Drop cached course data on sign-out or account deletion so the next visitor never sees it. */
export async function clearSaved() {
  try {
    const cache = await caches.open(CACHE)
    await cache.delete(KEY)
  } catch {
    // Storage blocked or unavailable.
  }
}
