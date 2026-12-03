import { describe, expect, it } from 'vitest'
import { buildFeed, projectItem, warning, whenExact } from './feed'
import { toMarkdown } from './markdown'
import { testCourses } from '../e2e/fixtures'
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

it('exports every fact with its source, and flags quotes that were not found', () => {
  const c = testCourses(date)[0]!
  const md = toMarkdown(c.projects[0]!, c, texts.en)
  const p = c.projects[0]!
  for (const f of [...p.deliverables, ...p.rules, ...p.instructions, ...p.grading]) expect(md).toContain(f.text)
  expect(md.match(/not found in the source/g)).toHaveLength(1)
})
