import { citing } from './markdown'
import type { Text } from './text'
import { athensWall, DAY, daysUntil, exact, formatWall, type Moment, parseWall } from './time'
import type { AthensEvent, ChangeEvent, Course, Deadline, Group, Hackathon, Project, Status } from './types'

export const sections = ['projects', 'events', 'hackathons'] as const
export type Section = (typeof sections)[number]

export type Detail =
  | { section: 'projects'; project: Project; course: Course }
  | { section: 'events'; event: AthensEvent }
  | { section: 'hackathons'; hackathon: Hackathon }

/** One thing a student may act on, whatever it came from. */
export type Item = Detail & {
  id: string
  title: string
  /** Course or venue. */
  context: string
  /** The soonest moment still ahead, or the last one once it is over. */
  next: Moment | null
  /** What happens then: a deadline's name, or which hackathon date it is. */
  nextWhat: string | { key: 'applyBy' | 'begins' | 'until' } | null
  /** A project's chosen deadline, for its original wording and how sure it is. */
  deadline: Deadline | null
  /** Started and not finished: `next` is then the end. */
  on: boolean
  over: boolean
  /** Unix seconds when it came out, 0 when unknown. */
  announced: number
  /** Ids this item had before (a project before the backend gave it one), so its team and "seen"
   *  state are not lost. */
  aliases: string[]
}

export interface CourseSummary {
  id: number
  shortname: string
  fullname: string
  activeProjects: number
  totalProjects: number
  incomplete: boolean
}

export interface Feed {
  items: Item[]
  /** Every course returned by the backend, active-project courses first. */
  courses: CourseSummary[]
  /** Courses the backend could not read completely. */
  incomplete: string[]
  /** False when there is no course data at all, so nothing can be said about what is due. */
  connected: boolean
  groups: Group[]
  problems: Data['problems']
  /** When the oldest of the real courses was last read (Athens clock), null when unknown. */
  readAt: number | null
  /** The change log, newest first. */
  changes: ChangeEvent[]
  /** How fresh the data is, null when the backend does not say. */
  freshness: Freshness | null
  /** What the backend can do: build a Copy for AI pack, hide a project. */
  capabilities: { pack: boolean; hide: boolean }
}

export interface Freshness {
  /** When `cue check` last looked at Moodle, in real ms; null when it never did. */
  checkedAt: number | null
  /** No check for longer than OLD_AFTER: the hourly check stopped running. */
  old: boolean
  /** The last check failed, and none worked since. When it failed, in real ms. */
  failedAt: number | null
}

/** `cue check` runs hourly: two hours without one means it stopped. */
export const OLD_AFTER = 2 * 60 * 60_000

export function freshness(status: Status | null, date: Date): Freshness | null {
  if (!status) return null
  const ms = (iso: string | null) => (iso ? Date.parse(iso) : null)
  const checkedAt = ms(status.last_check)
  const attempt = ms(status.last_attempt)
  // `last_result` is always the newest run's: a check can fail after it already wrote `last_check`.
  const failedAt = status.last_result === 'failed' ? (attempt ?? checkedAt ?? 0) : null
  return { checkedAt, old: checkedAt === null || date.getTime() - checkedAt > OLD_AFTER, failedAt }
}

const unproven = (d: Deadline) => d.sources.length === 0 || d.sources.some((s) => !s.verified)

/** Not a date to rely on: the professor may move it, or nothing in the sources proves it. */
export const isUnsure = (d: Deadline) =>
  d.status === 'tentative' || d.status === 'unknown' || unproven(d)

/** Everything a student should know before trusting a date, or ''. */
export const warning = (d: Deadline, t: Text) =>
  [t.status[d.status], unproven(d) && t.unverified].filter(Boolean).join(', ')

const hash = (s: string) => {
  let h = 5381
  for (const c of s) h = (h * 33 + c.codePointAt(0)!) >>> 0
  return h.toString(36)
}

/** Moodle DMST courses often pack Greek + English into one fullname ("ΛογιστικήAccounting").
 *  When both halves are clearly present, pick the active language so chips and rows stay crisp. */
export function courseName(fullname: string, locale: string): string {
  const text = fullname.trim()
  // Glued Greek+English ("ΛογιστικήAccounting").
  const glued = text.match(/^(\p{Script=Greek}[\p{Script=Greek}\s\d]*\p{Script=Greek})([A-Z][a-z][A-Za-z\d\s&/-]{3,})$/u)
  if (glued) return locale.startsWith('el') ? glued[1]!.trim() : glued[2]!.trim()
  // Greek title (optionally ending in an ASCII Roman numeral) + multi-word English title,
  // avoiding false splits on single loanwords ("Εισαγωγή στην Python") or parentheticals.
  const split = text.match(
    /^(\p{Script=Greek}[\p{Script=Greek}\s\d.,]*(?:\s+(?:I{1,3}|IV|V|VI))?)(?:\s+[-–/]\s+|\s+)([A-Z][a-z][A-Za-z\d.,&]*\s+[A-Za-z\d][A-Za-z\d\s.,&/-]*)$/u,
  )
  if (!split) return fullname
  const el = split[1]!.trim()
  const en = split[2]!.trim()
  if (/[()]/.test(el) || /[()]/.test(en)) return fullname
  return locale.startsWith('el') ? el : en
}

