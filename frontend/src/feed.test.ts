import { describe, expect, it } from 'vitest'
import { buildFeed, eventItem, hackathonItem, isNew, nextLabel, projectItem, warning, whenExact, whenWords } from './feed'
import { toMarkdown } from './markdown'
import { testCourses, testEvents, testHackathons } from '../e2e/fixtures'
import { texts } from './text'
import { athensWall } from './time'
import type { Course, Deadline, Project, Source } from './types'

const date = new Date('2026-12-03T10:00:00Z')
const now = athensWall(date)

const proof: Source = { source_id: 'post:1', page: 1, quote: 'the exact words', verified: true }
const deadline = (what: string, due: string | null): Deadline => ({ what, due, due_text: due ?? 'TBA', status: 'confirmed', sources: [proof] })
const project = (title: string, deadlines: Deadline[], more: Partial<Project> = {}): Project => ({
  title, kind: 'group_project', summary: '', instructions: [], deliverables: [], rules: [], grading: [], conflicts: [], deadlines, ...more,
})
const course = (projects: Project[], errors: string[] = []): Course => ({
  course: { id: 1, shortname: 'A', fullname: 'Course A' }, generated: '', errors, open_questions: [], projects,
})

const data = (courses: Course[] | null) => ({ courses, events: [], hackathons: [], groups: [], problems: [] })

describe('projects', () => {
  it('leads with the soonest deadline still ahead', () => {
    const p = project('P', [deadline('final', '2027-01-10'), deadline('old', '2026-11-01'), deadline('teams', '2026-12-08')])
    expect(projectItem(p, course([p]), now)).toMatchObject({ nextWhat: 'teams', over: false })
  })

  it('is not over while any deadline has no date yet', () => {
    const p = project('P', [deadline('teams', '2026-10-21'), deadline('report', null)])
    expect(projectItem(p, course([p]), now)).toMatchObject({ nextWhat: 'report', next: null, over: false })
  })

  it('is over once every deadline has passed, and not a minute before', () => {
    const p = project('P', [deadline('x', '2026-12-03T12:00')])
    expect(projectItem(p, course([p]), now).over).toBe(false)
    expect(projectItem(p, course([p]), now + 60_000).over).toBe(true)
  })

  it('keeps a project in view when an unsure date has passed', () => {
    const p = project('P', [{ ...deadline('x', '2026-12-01'), status: 'tentative', due_text: 'αρχές Δεκεμβρίου' }])
    const item = projectItem(p, course([p]), now)
    expect(item).toMatchObject({ over: false, next: null })
    expect(whenExact(item, now, texts.en)).toBe('αρχές Δεκεμβρίου')
  })

  it('warns about every reason not to trust a date', () => {
    const d = deadline('x', '2026-12-01')
    expect(warning(d, texts.en)).toBe('')
    expect(warning({ ...d, status: 'changed', sources: [{ ...proof, verified: false }] }, texts.en)).toBe('changed, check the original')
    // Nothing proves it, so its passing does not make the project over.
    const unproven = project('P', [{ ...d, sources: [] }])
    expect(warning({ ...d, sources: [] }, texts.en)).toBe('check the original')
    expect(projectItem(unproven, course([unproven]), now).over).toBe(false)
  })

  it('sorts soonest first, then undated, then over, and keeps ids unique and stable', () => {
    const feed = buildFeed(
      data([course([project('undated', []), project('gone', [deadline('x', '2026-11-01')]), project('later', [deadline('x', '2026-12-20')]), project('soon', [deadline('x', '2026-12-04')]), project('soon', [deadline('x', '2026-12-05')])], ['stage 1 failed'])]),
      date,
    )
    const mine = feed.items.filter((i) => i.section === 'projects')
    expect(mine.map((i) => i.title)).toEqual(['soon', 'soon', 'later', 'undated', 'gone'])
    expect(new Set(mine.map((i) => i.id)).size).toBe(5)
    expect(feed.incomplete).toEqual(['Course A'])
    expect(feed.connected).toBe(true)
  })
})

