import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canonical, type Feed, itemHash, MAX_BYTES, semanticProblems } from './feed'

/** Vercel Blob in memory: what api/feed.ts stores, with ETags that change on every write. */
const blobs = vi.hoisted(() => new Map<string, { text: string; etag: string }>())
vi.mock('@vercel/blob', () => {
  class BlobPreconditionFailedError extends Error {}
  let n = 0
  return {
    BlobPreconditionFailedError,
    get: async (pathname: string) => {
      const b = blobs.get(pathname)
      return b ? { stream: new Response(b.text).body, blob: { etag: b.etag } } : null
    },
    put: async (pathname: string, text: string, options: { ifMatch?: string }) => {
      if (options.ifMatch && blobs.get(pathname)?.etag !== options.ifMatch) throw new BlobPreconditionFailedError('etag')
      blobs.set(pathname, { text, etag: `e${++n}` })
      return { pathname }
    },
  }
})

const { GET, POST } = await import('../api/feed')

const SECRET = 'test-secret-not-real'
const sample = (): Feed => JSON.parse(readFileSync(new URL('../../schema/feed.sample.json', import.meta.url), 'utf8')) as Feed
/** Changes the sample's first item and fixes its hash, so only the change under test is wrong. */
const withItem = (change: Record<string, unknown>, feed = sample()): Feed => {
  const item = { ...feed.items[0]!, ...change }
  item.content_hash = itemHash(item)
  return { ...feed, items: [item, ...feed.items.slice(1)] }
}
const later = (feed: Feed, iso: string): Feed => ({ ...feed, generated_at: iso })