export function projectItem(project: Project, course: Course, now: number): Item {
  const legacy = `${course.course.id}-${hash(project.title)}`
  const dated = project.deadlines
    .map((d) => {
      const at = parseWall(d.due)
      // An unsure date that went by proves nothing: keep the project in view, without a date.
      return { d, at: at && at.ms < now && isUnsure(d) ? null : at }
    })
    .toSorted((a, b) => (a.at?.ms ?? Infinity) - (b.at?.ms ?? Infinity))
  const ahead = dated.find((d) => d.at && d.at.ms >= now)
  const undated = dated.some((d) => !d.at)
  const over = dated.length > 0 && !ahead && !undated
  const shown = ahead ?? (over ? dated.at(-1) : undated ? dated.find((d) => !d.at) : undefined)
  const dates = [...citing(project).flatMap((x) => x.sources), ...(project.project_sources ?? [])]
    .map((s) => s.date ?? 0)
    .filter((d) => d > 0)
  return {
    section: 'projects',
    project,
    course,
    // The backend's id survives rewording and renaming. Data from before it had ids: the title.
    id: project.id || legacy,
    aliases: project.id && project.id !== legacy ? [legacy] : [],
    title: project.title,
    context: course.course.fullname,
    next: shown?.at ?? null,
    nextWhat: shown?.d.what ?? null,
    deadline: shown?.d ?? null,
    on: false,
    over,
    // Newest, because a fresh brief often cites an old syllabus too.
    announced: dates.length > 0 ? Math.max(...dates) : 0,
  }
}

/** Something that starts on a day without a time is on from that morning. */
const startMs = (m: Moment) => (m.hasTime ? m.ms : Math.floor(m.ms / DAY) * DAY)

export function eventItem(event: AthensEvent, now: number): Item {
  const starts = parseWall(event.starts)
  // Without an end time, an event counts as on until its day is over.
  const end = parseWall(event.ends)
  const ends = end?.ms ?? parseWall(event.starts.slice(0, 10))?.ms
  const on = starts !== null && end !== null && startMs(starts) <= now && end.ms >= now
  return {
    section: 'events',
    event,
    id: event.id,
    aliases: [],
    title: event.title,
    context: event.place,
    next: on ? end : starts,
    nextWhat: on ? { key: 'until' } : null,
    deadline: null,
    on,
    over: ends !== undefined && ends < now,
    announced: event.announced,
  }
}

export function hackathonItem(hackathon: Hackathon, now: number): Item {
  const apply = parseWall(hackathon.apply_by)
  const canApply = apply !== null && apply.ms >= now
  const starts = parseWall(hackathon.starts)
  const ends = parseWall(hackathon.ends) ?? parseWall(hackathon.starts.slice(0, 10))
  const on = !canApply && starts !== null && ends !== null && startMs(starts) <= now && ends.ms >= now
  return {
    section: 'hackathons',
    hackathon,
    id: hackathon.id,
    aliases: [],
    title: hackathon.title,
    context: hackathon.place,
    next: canApply ? apply : on ? ends : starts,
    nextWhat: { key: canApply ? 'applyBy' : on ? 'until' : 'begins' },
    deadline: null,
    on,
    over: ends !== null && ends.ms < now,
    announced: hackathon.announced,
  }
}

/** Soonest first, then things without a date, then what is over (latest first). */
export function inOrder(a: Item, b: Item): number {
  if (a.over !== b.over) return a.over ? 1 : -1
  const [x, y] = [a.next?.ms ?? Infinity, b.next?.ms ?? Infinity]
  if (x === y) return 0
  return a.over ? y - x : x - y
}

function oldestRead(courses: Course[]): number | null {
  const times = courses.map((c) => Date.parse(c.generated)).filter((x) => !Number.isNaN(x))
  return times.length > 0 ? athensWall(new Date(Math.min(...times))) : null
}

/** What the API gives. `courses` is null when there is no course data yet, which is not the same as
 *  having no projects. */
export interface Data {
  courses: Course[] | null
  events: AthensEvent[]
  hackathons: Hackathon[]
  groups: Group[]
  /** The last 30 days of the change log. Missing in a copy saved before there was one. */
  changes?: ChangeEvent[]
  status?: Status | null
  /** Lists that failed to load, or had entries that could not be read. */
  problems: ('events' | 'hackathons' | 'groups' | 'changes')[]
}

