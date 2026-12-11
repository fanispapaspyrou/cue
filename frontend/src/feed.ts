import { citing } from './markdown'
import type { Text } from './text'
import { athensWall, DAY, daysUntil, exact, type Moment, parseWall } from './time'
import type { ChangeEvent, Course, Deadline, Project, Status } from './types'

export type Section = 'projects'

/** One project a student may act on. */
export interface Item {
  section: Section
  project: Project
  course: Course
  id: string
  title: string
  /** The course's full name. */
  context: string
  /** The soonest moment still ahead, or the last one once it is over. */
  next: Moment | null
  /** What happens then: a deadline's name. */
  nextWhat: string | null
  /** A project's chosen deadline, for its original wording and how sure it is. */
  deadline: Deadline | null
  over: boolean
  /** Unix seconds when it came out, 0 when unknown. */
  announced: number
  /** Ids this item had before (a project before the backend gave it one), so its "seen" state is
   *  not lost. */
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
  problems: Data['problems']
  /** When the oldest of the real courses was last read (Athens clock), null when unknown. */
  readAt: number | null
  /** The change log, newest first. */
  changes: ChangeEvent[]
  /** How fresh the data is, null when the backend does not say. */
  freshness: Freshness | null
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
    over,
    // Newest, because a fresh brief often cites an old syllabus too.
    announced: dates.length > 0 ? Math.max(...dates) : 0,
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
  /** The last 30 days of the change log. Missing in a copy saved before there was one. */
  changes?: ChangeEvent[]
  status?: Status | null
  /** Lists that failed to load, or had entries that could not be read. */
  problems: 'changes'[]
}

export function buildFeed({ courses, changes = [], status = null, problems }: Data, date: Date): Feed {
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
    items: projects.toSorted(inOrder),
    courses: courseSummaries,
    incomplete: (courses ?? []).filter((c) => c.errors.length > 0).map((c) => c.course.fullname),
    connected: courses !== null,
    problems,
    readAt: courses && oldestRead(courses),
    changes: changes.toSorted((a, b) => Date.parse(b.detected) - Date.parse(a.detected)),
    freshness: freshness(status, date),
  }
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
  return item.next ? daysLeft(item.next.ms, now, t) : ''
}

export function daysLeft(ms: number, now: number, t: Text): string {
  const days = daysUntil(ms, now)
  return days <= 0 ? t.today : days === 1 ? t.tomorrow : t.days(days)
}

/** For notifications, the big words: how far away something is, in the form that is quickest to read. */
export function whenWords(item: Item, now: number, t: Text): string {
  if (item.over) return t.over
  if (!item.next) return t.noDate
  return daysLeft(item.next.ms, now, t)
}

/** The exact moment, without repeating what `whenWords` already said. */
export function whenExact(item: Item, t: Text): string | null {
  if (!item.next) return item.deadline?.due_text || item.deadline?.due || null
  return exact(item.next, t.locale)
}

export function nextLabel(item: Item): string | null {
  return item.nextWhat
}

/** One sentence for a notification: "Projects: Databases, 12 days (Fri 18 Dec, 23:59)". */
export function announcement(item: Item, now: number, t: Text): string {
  const detail = whenExact(item, t)
  const when = whenWords(item, now, t) + (detail ? ` (${detail})` : '')
  return [nextLabel(item), when].filter(Boolean).join(': ')
}