const post = (body: unknown, secret: string | null = SECRET) =>
  POST(
    new Request('https://cue.test/api/feed', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(secret !== null && { 'x-cue-feed-secret': secret }) },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
const stored = () => blobs.get('feed.json') && (JSON.parse(blobs.get('feed.json')!.text) as Feed)
const previous = () => blobs.get('feed.previous.json') && (JSON.parse(blobs.get('feed.previous.json')!.text) as Feed)

beforeEach(() => {
  // The sample is from 2026-12-10 14:00 Athens; "now" is two days later, so it is never in the future.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-12T10:00:00Z'))
  blobs.clear()
  vi.stubEnv('CUE_FEED_SECRET', SECRET)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('POST /api/feed', () => {
  it('stores a valid feed, and GET returns it', async () => {
    const res = await post(sample())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ result: 'stored', items: 3 })
    expect(stored()).toEqual(sample())
    const got = await GET()
    expect(got.status).toBe(200)
    expect(got.headers.get('cache-control')).toContain('s-maxage')
    expect(await got.json()).toEqual(sample())
  })

  it('GET says 404 before the first feed', async () => {
    expect((await GET()).status).toBe(404)
  })

  it('refuses a wrong or missing secret, and everything when the server has none', async () => {
    expect((await post(sample(), 'wrong')).status).toBe(401)
    expect((await post(sample(), null)).status).toBe(401)
    vi.stubEnv('CUE_FEED_SECRET', '')
    expect((await post(sample(), '')).status).toBe(401)
    expect(stored()).toBeUndefined()
  })

  it('refuses a body over 1 MB', async () => {
    const big = JSON.stringify({ ...sample(), padding: 'x'.repeat(MAX_BYTES) })
    expect((await post(big)).status).toBe(413)
  })

  it('refuses what is not JSON or breaks the schema, and says where', async () => {
    expect((await post('{not json')).status).toBe(400)
    const res = await post({ ...sample(), items: [{ ...sample().items[0], body: 'the full announcement' }] })
    expect(res.status).toBe(400)
    expect(JSON.stringify(await res.json())).toContain('additional properties')
    for (const bad of [
      withItem({ link: 'https://edu.dmst.aueb.gr/pluginfile.php/1/a.pdf?token=abc' }),
      withItem({ link: 'https://edu.dmst.aueb.gr/mod/../pluginfile.php/1/a.pdf' }),
      withItem({ link: 'https://edu.dmst.aueb.gr/%70luginfile.php/1/a.pdf' }),
      withItem({ link: 'https://elsewhere.example/x' }),
      withItem({ published: '2026-12-07T08:15:00Z' }), // not the Athens clock
      later(sample(), '2026-12-10T23:59:60+02:00'), // leap second
      withItem({ deadline: '2027-01-01T23:59:00+02:00', deadline_origin: 'inferred_text', deadline_evidence: null }),
      withItem({ deadline: '2027-01-01T23:59:00+02:00', deadline_origin: 'inferred_pdf', deadline_evidence: { quote: 'q', page: null, source_id: 'moodle:post:1' } }),
      withItem({ deadline_origin: 'moodle' }), // an origin without a deadline
    ])
      expect((await post(bad)).status).toBe(400)
    expect(stored()).toBeUndefined()
  })

  it('refuses personal data, a wrong hash, duplicate ids and an odd academic year', async () => {
    for (const [change, why] of [
      [{ summary_en: 'Questions to someone@aueb.gr' }, 'an email address'],
      [{ summary_el: 'Τηλέφωνο 210 820 3000' }, 'a phone number'],
      [{ summary_el: 'Κινητό +30 694 123 4567' }, 'a phone number'],
      [{ title: 'Βαθμός για p3200123' }, 'a student number'],
      [{ summary_el: 'Ο φοιτητής με Α.Μ. 8200123' }, 'a student number'],
      [{ summary_el: 'φοιτητής α.μ. 3200123' }, 'a student number'],
      [{ attachments: ['π3200123_ergasia.pdf'] }, 'a student number'],
      [{ summary_el: 'Τηλ. 210 8203 000' }, 'a phone number'],
      [{ summary_en: 'Use wstoken=abc in the URL' }, 'a token'],
      [{ summary_en: 'Key 0123456789abcdef0123456789abcdef here' }, 'a token'],
      [{ id: 'moodle:file:5:/:p3200123_report.pdf' }, 'a student number'],
      [{ link: 'https://edu.dmst.aueb.gr/mod/page/view.php?id=1&note=p3200123' }, 'a student number'],
      [{ link: 'https://edu.dmst.aueb.gr/mod/page/view.php?id=1&x=%E0%A4' }, 'nothing'],
    ] as const) {
      if (why === 'nothing') {
        expect((await post(withItem(change))).status).toBe(200) // a broken escape is no 500
        blobs.clear()
        continue
      }
      const res = await post(withItem(change))
      expect(res.status).toBe(400)
      expect(JSON.stringify(await res.json())).toContain(why)
    }
    const tampered = sample()
    tampered.items[0]!.title = 'Changed after hashing'
    expect(JSON.stringify(await (await post(tampered)).json())).toContain('content_hash')
    const twice = sample()
    twice.items[1] = { ...twice.items[0]! }
    expect(JSON.stringify(await (await post(twice)).json())).toContain('duplicate id')
    expect((await post({ ...sample(), academic_year: '2026-2031' })).status).toBe(400)
    expect(stored()).toBeUndefined()
  })

  it('refuses an older or equal generated_at, and keeps the stored feed', async () => {
    await post(sample())
    const res = await post(withItem({ title: 'Older run' }, later(sample(), '2026-12-10T13:00:00+02:00')))
    expect(res.status).toBe(409)
    expect((await post(withItem({ title: 'Same time' }))).status).toBe(409)
    expect(stored()).toEqual(sample())
  })

  it('changes nothing when the same feed comes again', async () => {
    await post(sample())
    const etag = blobs.get('feed.json')!.etag
    const res = await post(sample())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ result: 'unchanged' })
    expect(blobs.get('feed.json')!.etag).toBe(etag)
  })

  it('keeps the previous good feed when the content changes, and only refreshes when it does not', async () => {
    await post(sample())
    const fresh = later(sample(), '2026-12-10T18:00:00+02:00')
    expect(await (await post(fresh)).json()).toEqual({ result: 'refreshed', items: 3 })
    expect(stored()!.generated_at).toBe(fresh.generated_at)
    expect(previous()).toBeUndefined() // nothing new to keep a copy of

    const changed = withItem({ title: 'Νέα αίθουσα' }, later(sample(), '2026-12-11T08:00:00+02:00'))
    expect(await (await post(changed)).json()).toEqual({ result: 'stored', items: 3 })
    expect(stored()).toEqual(changed)
    expect(previous()).toEqual(fresh)
  })

  it('updates cleanly even when get() returns a weak or mismatched edge ETag', async () => {
    expect((await post(sample())).status).toBe(200)
    // Simulate Vercel edge returning a weak/compressed ETag on private JSON reads.
    blobs.set('feed.json', { text: blobs.get('feed.json')!.text, etag: 'W/"compressed-edge-etag"' })
    const next = withItem({ title: 'Updated after weak ETag' }, later(sample(), '2026-12-10T18:00:00+02:00'))
    const res = await post(next)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ result: 'stored', items: 3 })
    expect(stored()).toEqual(next)
    expect(previous()).toEqual(sample())
  })
})

