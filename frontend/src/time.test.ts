import { describe, expect, it } from 'vitest'
import { daysUntil, formatFullDateTime, isOlderThanHours, parseIso } from './time'

describe('time helpers', () => {
  it('computes calendar days in Europe/Athens', () => {
    const now = Date.parse('2026-12-12T22:30:00+02:00')
    const tomorrow = Date.parse('2026-12-13T00:30:00+02:00')
    expect(daysUntil(tomorrow, now)).toBe(1)
  })

  it('detects timestamps older than 24 hours', () => {
    const now = Date.parse('2026-12-12T12:00:00+02:00')
    expect(isOlderThanHours('2026-12-11T11:59:00+02:00', 24, now)).toBe(true)
    expect(isOlderThanHours('2026-12-11T12:01:00+02:00', 24, now)).toBe(false)
  })

  it('formats a full date with the year in Athens time', () => {
    expect(formatFullDateTime(parseIso('2026-12-18T23:59:00+02:00')!, 'en-GB')).toBe('Friday 18 December 2026, 23:59')
  })

  it('counts calendar days across the October DST change', () => {
    const now = Date.parse('2026-10-24T00:30:00+03:00')
    expect(daysUntil(Date.parse('2026-10-26T12:00:00+02:00'), now)).toBe(2)
  })
})