export function buildFeed({ courses, events, hackathons, groups, changes = [], status = null, problems }: Data, date: Date): Feed {
  const now = athensWall(date)
  const seen = new Set<string>()
  const courseSummaries: CourseSummary[] = []
  const projects = (courses ?? []).flatMap((c) => {
    const built = c.projects.map((p) => {
      const item = projectItem(p, c, now)
      while (seen.has(item.id)) item.id += 'x'
      seen.add(item.id)
      return item
    })
    courseSummaries.push({
      id: c.course.id,
      shortname: c.course.shortname,
      fullname: c.course.fullname,
      activeProjects: built.filter((item) => !item.over).length,
      totalProjects: built.length,
      incomplete: c.errors.length > 0,
    })
    return built
  })
  courseSummaries.sort((a, b) => Number(b.activeProjects > 0) - Number(a.activeProjects > 0))
  return {
    items: [
      ...projects,
      ...events.map((e) => eventItem(e, now)),
      ...hackathons.map((h) => hackathonItem(h, now)),
    ].toSorted(inOrder),
    courses: courseSummaries,
    incomplete: (courses ?? []).filter((c) => c.errors.length > 0).map((c) => c.course.fullname),
    connected: courses !== null,
    groups,
    problems,
    readAt: courses && oldestRead(courses),
    changes: changes.toSorted((a, b) => Date.parse(b.detected) - Date.parse(a.detected)),
    freshness: freshness(status, date),
    capabilities: status?.capabilities ?? { pack: false, hide: false },
  }
}

export interface Removed {
  courseId: number
  project: Project
  at: number
}

/** The data without one project: "Not a project", before the backend has answered. */
export function withoutProject(data: Data, id: string): { data: Data; removed: Removed | null } {
  let removed: Removed | null = null
  const courses = data.courses?.map((c) => {
    const at = c.projects.findIndex((p) => p.id === id)
    if (at < 0) return c
    removed = { courseId: c.course.id, project: c.projects[at]!, at }
    return { ...c, projects: c.projects.toSpliced(at, 1) }
  })
  return { data: removed ? { ...data, courses: courses ?? null } : data, removed }
}

/** Undo: the project back where it was, unless a reload brought it back already. */
export function withProject(data: Data, { courseId, project, at }: Removed): Data {
  const courses = data.courses?.map((c) =>
    c.course.id !== courseId || c.projects.some((p) => p.id === project.id) ? c : { ...c, projects: c.projects.toSpliced(at, 0, project) },
  )
  return { ...data, courses: courses ?? null }
}

const WEEK = 7 * DAY

/** Changes found in the last week: project changes first, each group newest first. */
export function thisWeek(changes: ChangeEvent[], date: Date): ChangeEvent[] {
  const recent = changes.filter((c) => date.getTime() - Date.parse(c.detected) < WEEK)
  return [...recent.filter((c) => c.category === 'project'), ...recent.filter((c) => c.category !== 'project')]
}

/** A change is new for a week after it was found, until the student has seen it. */
export function isNewChange(change: ChangeEvent, opened: string[], date: Date): boolean {
  return date.getTime() - Date.parse(change.detected) < WEEK && !opened.includes(change.id)
}

/** Where a change belongs: its project's page when that project is still listed. */
export function projectOf(change: ChangeEvent, items: Item[]): Item | undefined {
  return change.project_id ? items.find((i) => i.section === 'projects' && i.id === change.project_id) : undefined
}

export function isNew(item: Item, opened: string[], date: Date): boolean {
  const age = date.getTime() / 1000 - item.announced
  return !item.over && age < (7 * DAY) / 1000 && ![item.id, ...item.aliases].some((id) => opened.includes(id))
}

/** How long is left, in as few words as there are: "3 days". Empty when there is no date to count to. */
export function timeLeft(item: Item, now: number, t: Text): string {
  if (item.over) return t.over
  if (item.on) return t.onNow
  return item.next ? daysLeft(item.next.ms, now, t) : ''
}

export function daysLeft(ms: number, now: number, t: Text): string {
  const days = daysUntil(ms, now)
  return days <= 0 ? t.today : days === 1 ? t.tomorrow : t.days(days)
}

/** For notifications, the big words: how far away something is, in the form that is quickest to read. */
export function whenWords(item: Item, now: number, t: Text): string {
  if (item.over) return t.over
  if (item.on) return t.onNow
  if (!item.next) return t.noDate
  const days = daysUntil(item.next.ms, now)
  // You plan an evening by its day, and work by the time left.
  if (item.section === 'events' && days > 1) {
    const options: Intl.DateTimeFormatOptions =
      days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' }
    return formatWall(item.next.ms, t.locale, options)
  }
  return daysLeft(item.next.ms, now, t)
}

/** The exact moment, without repeating what `whenWords` already said. */
export function whenExact(item: Item, now: number, t: Text): string | null {
  if (!item.next) return item.deadline?.due_text || item.deadline?.due || null
  const days = daysUntil(item.next.ms, now)
  const named = item.section === 'events' && !item.over && !item.on && days > 1 && days < 7
  const full = exact(item.next, t.locale)
  return named ? full.slice(full.indexOf(' ') + 1) : full
}

export function nextLabel(item: Item, t: Text): string | null {
  return typeof item.nextWhat === 'object' && item.nextWhat ? t[item.nextWhat.key] : item.nextWhat
}

/** One sentence for a notification: "Projects: Databases, 12 days (Fri 18 Dec, 23:59)". */
export function announcement(item: Item, now: number, t: Text): string {
  const detail = whenExact(item, now, t)
  const when = whenWords(item, now, t) + (detail ? ` (${detail})` : '')
  return [nextLabel(item, t), when].filter(Boolean).join(': ')
}