describe('the personal-data rules', () => {
  it('pass normal course text', async () => {
    const fine = [
      'FINAL ΕΞΑΜ 2027', 'ΤΜΗΜΑ Μ 2027', 'Παράδοση έως 15/1/2027 23:59', 'Εργαστήριο 10:00-12:00 στην αίθουσα Α 2027',
      'Send the Bearer token: see lab 3', 'Κωδικός μαθήματος 3101, έτος 2026-2027', 'Από 2027-01-15 έως 2027-01-29',
    ]
    for (const summary_el of fine) {
      blobs.clear()
      const res = await post(withItem({ summary_el }))
      expect([summary_el, res.status]).toEqual([summary_el, 200])
    }
  })
})

describe('project details', () => {
  const details = {
    goal: 'Ανάλυση κλάδου με SWOT και PESTEL.',
    deliverables: ['Αναφορά 10 σελίδων', 'Παρουσίαση 15 διαφανειών'],
    requirements: ['Τουλάχιστον 5 πηγές'],
    submission: 'Ένα PDF στο Moodle',
    grading: '30% του τελικού βαθμού',
    team: 'Ομάδες 4–5 ατόμων',
  }

  it('are optional, accepted when present, and part of content_hash', async () => {
    expect((await post(withItem({ details: {} }))).status).toBe(200)
    blobs.clear()
    expect((await post(withItem({ details }))).status).toBe(200)
    blobs.clear()
    expect((await post(withItem({ details: null }))).status).toBe(200)
    blobs.clear()
    const tampered = withItem({ details })
    ;(tampered.items[0]!.details as { goal: string }).goal = 'Changed after hashing'
    expect(JSON.stringify(await (await post(tampered)).json())).toContain('content_hash')
  })

  it('must match the schema', async () => {
    for (const bad of [
      { ...details, lang: 'el' }, // no lang field any more: Greek only
      { ...details, body: 'the full assignment text' },
      { ...details, deliverables: ['two\nlines'] },
      { ...details, goal: 'x'.repeat(601) },
    ]) {
      expect((await post(withItem({ details: bad }))).status).toBe(400)
    }
  })

  it('go through the personal-data rules', async () => {
    for (const [change, why] of [
      [{ ...details, requirements: ['Questions to someone@aueb.gr'] }, 'an email address'],
      [{ ...details, team: 'Με τον p3200123' }, 'a student number'],
      [{ ...details, grading: 'Τηλ. 210 8203 000' }, 'a phone number'],
    ] as const) {
      const res = await post(withItem({ details: change }))
      expect(res.status).toBe(400)
      expect(JSON.stringify(await res.json())).toContain(why)
    }
  })
})

describe('deadline_note', () => {
  it('is optional, a single short line, and checked for personal data', async () => {
    expect((await post(withItem({ deadline_note: 'πριν την εξεταστική' }))).status).toBe(200)
    blobs.clear()
    expect((await post(withItem({ deadline_note: 'δύο\nγραμμές' }))).status).toBe(400)
    expect((await post(withItem({ deadline_note: 'x'.repeat(121) }))).status).toBe(400)
    const res = await post(withItem({ deadline_note: 'στείλε στο someone@aueb.gr' }))
    expect(JSON.stringify(await res.json())).toContain('an email address')
  })
})

describe('the clock', () => {
  it('refuses a feed from the future, so a wrong clock cannot lock out later feeds', async () => {
    const res = await post(later(sample(), '2026-12-13T09:00:00+02:00'))
    expect(res.status).toBe(400)
    expect(JSON.stringify(await res.json())).toContain('in the future')
  })
})

describe('storage', () => {
  it('backs up the replaced feed to feed.previous.json on content change', async () => {
    await post(sample())
    const y = withItem({ title: 'Y' }, later(sample(), '2026-12-10T18:00:00+02:00'))
    const z = withItem({ title: 'Z' }, later(sample(), '2026-12-11T08:00:00+02:00'))
    expect((await post(y)).status).toBe(200)
    expect((await post(z)).status).toBe(200)
    expect(stored()).toEqual(z)
    expect(previous()).toEqual(y)
  })

  it('a feed.json that is not JSON reads as none, and the next good feed replaces it', async () => {
    blobs.set('feed.json', { text: '<html>', etag: 'broken' })
    expect((await GET()).status).toBe(404)
    expect((await post(sample())).status).toBe(200)
    expect(stored()).toEqual(sample())
  })
})

describe('the feed format', () => {
  it('the sample has correct hashes and no semantic problems', () => {
    for (const item of sample().items) expect(itemHash(item)).toBe(item.content_hash)
    expect(semanticProblems(sample())).toEqual([])
  })

  it('canonical JSON sorts keys at every level and keeps Greek as is', () => {
    expect(canonical({ b: 1, a: { d: [2, { z: 'Ω', y: null }], c: true } })).toBe('{"a":{"c":true,"d":[2,{"y":null,"z":"Ω"}]},"b":1}')
  })
})
