import { daysUntil, isOlderThanHours, parseIso } from './time'
import type { Feed, FeedItem } from './types'

export const STALE_HOURS = 24
export const RECENT_OVERDUE_DAYS = 7
export const OVERVIEW_ANNOUNCEMENTS_LIMIT = 5

export interface SplitName {
  primary: string
  secondary: string | null
}

/** Splits bilingual Moodle course names ("Εισαγωγή στο Μάρκετινγκ Introduction to Marketing")
 *  into Greek primary + English subtitle when both scripts appear cleanly. */
export function splitCourseName(raw: string): SplitName {
  const trimmed = raw.trim()
  const match = /^(.+?\p{Script=Greek}+(?:[\s\p{Script=Greek}0-9IVX-]*\p{Script=Greek}|(?:\s+[IVX0-9]+))?)\s+([A-Z][A-Za-z0-9\s,&:-]+)$/u.exec(trimmed)
  if (!match) return { primary: trimmed, secondary: null }
  return { primary: match[1]!.trim(), secondary: match[2]!.trim() }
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

export interface DeliverableEntry {
  item: FeedItem
  deadlineMs: number | null
  daysLeft: number | null
  imminent: boolean
  overdue: boolean
  inferred: boolean
}

export interface CourseGroup {
  id: number
  name: string
  primaryName: string
  secondaryName: string | null
  items: FeedItem[]
  deliverables: DeliverableEntry[]
  announcements: FeedItem[]
}

export interface FeedViewModel {
  deliverables: DeliverableEntry[]
  latestAnnouncements: FeedItem[]
  courses: CourseGroup[]
  counts: {
    deadlines: number
    projects: number
    announcements: number
    courses: number
  }
}

function toDeliverable(item: FeedItem, nowMs: number): DeliverableEntry {
  const deadlineMs = parseIso(item.deadline)
  if (deadlineMs === null) {
    return { item, deadlineMs: null, daysLeft: null, imminent: false, overdue: false, inferred: false }
  }
  const left = daysUntil(deadlineMs, nowMs)
  const overdue = deadlineMs < nowMs
  return {
    item,
    deadlineMs,
    daysLeft: left,
    imminent: !overdue && left <= 3,
    overdue,
    inferred: isInferredDeadline(item),
  }
}

function sortDeliverables(entries: DeliverableEntry[]): DeliverableEntry[] {
  return [...entries].sort((a, b) => {
    const aDated = a.deadlineMs !== null
    const bDated = b.deadlineMs !== null
    if (aDated !== bDated) return aDated ? -1 : 1
    if (aDated && bDated) {
      if (a.overdue !== b.overdue) return a.overdue ? 1 : -1
      return a.overdue ? b.deadlineMs! - a.deadlineMs! : a.deadlineMs! - b.deadlineMs!
    }
    if (a.item.action_required !== b.item.action_required) return a.item.action_required ? -1 : 1
    return (parseIso(b.item.published) ?? 0) - (parseIso(a.item.published) ?? 0)
  })
}

export function buildViewModel(feed: Feed, nowMs: number): FeedViewModel {
  const rawDeliverables: DeliverableEntry[] = []
  const allAnnouncements: FeedItem[] = []
  const byCourse = new Map<number, CourseGroup>()

  for (const item of feed.items) {
    let group = byCourse.get(item.course.id)
    if (!group) {
      const split = splitCourseName(item.course.name)
      group = {
        id: item.course.id,
        name: item.course.name,
        primaryName: split.primary,
        secondaryName: split.secondary,
        items: [],
        deliverables: [],
        announcements: [],
      }
      byCourse.set(item.course.id, group)
    }
    group.items.push(item)

    const isDeliverable = item.kind === 'project' || item.kind === 'deadline' || item.deadline !== null
    if (isDeliverable) {
      const entry = toDeliverable(item, nowMs)
      group.deliverables.push(entry)
      // Overview shows all active projects plus upcoming/recently-passed deadlines.
      if (entry.deadlineMs === null || (entry.daysLeft !== null && entry.daysLeft >= -RECENT_OVERDUE_DAYS)) {
        rawDeliverables.push(entry)
      }
    } else {
      group.announcements.push(item)
      allAnnouncements.push(item)
    }
  }

  const deliverables = sortDeliverables(rawDeliverables)

  allAnnouncements.sort((a, b) => (parseIso(b.published) ?? 0) - (parseIso(a.published) ?? 0))
  const latestAnnouncements = allAnnouncements.slice(0, OVERVIEW_ANNOUNCEMENTS_LIMIT)

  const courses = [...byCourse.values()].sort((a, b) => a.primaryName.localeCompare(b.primaryName, 'el'))
  for (const c of courses) {
    c.deliverables = sortDeliverables(c.deliverables)
    c.announcements.sort((a, b) => (parseIso(b.published) ?? 0) - (parseIso(a.published) ?? 0))
    c.items.sort((a, b) => (parseIso(b.published) ?? 0) - (parseIso(a.published) ?? 0))
  }

  return {
    deliverables,
    latestAnnouncements,
    courses,
    counts: {
      deadlines: feed.items.filter((i) => i.kind === 'deadline').length,
      projects: feed.items.filter((i) => i.kind === 'project').length,
      announcements: allAnnouncements.length,
      courses: courses.length,
    },
  }
}
