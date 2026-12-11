/** The feed in private Vercel Blob: `feed.json` now, `feed.previous.json` the last good copy before it.
 *  Reads skip the CDN cache, so a check against the stored feed always sees the newest one. */
import { get, put } from '@vercel/blob'
import type { Feed, FeedStore } from './feed.js'

const CURRENT = 'feed.json'
const PREVIOUS = 'feed.previous.json'

async function readJson(pathname: string): Promise<{ feed: Feed; version: string } | null> {
  const found = await get(pathname, { access: 'private', useCache: false })
  if (!found) return null
  const text = await new Response(found.stream).text()
  try {
    return { feed: JSON.parse(text) as Feed, version: found.blob.etag }
  } catch {
    // Never written by cue, but if it happens: treat it as no feed, so the next good POST replaces it.
    return null
  }
}

const write = (pathname: string, feed: Feed) =>
  put(pathname, JSON.stringify(feed), {
    access: 'private',
    contentType: 'application/json',
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 60,
  })

export const blobStore: FeedStore = {
  read: () => readJson(CURRENT),
  // Note: `get()` returns the HTTP response ETag (weak/compressed for JSON on Vercel's edge), which
  // does not match the raw storage ETag expected by `put({ ifMatch })`. Muse is the only writer and
  // `receive()` already enforces monotonic `generated_at`, so we overwrite directly and then back up.
  async write(feed, _version, previous) {
    await write(CURRENT, feed)
    if (previous) {
      try {
        await write(PREVIOUS, previous)
      } catch (err) {
        console.error('Failed to write backup feed.previous.json:', err)
      }
    }
  },
}
