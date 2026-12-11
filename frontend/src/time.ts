/** Europe/Athens date & time helpers for ISO 8601 timestamps from /api/feed. */

export const HOUR = 3_600_000
export const DAY = 86_400_000

const athensParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Athens',
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
})

/** Parses an ISO 8601 timestamp into UTC epoch ms, or null if invalid. */
export function parseIso(iso: string | null | undefined): number | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : ms
}

/** Converts an instant into Athens wall-clock ms (read as UTC) for calendar-day math. */
export function athensWall(ms: number): number {
  const p = Object.fromEntries(athensParts.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!)
}

/** Whole calendar days in Athens from `nowMs` to `targetMs` (0 = today, 1 = tomorrow, -1 = yesterday). */
export function daysUntil(targetMs: number, nowMs: number): number {
  return Math.floor(athensWall(targetMs) / DAY) - Math.floor(athensWall(nowMs) / DAY)
}

/** True when `iso` is older than `hours` relative to `nowMs`. */
export function isOlderThanHours(iso: string | null | undefined, hours: number, nowMs: number): boolean {
  const ms = parseIso(iso)
  if (ms === null) return true
  return nowMs - ms > hours * HOUR
}

/** Short date + time in Athens, e.g. "Fri 11 Dec, 23:59" or "Παρ 11 Δεκ, 23:59". */
export function formatDateTime(ms: number, locale: string): string {
  const datePart = new Intl.DateTimeFormat(locale, {
    timeZone: 'Europe/Athens',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
    .format(ms)
    .replace(',', '')
  const timePart = new Intl.DateTimeFormat(locale, {
    timeZone: 'Europe/Athens',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(ms)
  return `${datePart}, ${timePart}`
}

/** Compact date in Athens, e.g. "11 Dec" or "11 Δεκ". */
export function formatShortDate(ms: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'Europe/Athens',
    day: 'numeric',
    month: 'short',
  }).format(ms)
}

/** Month abbreviation + day number for calendar tiles in Athens time. */
export function formatTile(ms: number, locale: string): { month: string; day: string; time: string } {
  const month = new Intl.DateTimeFormat(locale, { timeZone: 'Europe/Athens', month: 'short' })
    .format(ms)
    .replace('.', '')
  const day = new Intl.DateTimeFormat(locale, { timeZone: 'Europe/Athens', day: 'numeric' }).format(ms)
  const time = new Intl.DateTimeFormat(locale, {
    timeZone: 'Europe/Athens',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(ms)
  return { month, day, time }
}

/** Relative time string ("12 minutes ago", "3 hours ago", "yesterday"). Clamps minor clock skew to 0. */
export function formatAgo(ms: number, nowMs: number, locale: string): string {
  const diffMin = Math.max(0, Math.round((nowMs - ms) / 60_000))
  const fmt = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (diffMin < 60) return fmt.format(-diffMin, 'minute')
  const diffHours = Math.round(diffMin / 60)
  if (diffHours < 48) return fmt.format(-diffHours, 'hour')
  return fmt.format(-Math.round(diffHours / 24), 'day')
}
