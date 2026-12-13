import { daysUntil, isOlderThanHours, parseIso } from './time'
import type { Feed, FeedItem } from './types'

export const STALE_HOURS = 24
/** Deadlines due within this many days are marked urgent. */
export const URGENT_DAYS = 3

export interface SplitName {
  primary: string
  secondary: string | null
}

/** A course name without the "Εισαγωγή στη/στην/στο/στα" prefix many first-year courses share,
 *  so short labels keep the part that tells them apart. */
export function distinctCourseName(primary: string): string {
  const rest = primary.replace(/^Εισαγωγή\s+σ(?:τη|την|το|τα|τις|τους|τον)\s+/u, '')
  return rest ? rest.charAt(0).toLocaleUpperCase('el') + rest.slice(1) : primary
}

/** Splits bilingual Moodle course names ("Εισαγωγή στο Μάρκετινγκ Introduction to Marketing")
 *  into Greek primary + English subtitle when both scripts appear cleanly. */
export function splitCourseName(raw: string): SplitName {
  const trimmed = raw.trim()
  const match = /^(.+?\p{Script=Greek}+(?:[\s\p{Script=Greek}0-9IVX-]*\p{Script=Greek}|(?:\s+[IVX0-9]+))?)\s+([A-Z][A-Za-z0-9\s,&:-]+)$/u.exec(trimmed)
  if (!match) return { primary: trimmed, secondary: null }
  return { primary: match[1]!.trim(), secondary: match[2]!.trim() }
}

/** Two letters for the collapsed sidebar: the first letters of the first two words, or the first
 *  two letters of a one-word name ("Διοίκηση Επιχειρήσεων" → "ΔΕ", "Λογιστική" → "Λο"). */
export function courseInitials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^\p{L}/u.test(w))
  if (words.length >= 2) return (words[0]!.charAt(0) + words[1]!.charAt(0)).toLocaleUpperCase('el')
  const one = words[0] ?? name
  return one.charAt(0).toLocaleUpperCase('el') + one.charAt(1).toLocaleLowerCase('el')
}

export function isInferredDeadline(item: FeedItem): boolean {
  return item.deadline_origin === 'inferred_text' || item.deadline_origin === 'inferred_pdf'
}

/** Defense-in-depth client check: only allow plain https://edu.dmst.aueb.gr/ links. */
export function safeMoodleHref(raw: string): string {
  try {
    const u = new URL(raw)
    if (u.protocol === 'https:' && u.hostname === 'edu.dmst.aueb.gr' && !u.username && !u.password && !u.port) {
      return u.href
    }
  } catch {
    // Fall back to Moodle home below.
  }
  return 'https://edu.dmst.aueb.gr/'
}

export interface StaleInfo {
  stale: boolean
  over24h: boolean
  sourceProblem: 'partial' | 'failed' | null
}

export function getStaleInfo(feed: Feed, nowMs: number): StaleInfo {
  const over24h = isOlderThanHours(feed.generated_at, STALE_HOURS, nowMs)
  const sourceProblem = feed.source_status.state === 'ok' ? null : feed.source_status.state
  return { stale: over24h || sourceProblem !== null, over24h, sourceProblem }
}

/** A project or deadline, with its date worked out against now. */
export interface Deliverable {
  item: FeedItem
  deadlineMs: number | null
  /** Athens calendar days until the deadline (0 = today), null without a date. */
  daysLeft: number | null
  urgent: boolean
  overdue: boolean
  inferred: boolean
}

export interface Course {
  id: number
  name: string
  primaryName: string
  secondaryName: string | null
  /** The name without the shared "Εισαγωγή στη…" prefix, for the sidebar. */
  shortName: string
  initials: string
  /** Upcoming by date, then undated, then passed (most recent first). */
  projects: Deliverable[]
  /** Newest first. */
  announcements: FeedItem[]
}

