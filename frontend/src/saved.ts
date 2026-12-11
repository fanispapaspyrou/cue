import { isFeed } from './load'
import type { Feed } from './types'

/** Stores the last good feed in the Cache API so cue still opens offline. */
const CACHE = 'cue-data'
const KEY = '/saved-feed'

export interface SavedFeed {
  feed: Feed
  at: number
}

export async function saveFeed(feed: Feed): Promise<void> {
  try {
    const cache = await caches.open(CACHE)
    await cache.put(KEY, Response.json({ feed, at: Date.now() } satisfies SavedFeed))
  } catch {
    // Storage blocked or full: cue works online without cache.
  }
}

export async function readSavedFeed(): Promise<SavedFeed | null> {
  try {
    const found = await (await caches.open(CACHE)).match(KEY)
    if (!found) return null
    const parsed = (await found.json()) as Partial<SavedFeed>
    if (!isFeed(parsed?.feed) || typeof parsed.at !== 'number') return null
    return { feed: parsed.feed, at: parsed.at }
  } catch {
    return null
  }
}
