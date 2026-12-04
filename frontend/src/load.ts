import type { Data } from './feed'
import { parseWall } from './time'
import type { AthensEvent, ChangeEvent, Course, Group, Hackathon, HiddenProject, PackResponse, Status } from './types'

export class UnauthorizedError extends Error {}

/** JSON from the API, or null when that part of the API does not exist yet. */
async function getJson(path: string, token?: string | null): Promise<unknown> {
  const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {}
  const res = await fetch(`/api/${path}`, { cache: 'no-store', headers, signal: AbortSignal.timeout(15_000) })
  if (res.status === 401) throw new UnauthorizedError(`GET /api/${path}: 401`)
  // A static host answers unknown paths with index.html: that is also "does not exist".
  const isJson = res.headers.get('content-type')?.includes('json') ?? false
  if (res.status === 404 || (res.ok && !isJson)) return null
  if (!res.ok) throw new Error(`GET /api/${path}: ${res.status}`)
  return res.json()
}

/** A list from the API, or null when that part of the API does not exist yet. */
async function get(path: string, token?: string | null): Promise<unknown[] | null> {
  const list = await getJson(path, token)
  if (list !== null && !Array.isArray(list)) throw new Error(`GET /api/${path}: not a list`)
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

const iso = (x: unknown) => (typeof x === 'string' && !Number.isNaN(Date.parse(x)) ? x : null)

/** Null when it cannot be shown: no id, no kind, or no time it was found. */
export function readChange(x: unknown): ChangeEvent | null {
  if (!isRaw(x) || !text(x.id) || !text(x.kind) || !iso(x.detected)) return null
  const source = isRaw(x.source) ? x.source : {}
  const course = isRaw(x.course) ? x.course : {}
  return {
    id: text(x.id),
    detected: text(x.detected),
    category: x.category === 'project' ? 'project' : 'raw',
    kind: text(x.kind),
    title: text(x.title),
    summary: text(x.summary),
    source: { source_id: text(source.source_id), title: text(source.title), url: text(source.url) },
    before: x.before ?? null,
    after: x.after ?? null,
    course: { id: typeof course.id === 'number' ? course.id : 0, shortname: text(course.shortname) },
    ...(text(x.project_id) && { project_id: text(x.project_id) }),
  }
}

export function readStatus(x: unknown): Status | null {
  if (!isRaw(x)) return null
  const result = x.last_result
  const can = isRaw(x.capabilities) ? x.capabilities : {}
  return {
    last_check: iso(x.last_check),
    last_attempt: iso(x.last_attempt),
    last_result: result === 'ok' || result === 'partial' || result === 'failed' ? result : null,
    // Only an explicit true: a backend that does not say cannot do it.
    capabilities: { pack: can.pack === true, hide: can.hide === true },
  }
}

/** The Copy for AI pack of one project, built by local `cue serve`. */
export async function fetchPack(projectId: string): Promise<PackResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/pack`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  })
  const isJson = res.headers.get('content-type')?.includes('json') ?? false
  if (!res.ok || !isJson) throw new Error(`pack: ${res.status}`)
  const body = (await res.json()) as PackResponse
  if (typeof body.markdown !== 'string' || !body.markdown) throw new Error('pack: empty')
  return body
}

/** "Not a project" (hide) or its undo. The header proves the request comes from cue's own page. */
export async function setProjectHidden(projectId: string, hide: boolean): Promise<void> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/hide`, {
    method: hide ? 'POST' : 'DELETE',
    headers: { 'X-Cue-Request': '1' },
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`hide: ${res.status}`)
}

export async function fetchHidden(): Promise<HiddenProject[]> {
  const list = await get('hidden')
  return (list ?? []).filter(isRaw).flatMap((x) => {
    if (!text(x.id)) return []
    const c = isRaw(x.course) ? x.course : null
    const course = c && typeof c.id === 'number' ? { id: c.id, shortname: text(c.shortname), fullname: text(c.fullname) } : null
    return [{ id: text(x.id), title: text(x.title) || null, course }]
  })
}

function readGroup(x: unknown): Group | null {
  if (!isRaw(x) || !text(x.id) || !text(x.item_id) || !Array.isArray(x.people)) return null
  const people = x.people.filter(isRaw).map((p) => ({ name: text(p.name), contact: text(p.contact) }))
  return { id: text(x.id), item_id: text(x.item_id), people, note: text(x.note) }
}

/** Loads everything. Only courses (or a 401) may fail the whole load: a broken events list must
 *  never take the deadlines down with it, so the others keep what they had and are named in `problems`. */
export async function loadData(before: Data | null, token?: string | null): Promise<Data> {
  const problems: Data['problems'] = []

  async function optional<T>(name: Data['problems'][number], read: (x: unknown) => T | null, old: T[], path: string = name) {
    try {
      const raw = (await get(path, token)) ?? []
      const good = raw.map(read).filter((x) => x !== null)
      if (good.length < raw.length) problems.push(name)
      return good
    } catch (err) {
      if (err instanceof UnauthorizedError) throw err
      problems.push(name)
      return old
    }
  }

  const [courses, events, hackathons, groups, changes, status] = await Promise.all([
    get('courses', token) as Promise<Course[] | null>,
    optional('events', readEvent, before?.events ?? []),
    optional('hackathons', readHackathon, before?.hackathons ?? []),
    optional('groups', readGroup, before?.groups ?? []),
    // A month: home shows the last week, a project page everything that month.
    optional('changes', readChange, before?.changes ?? [], 'changes?since=30d'),
    // Without it the app cannot tell how old the data is, so it says nothing rather than guess.
    getJson('status', token).then(readStatus, (err) => {
      if (err instanceof UnauthorizedError) throw err
      return before?.status ?? null
    }),
  ])
  // Courses that were there a moment ago did not stop existing.
  if (courses === null && before?.courses) throw new Error('the backend went away')
  return { courses, events, hackathons, groups, changes, status, problems }
}