export interface ViewModel {
  courses: Course[]
  /** Every project and deadline: upcoming by date, then undated, then passed (latest first). */
  deliverables: Deliverable[]
  /** Every announcement, newest first. */
  announcements: FeedItem[]
  /** Dated deliverables due today or in the next 6 days. */
  dueThisWeek: number
  find: (id: string) => { item: FeedItem; course: Course; deliverable: Deliverable | null } | null
}

/** Projects, deadlines, and any item that carries a deadline. */
export function isDeliverable(item: FeedItem): boolean {
  return item.kind === 'project' || item.kind === 'deadline' || item.deadline !== null
}

export function toDeliverable(item: FeedItem, nowMs: number): Deliverable {
  const deadlineMs = parseIso(item.deadline)
  if (deadlineMs === null) return { item, deadlineMs: null, daysLeft: null, urgent: false, overdue: false, inferred: false }
  const daysLeft = daysUntil(deadlineMs, nowMs)
  const overdue = deadlineMs < nowMs
  return { item, deadlineMs, daysLeft, urgent: !overdue && daysLeft <= URGENT_DAYS, overdue, inferred: isInferredDeadline(item) }
}

const newestFirst = (a: FeedItem, b: FeedItem) => (parseIso(b.published) ?? 0) - (parseIso(a.published) ?? 0)

function projectOrder(a: Deliverable, b: Deliverable): number {
  const rank = (d: Deliverable) => (d.deadlineMs === null ? 1 : d.overdue ? 2 : 0)
  if (rank(a) !== rank(b)) return rank(a) - rank(b)
  if (a.deadlineMs !== null && b.deadlineMs !== null) return a.overdue ? b.deadlineMs - a.deadlineMs : a.deadlineMs - b.deadlineMs
  return newestFirst(a.item, b.item)
}

export function buildViewModel(feed: Feed, nowMs: number): ViewModel {
  const byCourse = new Map<number, Course>()
  const deliverables = new Map<string, Deliverable>()

  for (const item of feed.items) {
    let course = byCourse.get(item.course.id)
    if (!course) {
      const split = splitCourseName(item.course.name)
      const shortName = distinctCourseName(split.primary)
      course = {
        id: item.course.id,
        name: item.course.name,
        primaryName: split.primary,
        secondaryName: split.secondary,
        shortName,
        initials: courseInitials(shortName),
        projects: [],
        announcements: [],
      }
      byCourse.set(item.course.id, course)
    }
    if (isDeliverable(item)) {
      const entry = toDeliverable(item, nowMs)
      deliverables.set(item.id, entry)
      course.projects.push(entry)
    } else {
      course.announcements.push(item)
    }
  }

  const courses = [...byCourse.values()].sort((a, b) => a.shortName.localeCompare(b.shortName, 'el'))
  // Two courses with the same initials ("Μαθηματικά Ι", "Μικροοικονομική Ι") get their first two letters.
  const taken = new Map<string, number>()
  for (const c of courses) taken.set(c.initials, (taken.get(c.initials) ?? 0) + 1)
  for (const c of courses) {
    if (taken.get(c.initials)! > 1) c.initials = c.shortName.charAt(0).toLocaleUpperCase('el') + c.shortName.charAt(1).toLocaleLowerCase('el')
    c.projects.sort(projectOrder)
    c.announcements.sort(newestFirst)
  }

  const all = [...deliverables.values()].sort(projectOrder)

  const itemsById = new Map(feed.items.map((i) => [i.id, i]))
  return {
    courses,
    deliverables: all,
    announcements: feed.items.filter((i) => !isDeliverable(i)).sort(newestFirst),
    dueThisWeek: all.filter((d) => d.daysLeft !== null && !d.overdue && d.daysLeft < 7).length,
    find: (id) => {
      const item = itemsById.get(id)
      if (!item) return null
      return { item, course: byCourse.get(item.course.id)!, deliverable: deliverables.get(id) ?? null }
    },
  }
}
