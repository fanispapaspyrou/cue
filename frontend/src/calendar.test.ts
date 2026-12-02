import { expect, it } from 'vitest'
import { addMonths, byDay, entriesOf, monthKey, monthStart, undated, weeksOf } from './calendar'
import { eventItem, hackathonItem, projectItem } from './feed'
import { testCourses, testEvents, testHackathons } from '../e2e/fixtures'
import { athensWall } from './time'

const date = new Date('2026-12-03T10:00:00Z')
const now = athensWall(date)
const on = (day: number) => new Date(day).toISOString().slice(0, 10)
const event = (starts: string, ends: string | null) => eventItem({ ...testEvents(date)[0]!, starts, ends }, now)

it('places every dated deadline, and lists the ones without a date', () => {
  const course = testCourses(date)[0]!
  const item = projectItem(course.projects[0]!, course, now)
  expect(entriesOf(item).map((e) => [on(e.day), e.what])).toEqual([
    ['2026-12-08', 'Δήλωση ομάδας'],
    ['2027-01-05', 'Παράδοση εργασίας'],
  ])
  expect(undated([item], now).map((u) => u.deadline.what)).toEqual(['Παρουσίαση'])
})

it('lists an unsure deadline whose date went by', () => {
  const course = testCourses(date)[0]!
  const passed = { ...course.projects[0]!.deadlines[0]!, due: '2026-12-01', status: 'tentative' as const }
  const item = projectItem({ ...course.projects[0]!, deadlines: [passed] }, course, now)
  expect(undated([item], now)).toHaveLength(1)
})

it('shows a hackathon when applications close and on each of its days', () => {
  const hack = { ...testHackathons(date)[0]!, apply_by: '2026-12-11', starts: '2026-12-18T17:00', ends: '2026-12-20T18:00' }
  expect(entriesOf(hackathonItem(hack, now)).map((e) => [on(e.day), e.what])).toEqual([
    ['2026-12-11', { key: 'applyBy' }],
    ['2026-12-18', { key: 'begins' }],
    ['2026-12-19', null],
    ['2026-12-20', { key: 'until' }],
  ])
})

it('keeps a late night on one day, and a long run to its first and last', () => {
  expect(entriesOf(event('2026-12-05T22:00', '2026-12-06T03:00')).map((e) => on(e.day))).toEqual(['2026-12-05'])
  expect(entriesOf(event('2026-11-10', '2027-01-20')).map((e) => on(e.day))).toEqual(['2026-11-10', '2027-01-20'])
  expect(entriesOf(event('2026-12-05', null))).toHaveLength(1)
  expect(entriesOf(event('2026-12-05T20:00', '2026-12-04T20:00'))).toHaveLength(1)
})

it('orders a day by time, with whole-day things last', () => {
  const items = [event('2026-12-05', null), event('2026-12-05T20:00', null), event('2026-12-05T09:00', null)]
  expect([...byDay(items).values()][0]!.map((e) => e.at!.hasTime && new Date(e.at!.ms).getUTCHours())).toEqual([9, 20, false])
})

it('builds whole weeks from Monday, and survives a nonsense month', () => {
  const december = monthStart('2026-12', now)
  const weeks = weeksOf(december)
  expect([on(weeks[0]![0]!), on(weeks.at(-1)!.at(-1)!)]).toEqual(['2026-11-30', '2027-01-03'])
  expect(weeksOf(monthStart('2027-02', now))).toHaveLength(4)
  expect(monthKey(addMonths(december, 1))).toBe('2027-01')
  for (const bad of [null, '', '2026-13', 'x']) expect(monthStart(bad, now)).toBe(december)
})
