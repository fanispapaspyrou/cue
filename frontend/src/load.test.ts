import { afterEach, expect, it, vi } from 'vitest'
import { loadData, readEvent, UnauthorizedError } from './load'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('refuses what cannot be shown, and repairs the rest', () => {
  for (const bad of [null, 'x', 3, {}, { id: 'a', title: 't' }, { id: 'a', title: 't', starts: 20261205 }, { id: 'a', title: 't', starts: 'soon' }])
    expect(readEvent(bad)).toBeNull()
  expect(readEvent({ id: 'a', title: 't', starts: '2026-12-20', ends: '2026-12-02', place: { x: 1 }, announced: 'x' })).toEqual({
    id: 'a', title: 't', starts: '2026-12-20', ends: null, summary: '', place: '', price: '', url: '', announced: 0,
  })
})

it('sends the bearer token on every /api call and throws UnauthorizedError on 401', async () => {
  const seen: Array<{ url: string; auth: string | null }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      const headers = new Headers(init?.headers)
      seen.push({ url, auth: headers.get('authorization') })
      if (url.endsWith('/api/status')) return Response.json({ last_check: null, last_attempt: null, last_result: null })
      return Response.json([])
    }),
  )

  await loadData(null, 'test-jwt-123')
  expect(seen.map((s) => s.url).sort()).toEqual([
    '/api/changes?since=30d',
    '/api/courses',
    '/api/events',
    '/api/groups',
    '/api/hackathons',
    '/api/status',
  ])
  for (const call of seen) expect(call.auth).toBe('Bearer test-jwt-123')

  // Without a token (local `cue serve`), no Authorization header is sent.
  seen.length = 0
  await loadData(null)
  for (const call of seen) expect(call.auth).toBeNull()

  // A 401 surfaces as UnauthorizedError so the app clears the session.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ detail: 'sign-in required' }), { status: 401 })),
  )
  await expect(loadData(null, 'expired-jwt')).rejects.toBeInstanceOf(UnauthorizedError)
})
