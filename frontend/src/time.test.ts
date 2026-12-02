import { describe, expect, it } from 'vitest'
import { athensWall, daysUntil, exact, parseWall } from './time'

describe('Athens wall time', () => {
  it('reads the Athens clock in winter and summer, whatever the local zone', () => {
    expect(athensWall(new Date('2026-12-03T22:30:00Z'))).toBe(Date.UTC(2026, 11, 4, 0, 30))
    expect(athensWall(new Date('2026-07-01T21:30:00Z'))).toBe(Date.UTC(2026, 6, 2, 0, 30))
  })

  it('counts calendar days, not 24-hour blocks', () => {
    const lateEvening = athensWall(new Date('2026-12-03T21:50:00Z')) // 23:50 in Athens
    expect(daysUntil(parseWall('2026-12-04T00:10')!.ms, lateEvening)).toBe(1)
  })

  it('treats a date without a time as open until the end of that day', () => {
    expect(parseWall('2026-10-21')).toEqual({ ms: Date.UTC(2026, 9, 21, 23, 59), hasTime: false })
  })

  it('accepts a space or seconds in the time', () => {
    const at = { ms: Date.UTC(2026, 11, 3, 10, 0), hasTime: true }
    expect([parseWall('2026-12-03 10:00'), parseWall('2026-12-03T10:00:00')]).toEqual([at, at])
  })

  it('rejects what is not a real date', () => {
    for (const bad of [null, '', 'την ημέρα της εξέτασης', '2026-02-31', '2026-13-01', '2026-12-01/2026-12-04', '2026-12-21T21:59Z', '2026-12-21T24:00']) expect(parseWall(bad)).toBeNull()
  })

  it('shows a time only when there is one', () => {
    expect(exact(parseWall('2026-12-08T23:59')!, 'en-GB')).toBe('Tue 8 Dec, 23:59')
    expect(exact(parseWall('2026-12-08')!, 'en-GB')).toBe('Tue 8 Dec')
  })
})
