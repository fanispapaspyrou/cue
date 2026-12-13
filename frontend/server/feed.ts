/** Checks and stores the feed Muse POSTs (docs/SPEC.md, "Server checks"). No network here: storage
 *  comes in as a `FeedStore`, so tests run against memory and api/feed.ts against Vercel Blob. */
import { createHash, timingSafeEqual } from 'node:crypto'
import { Ajv2020 } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import schema from '../../schema/feed.schema.json' with { type: 'json' }

export const MAX_BYTES = 1_000_000
export const SECRET_HEADER = 'x-cue-feed-secret'
const HOST = 'edu.dmst.aueb.gr'

export interface FeedItem {
  id: string
  course: { id: number; name: string }
  title: string
  summary_el: string
  summary_en?: string
  published: string
  modified: string
  deadline: string | null
  deadline_evidence: { quote: string; page: number | null; source_id: string } | null
  deadline_note?: string | null
  link: string
  attachments: string[]
  content_hash: string
  details?: ItemDetails | null
  [key: string]: unknown
}

export interface ItemDetails {
  goal?: string
  deliverables?: string[]
  requirements?: string[]
  submission?: string
  grading?: string
  team?: string
}

/** Every free text in `details`, for the personal-data rules. */
function detailTexts(d: ItemDetails | null | undefined): string[] {
  if (!d) return []
  return [d.goal, ...(d.deliverables ?? []), ...(d.requirements ?? []), d.submission, d.grading, d.team].filter((t): t is string => t !== undefined)
}

export interface Feed {
  schema_version: 1
  generated_at: string
  academic_year: string
  source_status: { state: 'ok' | 'partial' | 'failed'; last_successful_moodle_check: string | null }
  items: FeedItem[]
}

/** Where the feed lives. `version` lets a write fail when someone else wrote in between. */
export interface FeedStore {
  read(): Promise<{ feed: Feed; version: string } | null>
  /** Writes `feed` as current. With `previous`, first keeps it as the last good copy. Throws
   *  `ConflictError` when the current feed is no longer `version`. */
  write(feed: Feed, version: string | null, previous: Feed | null): Promise<void>
}

export class ConflictError extends Error {}

/** JSON with sorted keys, no whitespace, non-ASCII kept: the form `content_hash` is taken over. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

export function itemHash(item: Record<string, unknown>): string {
  const { content_hash: _ignored, ...rest } = item
  return `sha256:${sha256(canonical(rest))}`
}

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats.default(ajv)
const validate = ajv.compile<Feed>(schema)

/** Constant time, also when the lengths differ. A server without a secret accepts nothing. */
export function secretOk(given: string | null, expected: string | undefined): boolean {
  if (!expected || !given) return false
  return timingSafeEqual(createHash('sha256').update(given).digest(), createHash('sha256').update(expected).digest())
}

