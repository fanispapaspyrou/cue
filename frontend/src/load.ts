import type { Data } from './feed'
import { parseWall } from './time'
import type { AthensEvent, Course, Group, Hackathon } from './types'

/** A list from the API, or null when that part of the API does not exist yet. */
async function get(name: string): Promise<unknown[] | null> {
  const res = await fetch(`/api/${name}`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
  // A static host answers unknown paths with index.html: that is also "does not exist".
  const isJson = res.headers.get('content-type')?.includes('json') ?? false
  if (res.status === 404 || (res.ok && !isJson)) return null
  if (!res.ok) throw new Error(`GET /api/${name}: ${res.status}`)
  const list: unknown = await res.json()
  if (!Array.isArray(list)) throw new Error(`GET /api/${name}: not a list`)
  return list
}

type Raw = Record<string, unknown>
const isRaw = (x: unknown): x is Raw => typeof x === 'object' && x !== null
const text = (x: unknown) => (typeof x === 'string' ? x : '')

/** What events and hackathons share. Null when it cannot be shown: no id, no title, or no start. */
function basics(x: unknown) {
  if (!isRaw(x)) return null
  const [id, title, starts] = [text(x.id), text(x.title), text(x.starts)]
  const from = parseWall(starts)
  if (!id || !title || !from) return null
  const ends = text(x.ends)
  const to = parseWall(ends)
  return {
    id,
    title,
    starts,
    // An end before the start is a typo. Believing it would hide the thing as already over.
    ends: to && to.ms >= from.ms ? ends : null,
    summary: text(x.summary),
    place: text(x.place),
    url: text(x.url),
    announced: typeof x.announced === 'number' ? x.announced : 0,
    raw: x,
  }
}

export function readEvent(x: unknown): AthensEvent | null {
  const b = basics(x)
  if (!b) return null
  const { raw, ...rest } = b
  return { ...rest, price: text(raw.price) }
}

export function readHackathon(x: unknown): Hackathon | null {
  const b = basics(x)
  if (!b) return null
  const { raw, ...rest } = b
  return { ...rest, apply_by: text(raw.apply_by) || null, team: text(raw.team), prize: text(raw.prize) }
}

function readGroup(x: unknown): Group | null {
  if (!isRaw(x) || !text(x.id) || !text(x.item_id) || !Array.isArray(x.people)) return null
  const people = x.people.filter(isRaw).map((p) => ({ name: text(p.name), contact: text(p.contact) }))
  return { id: text(x.id), item_id: text(x.item_id), people, note: text(x.note) }
}

/** Loads everything. Only courses may fail the whole load: a broken events list must never take the
 *  deadlines down with it, so the others keep what they had and are named in `problems`. */
export async function loadData(before: Data | null): Promise<Data> {
  const problems: Data['problems'] = []

  async function optional<T>(name: 'events' | 'hackathons' | 'groups', read: (x: unknown) => T | null, old: T[]) {
    try {
      const raw = (await get(name)) ?? []
      const good = raw.map(read).filter((x) => x !== null)
      if (good.length < raw.length) problems.push(name)
      return good
    } catch {
      problems.push(name)
      return old
    }
  }

  const [courses, events, hackathons, groups] = await Promise.all([
    get('courses') as Promise<Course[] | null>,
    optional('events', readEvent, before?.events ?? []),
    optional('hackathons', readHackathon, before?.hackathons ?? []),
    optional('groups', readGroup, before?.groups ?? []),
  ])
  // Courses that were there a moment ago did not stop existing.
  if (courses === null && before?.courses) throw new Error('the backend went away')
  return { courses, events, hackathons, groups, problems }
}
