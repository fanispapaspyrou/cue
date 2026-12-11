import { expect, it } from 'vitest'
import { agenda } from './agenda'
import { inOrder, projectItem } from './feed'
import { texts } from './text'
import { athensWall } from './time'
import type { Course, Project } from './types'

// A Thursday.
const now = athensWall(new Date('2026-12-03T10:00:00Z'))
const proof = { source_id: 'post:1', page: 1, quote: 'q', verified: true }
const project = (title: string, due: string): Project => ({
  id: title, title, kind: 'group_project', deadlines: [{ what: 'hand in', due, due_text: due, status: 'confirmed', sources: [proof] }],
})
const course = (projects: Project[]): Course => ({ course: { id: 1, shortname: 'A', fullname: 'A' }, generated: '', errors: [], open_questions: [], projects })
const read = (projects: Project[], at = now) =>
  agenda(projects.map((p) => projectItem(p, course(projects), at)).toSorted(inOrder), at, texts.en).map((s) => [s.name, ...s.items.map((i) => i.title)])

it('splits a list into this week, next week, the month and the months after', () => {
  expect(
    read([
      project('today', '2026-12-03T20:00'), project('sunday', '2026-12-06T23:00'), project('monday', '2026-12-07'),
      project('next sunday', '2026-12-13'), project('later', '2026-12-14'), project('january', '2027-01-09'), project('gone', '2026-12-01'),
    ]),
  ).toEqual([['This week', 'today', 'sunday'], ['Next week', 'monday', 'next sunday'], ['Later this month', 'later'], ['January 2027', 'january']])
})

it('starts a new week on Monday, also when today is Sunday', () => {
  const sunday = athensWall(new Date('2026-12-06T10:00:00Z'))
  expect(read([project('tonight', '2026-12-06T21:00'), project('tomorrow', '2026-12-07')], sunday)).toEqual([['This week', 'tonight'], ['Next week', 'tomorrow']])
})
