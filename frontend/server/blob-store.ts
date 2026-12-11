/** The feed in private Vercel Blob: `feed.json` now, `feed.previous.json` the last good copy before it.
 *  Reads skip the CDN cache, so a check against the stored feed always sees the newest one. */
import { BlobPreconditionFailedError, get, put } from '@vercel/blob'
import { ConflictError, type Feed, type FeedStore } from './feed.js'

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

const write = (pathname: string, feed: Feed, ifMatch?: string) =>
  put(pathname, JSON.stringify(feed), {
    access: 'private',
    contentType: 'application/json',
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 60,
    ...(ifMatch && { ifMatch }),
  })

export const blobStore: FeedStore = {
  read: () => readJson(CURRENT),
  // The backup is written only once the new feed is in, so a write that lost a race never replaces
  // it. The very first write has no ETag to check (the SDK offers no "only if absent"): Muse is the
  // only writer, so two first feeds at once are not expected.
  async write(feed, version, previous) {
    try {
      await write(CURRENT, feed, version ?? undefined)
    } catch (err) {
      if (err instanceof BlobPreconditionFailedError) throw new ConflictError(String(err))
      throw err
    }
    if (previous) {
      try {
        await write(PREVIOUS, previous)
      } catch (err) {
        console.error('Failed to write backup feed.previous.json:', err)
      }
    }
  },
}