const PERSONAL: [string, RegExp][] = [
  ['an email address', /[\w.+-]+@[\w-]+(\.[\w-]+)+/],
  // Greek mobiles (69…) and landlines (2…): ten digits in any grouping, with or without +30.
  ['a phone number', /(?<!\d)(\+?30[\s.-]?)?(69|2\d)(?:[\s.-]?\d){8}(?!\d)/],
  // AUEB student numbers: p3200123, f2822001, t8200123, π3200123.
  ['a student number', /(?<![\p{L}\d])[pftπ]\d{7}(?!\d)/iu],
  // "Α.Μ. 3200123", "αμ: 3200123", "AM 3200123": the letters as a word of their own, then digits.
  ['a student number', /(?<!\p{L})(α\.?\s?μ\.?)(?!\p{L})\s*:?\s*\d{4,}/iu],
  ['a student number', /(?<!\p{L})A\.?M\.?(?!\p{L})\s*:?\s*\d{4,}/u],
  ['a token', /(ws|private)?token\s*=/i],
  // A bare Moodle token: 32 hex characters.
  ['a token', /(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/i],
]

/** Percent-escapes read as text, so an escaped name is still found. A broken escape stays as is. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** A clock that ran ahead would lock out every later feed (409), so the future is refused. */
const CLOCK_SLACK = 10 * 60_000

/** Problems a schema cannot see. Empty when the feed is fine. */
export function semanticProblems(feed: Feed, now = Date.now()): string[] {
  const problems: string[] = []
  const generatedMs = Date.parse(feed.generated_at)
  if (Number.isNaN(generatedMs)) problems.push(`generated_at ${feed.generated_at} is not a valid timestamp`)
  else if (generatedMs > now + CLOCK_SLACK) problems.push(`generated_at ${feed.generated_at} is in the future`)
  const [from, to] = feed.academic_year.split('-').map(Number)
  if (to !== from! + 1) problems.push(`academic_year ${feed.academic_year} must span one year`)
  const seen = new Set<string>()
  for (const item of feed.items) {
    const at = `item ${item.id}`
    if (seen.has(item.id)) problems.push(`${at}: duplicate id`)
    seen.add(item.id)
    const publishedMs = Date.parse(item.published)
    const modifiedMs = Date.parse(item.modified)
    if (Number.isNaN(publishedMs) || Number.isNaN(modifiedMs)) problems.push(`${at}: published or modified is not a valid timestamp`)
    else if (modifiedMs < publishedMs) problems.push(`${at}: modified is before published`)
    if (item.deadline !== null && Number.isNaN(Date.parse(item.deadline))) problems.push(`${at}: deadline is not a valid timestamp`)
    if (itemHash(item) !== item.content_hash) problems.push(`${at}: content_hash does not match the item`)
    const link = URL.parse(item.link)
    if (!link || link.protocol !== 'https:' || link.hostname !== HOST || link.username || link.password || link.port) {
      problems.push(`${at}: link must be a plain https://${HOST}/ address`)
      continue
    }
    if (/\/(webservice\/|pluginfile\.)/i.test(decoded(link.pathname))) problems.push(`${at}: link points to a download endpoint`)
    if ([...link.searchParams.keys()].some((k) => /token/i.test(k))) problems.push(`${at}: link carries a token`)
    const texts = [
      item.id,
      item.title,
      item.summary_el,
      item.summary_en ?? '',
      item.course.name,
      ...item.attachments,
      item.deadline_evidence?.quote ?? '',
      item.deadline_evidence?.source_id ?? '',
      item.deadline_note ?? '',
      ...detailTexts(item.details),
      decoded(link.pathname + link.search + link.hash),
    ]
    for (const [what, pattern] of PERSONAL) if (texts.some((t) => pattern.test(t))) problems.push(`${at}: text contains ${what}`)
  }
  return problems
}

export interface Answer {
  status: number
  body: Record<string, unknown>
}

const no = (status: number, error: string, details: string[] = []): Answer => ({ status, body: { error, ...(details.length > 0 && { details: details.slice(0, 20) }) } })

/** POST /api/feed, from the moment the secret is known to be right. */
export async function receive(raw: string, store: FeedStore): Promise<Answer> {
  if (Buffer.byteLength(raw, 'utf8') > MAX_BYTES) return no(413, `feed is over ${MAX_BYTES} bytes`)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return no(400, 'body is not JSON')
  }
  if (!validate(parsed)) {
    const details = (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`)
    return no(400, 'feed does not match schema/feed.schema.json', details)
  }
  const feed = parsed
  const problems = semanticProblems(feed)
  if (problems.length > 0) return no(400, 'feed breaks the content rules', problems)

  const current = await store.read()
  if (current) {
    // A retry of what is already stored is fine, and writes nothing.
    if (canonical(current.feed) === canonical(feed)) return { status: 200, body: { result: 'unchanged' } }
    if (Date.parse(feed.generated_at) <= Date.parse(current.feed.generated_at))
      return no(409, `generated_at must be newer than the stored ${current.feed.generated_at}`)
  }
  // Same items, newer run: only freshness changed, so the last good copy stays the older content.
  const sameItems = current !== null && canonical(current.feed.items) === canonical(feed.items)
  try {
    await store.write(feed, current?.version ?? null, sameItems ? null : (current?.feed ?? null))
  } catch (err) {
    if (err instanceof ConflictError) return no(409, 'another feed was stored at the same time; send again')
    throw err
  }
  return { status: 200, body: { result: sameItems ? 'refreshed' : 'stored', items: feed.items.length } }
}
