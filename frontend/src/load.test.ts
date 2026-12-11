import { afterEach, expect, it, vi } from 'vitest'
import { loadData, readChange } from './load'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('refuses a change that cannot be shown', () => {
  for (const bad of [null, 'x', 3, {}, { id: 'a', kind: 'k' }, { id: 'a', kind: 'k', detected: 'soon' }]) expect(readChange(bad)).toBeNull()
})

it('asks for courses, changes and status, and keeps old changes when that list fails', async () => {
  const seen: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      seen.push(url)
      if (url.endsWith('/api/status')) return Response.json({ last_check: null, last_attempt: null, last_result: null })
      if (url.includes('/api/changes')) return new Response('', { status: 500 })
      return Response.json([])
    }),
  )
  const old = { id: 'c1', detected: '2026-12-01T10:00:00+02:00', category: 'raw' as const, kind: 'file_added', title: '', summary: '', source: { source_id: '', title: '', url: '' }, before: null, after: null, course: { id: 1, shortname: 'x' } }
  const data = await loadData({ courses: [], changes: [old], status: null, problems: [] })
  expect(seen.toSorted()).toEqual(['/api/changes?since=30d', '/api/courses', '/api/status'])
  expect(data.changes).toEqual([old])
  expect(data.problems).toEqual(['changes'])
})
