/** GET and POST /api/feed (docs/SPEC.md). Muse POSTs with the X-Cue-Feed-Secret header; the page GETs. */
import { blobStore } from '../server/blob-store.js'
import { type Answer, MAX_BYTES, receive, SECRET_HEADER, secretOk } from '../server/feed.js'

const json = ({ status, body }: Answer, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } })

export async function GET(): Promise<Response> {
  try {
    const current = await blobStore.read()
    if (!current) return json({ status: 404, body: { error: 'no feed yet' } })
    // Muse sends every few hours: a few minutes at the CDN is fresh enough, and a day of stale copy
    // keeps the page up if Blob has a bad moment.
    return Response.json(current.feed, { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400' } })
  } catch (err) {
    console.error('GET /api/feed failed:', err)
    return json({ status: 500, body: { error: 'could not read feed' } })
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!secretOk(request.headers.get(SECRET_HEADER), process.env.CUE_FEED_SECRET)) return json({ status: 401, body: { error: 'wrong or missing feed secret' } })
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_BYTES) return json({ status: 413, body: { error: `feed is over ${MAX_BYTES} bytes` } })
  let raw: string
  try {
    raw = await request.text()
  } catch {
    return json({ status: 400, body: { error: 'could not read request body' } })
  }
  try {
    return json(await receive(raw, blobStore))
  } catch (err) {
    console.error('POST /api/feed failed:', err)
    return json({ status: 500, body: { error: 'could not store feed' } })
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === 'GET') return GET()
    if (request.method === 'POST') return POST(request)
    return json({ status: 405, body: { error: 'method not allowed' } }, { Allow: 'GET, POST' })
  },
}
