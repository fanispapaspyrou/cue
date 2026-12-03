import { describe, expect, it } from 'vitest'
import { athensWall, parseWall } from './time'

describe('Athens wall time', () => {
  it('reads the Athens clock in winter and summer, whatever the local zone', () => {
    expect(athensWall(new Date('2026-12-03T22:30:00Z'))).toBe(Date.UTC(2026, 11, 4, 0, 30))
    expect(athensWall(new Date('2026-07-01T21:30:00Z'))).toBe(Date.UTC(2026, 6, 2, 0, 30))
  })

  it('rejects what is not a real date', () => {
    for (const bad of [null, '', 'την ημέρα της εξέτασης', '2026-02-31', '2026-13-01', '2026-12-01/2026-12-04', '2026-12-21T21:59Z', '2026-12-21T24:00']) expect(parseWall(bad)).toBeNull()
  })

})
