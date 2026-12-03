import { isUnsure, type Item } from './feed'
import { DAY, type Moment, parseWall } from './time'
import type { Deadline } from './types'

/** One thing on one day. `day` is midnight on the Athens clock (see time.ts). */
export interface Entry {
  day: number
  item: Item
  what: string | { key: 'applyBy' | 'begins' | 'until' } | null
  /** Sorts the day, and is shown when the source gave a time. */
  at: Moment | null
  /** The project deadline behind it, when there is one. */
  deadline: Deadline | null
}

const midnight = (ms: number) => Math.floor(ms / DAY) * DAY
const NIGHT = DAY / 4

/** Each day something runs. Ending before 06:00 still belongs to the night before, and something
 *  longer than a week only marks its first and last day, or it would bury everything else. */
function running(item: Item, starts: string, ends: string | null, first: Entry['what']): Entry[] {
  const from = parseWall(starts)
  if (!from) return []
  const to = parseWall(ends)
  const start = midnight(from.ms)
  const last = to ? Math.max(start, midnight(to.hasTime ? to.ms - NIGHT : to.ms)) : start
  const all = Array.from({ length: Math.min((last - start) / DAY + 1, 8) }, (_, i) => start + i * DAY)
  const days = all.length > 7 ? [start, last] : all
  return days.map((day) => ({
    day,
    item,
    what: day === start ? first : day === last ? { key: 'until' } : null,
    at: day === start ? from : day === last ? to : null,
    deadline: null,
  }))
}

export function entriesOf(item: Item): Entry[] {
  if (item.section === 'events') return running(item, item.event.starts, item.event.ends, null)
  if (item.section === 'hackathons') {
    const h = item.hackathon
    const apply = parseWall(h.apply_by)
    const closing: Entry[] = apply
      ? [{ day: midnight(apply.ms), item, what: { key: 'applyBy' }, at: apply, deadline: null }]
      : []
    return [...closing, ...running(item, h.starts, h.ends, { key: 'begins' })]
  }
  return item.project.deadlines.flatMap((d) => {
    const at = parseWall(d.due)
    return at ? [{ day: midnight(at.ms), item, what: d.what, at, deadline: d }] : []
  })
}

/** Every entry by day, each day in order of time. */
export function byDay(items: Item[]): Map<number, Entry[]> {
  const order = (e: Entry) => (e.at?.hasTime ? e.at.ms : Infinity)
  const entries = items.flatMap(entriesOf).toSorted((a, b) => (order(a) === order(b) ? 0 : order(a) - order(b)))
  const days = new Map<number, Entry[]>()
  for (const e of entries) days.set(e.day, [...(days.get(e.day) ?? []), e])
  return days
}

/** Deadlines a calendar cannot place: without a date, or with an unsure one that has gone by. They
 *  still have to be seen. */
export function undated(items: Item[], now: number): { item: Item; deadline: Deadline }[] {
  const loose = (d: Deadline) => {
    const at = parseWall(d.due)
    return !at || (at.ms < now && isUnsure(d))
  }
  return items.flatMap((item) =>
    item.section === 'projects' && !item.over
      ? item.project.deadlines.filter(loose).map((deadline) => ({ item, deadline }))
      : [],
  )
}

/** First day of the month in "2026-12", or of the month `now` is in when that is not a month. */
export function monthStart(text: string | null, now: number): number {
  const m = /^(20\d\d)-(0[1-9]|1[0-2])$/.exec(text ?? '')
  const d = new Date(now)
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1) : Date.UTC(d.getUTCFullYear(), d.getUTCMonth())
}

export function addMonths(month: number, n: number): number {
  const d = new Date(month)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n)
}

/** The id of a day's section in the calendar's list. */
export const dayId = (day: number) => `d-${new Date(day).toISOString().slice(0, 10)}`

export const monthKey = (month: number) => new Date(month).toISOString().slice(0, 7)

/** Whole weeks, Monday first, covering the month. */
export function weeksOf(month: number): number[][] {
  const first = month - ((new Date(month).getUTCDay() + 6) % 7) * DAY
  const weeks: number[][] = []
  for (let day = first; day < addMonths(month, 1); day += 7 * DAY) {
    weeks.push(Array.from({ length: 7 }, (_, i) => day + i * DAY))
  }
  return weeks
}