it('shows nothing that the API did not send, and knows no courses from no projects', () => {
  expect(buildFeed(data([]), date)).toMatchObject({ items: [], connected: true })
  expect(buildFeed(data(null), date)).toMatchObject({ items: [], connected: false })
})

it('keeps an event without an end time until its day is over', () => {
  const event = { ...testEvents(date)[0]!, starts: '2026-12-03T09:00', ends: null }
  expect(eventItem(event, now).over).toBe(false)
  expect(eventItem(event, now + 86_400_000).over).toBe(true)
})

it('shows when something already running ends', () => {
  const event = eventItem({ ...testEvents(date)[0]!, starts: '2026-11-10', ends: '2027-01-20' }, now)
  expect([whenWords(event, now, texts.en), nextLabel(event, texts.en), whenExact(event, now, texts.en)]).toEqual(['On now', 'Until', 'Wed 20 Jan'])
  const hack = hackathonItem({ ...testHackathons(date)[0]!, apply_by: null, starts: '2026-12-02T17:00', ends: '2026-12-04T18:00' }, now)
  expect([whenWords(hack, now, texts.en), whenExact(hack, now, texts.en)]).toEqual(['On now', 'Fri 4 Dec, 18:00'])
})

it('moves a hackathon from its application date to its start', () => {
  const hack = { ...testHackathons(date)[0]!, apply_by: '2026-12-05', starts: '2026-12-10T10:00', ends: '2026-12-11T10:00' }
  expect(hackathonItem(hack, now).nextWhat).toEqual({ key: 'applyBy' })
  expect(hackathonItem(hack, now + 4 * 86_400_000).nextWhat).toEqual({ key: 'begins' })
})

it('says how far away things are', () => {
  const words = (due: string | null) => {
    const p = project('P', [deadline('x', due)])
    return whenWords(projectItem(p, course([p]), now), now, texts.en)
  }
  expect(['2026-12-03', '2026-12-04', '2026-12-08', null, '2026-12-01'].map(words)).toEqual(['Today', 'Tomorrow', '5 days', 'No fixed date', 'Over'])
  const event = eventItem({ ...testEvents(date)[0]!, starts: '2026-12-05T19:00', ends: null }, now)
  expect([whenWords(event, now, texts.en), whenExact(event, now, texts.en)]).toEqual(['Saturday', '5 Dec, 19:00'])
})

it('marks things new for a week, until opened', () => {
  const item = { ...projectItem(project('P', []), course([]), now), announced: date.getTime() / 1000 - 3 * 86_400 }
  expect(isNew(item, [], date)).toBe(true)
  expect(isNew(item, [item.id], date)).toBe(false)
  expect(isNew({ ...item, announced: date.getTime() / 1000 - 8 * 86_400 }, [], date)).toBe(false)
  expect(isNew({ ...item, announced: 0 }, [], date)).toBe(false)
})

it('exports every fact with its source, and flags quotes that were not found', () => {
  const c = testCourses(date)[0]!
  const md = toMarkdown(c.projects[0]!, c, texts.en)
  const p = c.projects[0]!
  for (const f of [...p.deliverables, ...p.rules, ...p.instructions, ...p.grading]) expect(md).toContain(f.text)
  expect(md.match(/not found in the source/g)).toHaveLength(1)
})

it('exports odd facts honestly', () => {
  const p = project('P', [{ ...deadline('x', '2026-12-02'), due_text: '', sources: [] }])
  const md = toMarkdown(p, course([p]), texts.en)
  expect(md).toContain('**x**: 2026-12-02 (no source)')
})

it('never exports a link that is not a web address', () => {
  const s: Source = { source_id: 'post:1', page: 1, quote: 'q', verified: true, url: 'javascript:alert(1)' }
  const p = project('P', [], { rules: [{ text: 'r', sources: [s] }] })
  expect(toMarkdown(p, course([p]), texts.en)).not.toContain('javascript:')
})
