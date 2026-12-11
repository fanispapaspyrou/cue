import type { Data } from './feed'
import type { ChangeEvent, Course, Status } from './types'

/** JSON from the API, or null when that part of the API does not exist yet. */
async function getJson(path: string): Promise<unknown> {
  const res = await fetch(`/api/${path}`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
  // A static host answers unknown paths with index.html: that is also "does not exist".
  const isJson = res.headers.get('content-type')?.includes('json') ?? false
  if (res.status === 404 || (res.ok && !isJson)) return null
  if (!res.ok) throw new Error(`GET /api/${path}: ${res.status}`)
  return res.json()
}

/** A list from the API, or null when that part of the API does not exist yet. */
async function get(path: string): Promise<unknown[] | null> {
  const list = await getJson(path)
  if (list !== null && !Array.isArray(list)) throw new Error(`GET /api/${path}: not a list`)
  return list
}

type Raw = Record<string, unknown>
const isRaw = (x: unknown): x is Raw => typeof x === 'object' && x !== null
const text = (x: unknown) => (typeof x === 'string' ? x : '')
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
  return {
    last_check: iso(x.last_check),
    last_attempt: iso(x.last_attempt),
    last_result: result === 'ok' || result === 'partial' || result === 'failed' ? result : null,
  }
}

/** Loads everything. Only courses may fail the whole load: a broken change log must never take the
 *  deadlines down with it, so it keeps what it had and is named in `problems`. */
export async function loadData(before: Data | null): Promise<Data> {
  const problems: Data['problems'] = []

  async function changesOrOld(): Promise<ChangeEvent[]> {
    try {
      // A month: home shows the last week, a project page everything that month.
      const raw = (await get('changes?since=30d')) ?? []
      const good = raw.map(readChange).filter((x) => x !== null)
      if (good.length < raw.length) problems.push('changes')
      return good
    } catch {
      problems.push('changes')
      return before?.changes ?? []
    }
  }

  const [courses, changes, status] = await Promise.all([
    get('courses') as Promise<Course[] | null>,
    changesOrOld(),
    // Without it the app cannot tell how old the data is, so it says nothing rather than guess.
    getJson('status').then(readStatus, () => before?.status ?? null),
  ])
  // Courses that were there a moment ago did not stop existing.
  if (courses === null && before?.courses) throw new Error('the backend went away')
  return { courses, changes, status, problems }
}
