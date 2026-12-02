import { expect, it } from 'vitest'
import { testEvents, testHackathons } from '../e2e/fixtures'
import { hackathonItem } from './feed'
import { readEvent, readHackathon } from './load'
import { athensWall } from './time'

const date = new Date('2026-12-03T10:00:00Z')

it('keeps good entries as they are', () => {
  for (const e of testEvents(date)) expect(readEvent(e)).toEqual(e)
  for (const h of testHackathons(date)) expect(readHackathon(h)).toEqual(h)
})

it('refuses what cannot be shown, and repairs the rest', () => {
  for (const bad of [null, 'x', 3, {}, { id: 'a', title: 't' }, { id: 'a', title: 't', starts: 20261205 }, { id: 'a', title: 't', starts: 'soon' }])
    expect(readEvent(bad)).toBeNull()
  expect(readEvent({ id: 'a', title: 't', starts: '2026-12-20', ends: '2026-12-02', place: { x: 1 }, announced: 'x' })).toEqual({
    id: 'a', title: 't', starts: '2026-12-20', ends: null, summary: '', place: '', price: '', url: '', announced: 0,
  })
})

it('ends a hackathon without an end on the day it starts', () => {
  const h = readHackathon({ id: 'a', title: 't', starts: '2026-12-02T10:00' })!
  expect(hackathonItem(h, athensWall(date)).over).toBe(true)
})
