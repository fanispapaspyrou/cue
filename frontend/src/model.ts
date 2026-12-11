import { DAY, daysUntil, isOlderThanHours, parseIso } from './time'
import type { Feed, FeedItem } from './types'

export const STALE_HOURS = 24
export const ACTION_ANNOUNCEMENT_DAYS = 14
export const RECENT_OVERDUE_DAYS = 7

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

export interface ActionItem {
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
  projectCount: number
  deadlineCount: number
  announcementCount: number
}

export interface FeedViewModel {
  needsAction: ActionItem[]
  courses: CourseGroup[]
  counts: {
    deadlines: number
    projects: number
    announcements: number
    courses: number
    needsAction: number
  }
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

export function buildViewModel(feed: Feed, nowMs: number): FeedViewModel {
  const usedInAction = new Set<string>()
  const datedActions: ActionItem[] = []
  const projectActions: ActionItem[] = []
  const recentAnnouncements: ActionItem[] = []

  for (const item of feed.items) {
    const deadlineMs = parseIso(item.deadline)
    if (deadlineMs !== null) {
      const left = daysUntil(deadlineMs, nowMs)
      // Keep upcoming deadlines and recently passed deadlines (last 7 days).
      if (left >= -RECENT_OVERDUE_DAYS) {
        const overdue = deadlineMs < nowMs
        datedActions.push({
          item,
          deadlineMs,
          daysLeft: left,
          imminent: !overdue && left <= 3,
          overdue,
          inferred: isInferredDeadline(item),
        })
        usedInAction.add(item.id)
      }
    }
  }

  for (const item of feed.items) {
    if (usedInAction.has(item.id)) continue
    if (item.kind === 'project') {
      projectActions.push({
        item,
        deadlineMs: null,
        daysLeft: null,
        imminent: false,
        overdue: false,
        inferred: false,
      })
      usedInAction.add(item.id)
    } else if (item.kind === 'announcement' && item.action_required) {
      const pubMs = parseIso(item.published)
      if (pubMs !== null && nowMs - pubMs <= ACTION_ANNOUNCEMENT_DAYS * DAY) {
        recentAnnouncements.push({
          item,
          deadlineMs: null,
          daysLeft: null,
          imminent: false,
          overdue: false,
          inferred: false,
        })
        usedInAction.add(item.id)
      }
    }
  }

  // Sort dated items: upcoming soonest-first, then recently overdue (most recent first).
  datedActions.sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? 1 : -1
    return a.overdue ? b.deadlineMs! - a.deadlineMs! : a.deadlineMs! - b.deadlineMs!
  })

  // Sort projects: required first, then newest published.
  projectActions.sort((a, b) => {
    if (a.item.action_required !== b.item.action_required) return a.item.action_required ? -1 : 1
    return (parseIso(b.item.published) ?? 0) - (parseIso(a.item.published) ?? 0)
  })

  // Sort recent action announcements: newest published first.
  recentAnnouncements.sort((a, b) => (parseIso(b.item.published) ?? 0) - (parseIso(a.item.published) ?? 0))

  const needsAction = [...datedActions, ...projectActions, ...recentAnnouncements]

  // Group all items by course.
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
        projectCount: 0,
        deadlineCount: 0,
        announcementCount: 0,
      }
      byCourse.set(item.course.id, group)
    }
    group.items.push(item)
    if (item.kind === 'project') group.projectCount++
    else if (item.kind === 'deadline') group.deadlineCount++
    else group.announcementCount++
  }

  const courses = [...byCourse.values()].sort((a, b) => a.primaryName.localeCompare(b.primaryName, 'el'))
  for (const c of courses) {
    c.items.sort((a, b) => (parseIso(b.published) ?? 0) - (parseIso(a.published) ?? 0))
  }

  const deadlines = feed.items.filter((i) => i.kind === 'deadline').length
  const projects = feed.items.filter((i) => i.kind === 'project').length
  const announcements = feed.items.filter((i) => i.kind === 'announcement').length

  return {
    needsAction,
    courses,
    counts: {
      deadlines,
      projects,
      announcements,
      courses: courses.length,
      needsAction: needsAction.length,
    },
  }
}
