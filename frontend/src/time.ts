/** Deadlines arrive as Athens wall time with no offset ("2026-10-21T23:59"). To compare them with
 *  now from any time zone, both sides become "wall milliseconds": the Athens clock read as if UTC. */

const athensClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Athens',
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
})

export const DAY = 86_400_000

export function athensWall(date: Date): number {
  const p = Object.fromEntries(athensClock.formatToParts(date).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!)
}

export interface Moment {
  ms: number
  hasTime: boolean
}

/** A date without a time lasts until the end of that day. Anything that is not exactly one date (a
 *  range, another time zone, free text) is null: better no date than a wrong one. */
export function parseWall(text: string | null): Moment | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::\d\d)?)?$/.exec(text?.trim() ?? '')
  if (!m) return null
  const [y, mo, d, h, min] = m.slice(1).map((x) => (x === undefined ? undefined : Number(x)))
  const hasTime = h !== undefined
  if ((h ?? 0) > 23 || (min ?? 0) > 59) return null
  const ms = Date.UTC(y!, mo! - 1, d, h ?? 23, min ?? 59)
  return new Date(ms).getUTCMonth() === mo! - 1 ? { ms, hasTime } : null
}

export function daysUntil(ms: number, now: number): number {
  return Math.floor(ms / DAY) - Math.floor(now / DAY)
}

export function formatWall(ms: number, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(ms)
}

/** "Fri 11 Dec, 23:59" */
export function exact(m: Moment, locale: string): string {
  const day = formatWall(m.ms, locale, { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')
  return m.hasTime ? `${day}, ${formatWall(m.ms, locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : day
}

/** "Friday, 23:59": for next to a date that is already on screen. */
export function dayAndTime(m: Moment, locale: string): string {
  const day = formatWall(m.ms, locale, { weekday: 'long' })
  return m.hasTime ? `${day}, ${formatWall(m.ms, locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : day
}

/** "12 minutes ago", "3 hours ago", "yesterday": how long ago a real moment (ms) was. */
export function ago(ms: number, date: Date, locale: string): string {
  const minutes = Math.round((date.getTime() - ms) / 60_000)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (minutes < 60) return format.format(-Math.max(minutes, 0), 'minute')
  const hours = Math.round(minutes / 60)
  if (hours < 48) return format.format(-hours, 'hour')
  return format.format(-Math.round(hours / 24), 'day')
}
