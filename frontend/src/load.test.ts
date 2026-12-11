import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadFeed } from './load'

afterEach(() => vi.unstubAllGlobals())

describe('loadFeed', () => {
  it('returns ok with a valid feed', async () => {
    const sample = {
      schema_version: 1,
      generated_at: '2026-12-12T09:00:00+02:00',
      academic_year: '2026-2027',
      source_status: { state: 'ok', last_successful_moodle_check: '2026-12-12T09:00:00+02:00' },
      items: [],
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(sample)))
    expect(await loadFeed()).toEqual({ status: 'ok', feed: sample })
  })

  it('returns empty on 404 or non-JSON static fallback', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"error":"no feed yet"}', { status: 404, headers: { 'content-type': 'application/json' } })))
    expect(await loadFeed()).toEqual({ status: 'empty' })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })))
    expect(await loadFeed()).toEqual({ status: 'empty' })
  })

  it('throws on 500 or malformed JSON shape', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('oops', { status: 500 })))
    await expect(loadFeed()).rejects.toThrow(/500/)

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ hello: 'world' })))
    await expect(loadFeed()).rejects.toThrow(/unexpected feed shape/)
  })
})
