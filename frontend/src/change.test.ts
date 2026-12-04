import { describe as group, expect, it } from 'vitest'
import { describe, isExamArtifact, isImportantChange } from './change'
import { freshness, isNew, isNewChange, projectItem, thisWeek } from './feed'
import { texts } from './text'
import type { ChangeEvent } from './types'

const date = new Date('2026-12-03T10:00:00Z')
const change = (more: Partial<ChangeEvent>): ChangeEvent => ({
  id: 'c', detected: '2026-12-03T09:00:00+00:00', category: 'project', kind: 'deadline_moved', title: 'P: Report',
  summary: '', source: { source_id: 'post:1', title: 'Post', url: '' }, before: null, after: null, course: { id: 1, shortname: 'A' }, ...more,
})

group('changes', () => {
  it('says what changed in plain words, without the project the page already names', () => {
    const moved = change({ before: '2026-12-15T23:59', after: '2026-12-20T23:59' })
    expect(describe(moved, texts.en, 'P')).toEqual({ label: 'Deadline moved', detail: 'Report: Tue 15 Dec, 23:59 → Sun 20 Dec, 23:59' })
    expect(describe(moved, texts.en).detail).toMatch(/^P: Report: /)
    const status = change({ kind: 'deadline_status_changed', before: 'tentative', after: 'confirmed' })
    expect(describe(status, texts.en, 'P').detail).toBe('Report: may change → confirmed')
    const added = change({ kind: 'deadline_added', after: { what: 'Report', due: null } })
    expect(describe(added, texts.el, 'P')).toEqual({ label: 'Νέα προθεσμία', detail: 'Report, Χωρίς ακριβή μέρα' })
    expect(describe(change({ kind: 'rule_added', title: 'P', summary: 'Teams of 3' }), texts.en, 'P').detail).toBe('Teams of 3')
    expect(describe(change({ kind: 'something_new', category: 'raw', title: 'x.pdf' }), texts.en).label).toBe('something new')
  })

  it('puts project changes of the last week first, and forgets older ones', () => {
    const raw = change({ id: 'r', category: 'raw', detected: '2026-12-03T09:30:00+00:00' })
    const project = change({ id: 'p', detected: '2026-12-01T09:00:00+00:00' })
    const old = change({ id: 'o', detected: '2026-11-20T09:00:00+00:00' })
    expect(thisWeek([raw, project, old], date).map((c) => c.id)).toEqual(['p', 'r'])
    expect(isNewChange(project, [], date)).toBe(true)
    expect(isNewChange(project, ['p'], date)).toBe(false)
    expect(isNewChange(old, [], date)).toBe(false)
  })

  it('filters out removed exam artifacts and noisy AI rule diffs while keeping deadlines, real removals, and Moodle updates', () => {
    expect(isExamArtifact(change({ kind: 'project_removed', before: { kind: 'exam' }, summary: 'Final (exam)' }))).toBe(true)
    expect(isExamArtifact(change({ kind: 'project_removed', before: null, summary: 'Τελική εξέταση (exam)' }))).toBe(true)
    expect(isExamArtifact(change({ kind: 'project_added', after: { kind: 'exam' }, summary: 'Final (exam)' }))).toBe(true)
    expect(isExamArtifact(change({ kind: 'project_removed', before: { kind: 'group_project' }, summary: 'Essay' }))).toBe(false)
    expect(isImportantChange(change({ kind: 'deadline_moved' }))).toBe(true)
    expect(isImportantChange(change({ kind: 'project_added' }))).toBe(true)
    expect(isImportantChange(change({ kind: 'project_removed', before: { kind: 'group_project' }, summary: 'Essay' }))).toBe(true)
    expect(isImportantChange(change({ kind: 'rule_added' }))).toBe(false)
    expect(isImportantChange(change({ kind: 'deliverable_removed' }))).toBe(false)
    expect(isImportantChange(change({ kind: 'project_removed', before: { kind: 'exam' } }))).toBe(false)
    expect(isImportantChange(change({ category: 'raw', kind: 'file_added' }))).toBe(true)
    expect(isImportantChange(change({ category: 'raw', kind: 'announcement_new' }))).toBe(true)
    expect(isImportantChange(change({ category: 'raw', kind: 'section_description_changed' }))).toBe(false)
  })

  it('knows when the data is old or the last check failed', () => {
    const at = (h: number) => new Date(date.getTime() - h * 3_600_000).toISOString()
    expect(freshness(null, date)).toBeNull()
    expect(freshness({ last_check: at(1), last_attempt: at(1), last_result: 'ok' }, date)).toMatchObject({ old: false, failedAt: null })
    expect(freshness({ last_check: at(3), last_attempt: at(3), last_result: 'ok' }, date)?.old).toBe(true)
    expect(freshness({ last_check: at(1.5), last_attempt: at(0.5), last_result: 'failed' }, date)?.failedAt).toBe(Date.parse(at(0.5)))
    expect(freshness({ last_check: null, last_attempt: null, last_result: null }, date)).toMatchObject({ checkedAt: null, old: true })
    // Extraction failed after the check had already written last_check, in the same second.
    expect(freshness({ last_check: at(0.1), last_attempt: at(0.1), last_result: 'failed' }, date)?.failedAt).toBe(Date.parse(at(0.1)))
  })
})

it('keeps what was seen under the id a project had before the backend gave it one', () => {
  const course = { course: { id: 1, shortname: 'A', fullname: 'A' }, generated: '', errors: [], open_questions: [], projects: [] }
  const project = { title: 'P', kind: 'group_project' as const, summary: '', instructions: [], deliverables: [], rules: [], grading: [], conflicts: [], deadlines: [] }
  const before = projectItem(project, course, 0)
  const after = projectItem({ ...project, id: 'abc' }, course, 0)
  expect(after.id).toBe('abc')
  expect(after.aliases).toEqual([before.id])
  expect(isNew({ ...after, announced: date.getTime() / 1000 }, [before.id], date)).toBe(false)
})
