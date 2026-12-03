import { expect, it } from 'vitest'
import { agenda } from './agenda'
import { eventItem, hackathonItem, inOrder } from './feed'
import { texts } from './text'
import { athensWall } from './time'
import type { AthensEvent } from './types'

// A Thursday.
const now = athensWall(new Date('2026-12-03T10:00:00Z'))
const event = (title: string, starts: string, ends: string | null = null): AthensEvent => ({
  id: title, title, starts, ends, summary: '', place: '', price: '', url: '', announced: 0,
})
const read = (events: AthensEvent[], at = now) =>
  agenda(events.map((e) => eventItem(e, at)).toSorted(inOrder), at, texts.en).map((s) => [s.name, ...s.items.map((i) => i.title)])

it('splits a list into this week, next week, the month and the months after', () => {
  expect(
    read([
      event('today', '2026-12-03T20:00'), event('sunday', '2026-12-06T23:00'), event('monday', '2026-12-07'),
      event('next sunday', '2026-12-13'), event('later', '2026-12-14'), event('january', '2027-01-09'), event('gone', '2026-12-01'),
    ]),
  ).toEqual([['This week', 'today', 'sunday'], ['Next week', 'monday', 'next sunday'], ['Later this month', 'later'], ['January 2027', 'january']])
})

it('starts a new week on Monday, also when today is Sunday', () => {
  const sunday = athensWall(new Date('2026-12-06T10:00:00Z'))
  expect(read([event('tonight', '2026-12-06T21:00'), event('tomorrow', '2026-12-07')], sunday)).toEqual([['This week', 'tonight'], ['Next week', 'tomorrow']])
})

it('puts what is on now first, even when it ends after everything else', () => {
  expect(read([event('exhibition', '2026-11-01', '2027-02-01'), event('party', '2026-12-04')])).toEqual([['On now', 'exhibition'], ['This week', 'party']])
})

it('files a hackathon under its closing date while you can still apply', () => {
  const h = hackathonItem({ ...event('hack', '2027-02-05'), apply_by: '2026-12-05', team: '', prize: '' }, now)
  expect(agenda([h], now, texts.en)[0]!.name).toBe('This week')
})
