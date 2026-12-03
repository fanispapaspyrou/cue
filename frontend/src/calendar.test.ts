import { expect, it } from 'vitest'
import { entriesOf, undated } from './calendar'
import { projectItem } from './feed'
import { testCourses } from '../e2e/fixtures'
import { athensWall } from './time'

const date = new Date('2026-12-03T10:00:00Z')
const now = athensWall(date)
const on = (day: number) => new Date(day).toISOString().slice(0, 10)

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
