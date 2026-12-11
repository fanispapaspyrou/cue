import type { Feed } from './types'

export type LoadResult = { status: 'ok'; feed: Feed } | { status: 'empty' }

export function isFeed(x: unknown): x is Feed {
  if (typeof x !== 'object' || x === null) return false
  const f = x as Record<string, unknown>
  const status = f.source_status as Record<string, unknown> | null | undefined
  const state = status && typeof status === 'object' ? status.state : null
  return (
    f.schema_version === 1 &&
    typeof f.generated_at === 'string' &&
    typeof f.academic_year === 'string' &&
    (state === 'ok' || state === 'partial' || state === 'failed') &&
    Array.isArray(f.items)
  )
}

/** Fetches GET /api/feed. Returns `empty` on 404 or non-JSON dev/static fallback; throws on server/network errors. */
export async function loadFeed(): Promise<LoadResult> {
  const res = await fetch('/api/feed', { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
  const isJson = res.headers.get('content-type')?.includes('json') ?? false
  if (res.status === 404 || (res.ok && !isJson)) return { status: 'empty' }
  if (!res.ok) throw new Error(`GET /api/feed: ${res.status}`)
  const body: unknown = await res.json()
  if (!isFeed(body)) throw new Error('GET /api/feed: unexpected feed shape')
  return { status: 'ok', feed: body }
}
