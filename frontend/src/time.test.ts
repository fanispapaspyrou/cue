import { describe, expect, it } from 'vitest'
import { daysUntil, formatTile, isOlderThanHours, parseIso } from './time'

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

  it('formats calendar tile in Athens time', () => {
    const ms = parseIso('2026-12-14T23:59:00+02:00')!
    const tile = formatTile(ms, 'en-GB')
    expect(tile.day).toBe('14')
    expect(tile.time).toBe('23:59')
  })
})
