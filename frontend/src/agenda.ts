import type { Item } from './feed'
import type { Text } from './text'
import { DAY, daysUntil, formatWall } from './time'

/** A stretch of time and what is in it, so a long list reads as a few short ones. */
export interface Stretch {
  key: string
  name: string
  items: Item[]
}

/** Items that are not over, by how soon they need you: on now, this week (until Sunday), next week, the
 *  rest of this month, each month after that, and last what has no date. Keeps the order it is given. */
export function agenda(items: Item[], now: number, t: Text): Stretch[] {
  const today = Math.floor(now / DAY) * DAY
  const nextMonday = today + (7 - ((new Date(today).getUTCDay() + 6) % 7)) * DAY
  const month = (ms: number) => new Date(ms).toISOString().slice(0, 7)

  const place = (item: Item): { key: string; name: string } => {
    if (item.on) return { key: 'now', name: t.onNow }
    if (!item.next) return { key: 'none', name: t.noDate }
    const { ms } = item.next
    if (ms < nextMonday) return { key: 'week', name: t.thisWeek }
    if (ms < nextMonday + 7 * DAY) return { key: 'next', name: t.nextWeek }
    if (month(ms) === month(now)) return { key: 'month', name: t.thisMonth }
    const sameYear = new Date(ms).getUTCFullYear() === new Date(now).getUTCFullYear()
    return { key: month(ms), name: formatWall(ms, t.locale, sameYear ? { month: 'long' } : { month: 'long', year: 'numeric' }) }
  }

  const found = new Map<string, Stretch>()
  // What is on now is sorted by when it ends, which says nothing about where it belongs here: it leads.
  for (const item of [...items.filter((i) => i.on), ...items.filter((i) => !i.on)]) {
    if (item.over) continue
    const { key, name } = place(item)
    const stretch = found.get(key) ?? { key, name, items: [] }
    stretch.items.push(item)
    found.set(key, stretch)
  }
  return [...found.values()]
}

/** Close enough to act on now: today and the three days after it. */
export const isSoon = (item: Item, now: number) =>
  !item.over && (item.on || (item.next !== null && daysUntil(item.next.ms, now) <= 3))
