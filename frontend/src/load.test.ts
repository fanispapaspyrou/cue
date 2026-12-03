import { expect, it } from 'vitest'
import { readEvent } from './load'


it('refuses what cannot be shown, and repairs the rest', () => {
  for (const bad of [null, 'x', 3, {}, { id: 'a', title: 't' }, { id: 'a', title: 't', starts: 20261205 }, { id: 'a', title: 't', starts: 'soon' }])
    expect(readEvent(bad)).toBeNull()
  expect(readEvent({ id: 'a', title: 't', starts: '2026-12-20', ends: '2026-12-02', place: { x: 1 }, announced: 'x' })).toEqual({
    id: 'a', title: 't', starts: '2026-12-20', ends: null, summary: '', place: '', price: '', url: '', announced: 0,
  })
})
