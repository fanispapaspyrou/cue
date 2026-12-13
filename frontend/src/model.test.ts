import { describe, expect, it } from 'vitest'
import { buildViewModel, courseInitials, distinctCourseName, getStaleInfo, isInferredDeadline, safeMoodleHref, splitCourseName } from './model'
import type { Feed, FeedItem } from './types'

const NOW = Date.parse('2026-12-12T10:00:00+02:00')

function item(overrides: Partial<FeedItem> & { id: string }): FeedItem {
  return {
    source: 'moodle',
    course: { id: 3, name: 'Εισαγωγή στη Διοίκηση Επιχειρήσεων Introduction to Management' },
    kind: 'announcement',
    title: 'Sample item',
    summary_el: 'Ελληνική περίληψη',
    summary_en: 'English summary',
    published: '2026-12-10T10:00:00+02:00',
    modified: '2026-12-10T10:00:00+02:00',
    deadline: null,
    deadline_origin: null,
    deadline_evidence: null,
    action_required: false,
    link: 'https://edu.dmst.aueb.gr/mod/forum/discuss.php?d=1',
    attachments: [],
    content_hash: 'sha256:0000',
    ...overrides,
  }
}

function feed(items: FeedItem[], overrides: Partial<Feed> = {}): Feed {
  return {
    schema_version: 1,
    generated_at: '2026-12-12T09:00:00+02:00',
    academic_year: '2026-2027',
    source_status: { state: 'ok', last_successful_moodle_check: '2026-12-12T09:00:00+02:00' },
    items,
    ...overrides,
  }
}

describe('splitCourseName', () => {
  it('separates Greek primary name from English subtitle', () => {
    expect(splitCourseName('Εισαγωγή στο Μάρκετινγκ Introduction to Marketing')).toEqual({
      primary: 'Εισαγωγή στο Μάρκετινγκ',
      secondary: 'Introduction to Marketing',
    })
    expect(splitCourseName('Μαθηματικά Ι Mathematics I')).toEqual({
      primary: 'Μαθηματικά Ι',
      secondary: 'Mathematics I',
    })
  })

  it('keeps single-language names intact', () => {
    expect(splitCourseName('Μαθηματικά Ι')).toEqual({ primary: 'Μαθηματικά Ι', secondary: null })
  })
})

describe('distinctCourseName', () => {
  it('drops the shared "Εισαγωγή στη/στην/στο" prefix and keeps other names', () => {
    expect(distinctCourseName('Εισαγωγή στη Διοίκηση Επιχειρήσεων')).toBe('Διοίκηση Επιχειρήσεων')
    expect(distinctCourseName('Εισαγωγή στην Πληροφορική')).toBe('Πληροφορική')
    expect(distinctCourseName('Εισαγωγή στο Μάρκετινγκ')).toBe('Μάρκετινγκ')
    expect(distinctCourseName('Λογιστική')).toBe('Λογιστική')
  })
})

describe('safeMoodleHref', () => {
  it('allows plain edu.dmst.aueb.gr https URLs and rejects others', () => {
    expect(safeMoodleHref('https://edu.dmst.aueb.gr/mod/assign/view.php?id=9')).toBe('https://edu.dmst.aueb.gr/mod/assign/view.php?id=9')
    expect(safeMoodleHref('javascript:alert(1)')).toBe('https://edu.dmst.aueb.gr/')
    expect(safeMoodleHref('https://evil.example/phish')).toBe('https://edu.dmst.aueb.gr/')
  })
})

describe('getStaleInfo', () => {
  it('marks fresh ok feeds as not stale', () => {
    expect(getStaleInfo(feed([]), NOW)).toEqual({ stale: false, over24h: false, sourceProblem: null })
  })

  it('marks feeds older than 24 hours as stale', () => {
    const old = feed([], { generated_at: '2026-12-10T08:00:00+02:00' })
    expect(getStaleInfo(old, NOW)).toEqual({ stale: true, over24h: true, sourceProblem: null })
  })

  it('marks partial or failed source_status as stale even when recent', () => {
    const partial = feed([], { source_status: { state: 'partial', last_successful_moodle_check: '2026-12-12T09:00:00+02:00' } })
    expect(getStaleInfo(partial, NOW)).toEqual({ stale: true, over24h: false, sourceProblem: 'partial' })
  })
})

describe('courseInitials', () => {
  it('takes two letters for the collapsed sidebar', () => {
    expect(courseInitials('Διοίκηση Επιχειρήσεων')).toBe('ΔΕ')
    expect(courseInitials('Λογιστική')).toBe('Λο')
    expect(courseInitials('Μαθηματικά Ι')).toBe('ΜΙ')
  })
})

describe('buildViewModel', () => {
  it('orders deliverables upcoming, undated, passed; announcements newest first', () => {
    const f = feed([
      item({ id: 'a-old', published: '2026-12-01T10:00:00+02:00' }),
      item({ id: 'a-new', published: '2026-12-11T10:00:00+02:00' }),
      item({ id: 'p-undated', kind: 'project', published: '2026-10-01T10:00:00+03:00' }),
      item({ id: 'd-passed', kind: 'deadline', deadline: '2026-12-11T23:59:00+02:00', deadline_origin: 'moodle' }),
      item({ id: 'd-later', kind: 'deadline', deadline: '2026-12-20T23:59:00+02:00', deadline_origin: 'moodle' }),
      item({ id: 'd-soon', kind: 'deadline', deadline: '2026-12-14T23:59:00+02:00', deadline_origin: 'inferred_pdf', deadline_evidence: { quote: 'Παράδοση 14/12', page: 2, source_id: 'moodle:file:1:/:a.pdf' } }),
    ])
    const vm = buildViewModel(f, NOW)
    expect(vm.deliverables.map((d) => d.item.id)).toEqual(['d-soon', 'd-later', 'p-undated', 'd-passed'])
    expect(vm.deliverables[0]).toMatchObject({ urgent: true, inferred: true, daysLeft: 2 })
    expect(isInferredDeadline(vm.deliverables[0]!.item)).toBe(true)
    expect(vm.announcements.map((i) => i.id)).toEqual(['a-new', 'a-old'])
    expect(vm.dueThisWeek).toBe(1)
  })

  it('marks a deadline that passed earlier today as overdue, not urgent', () => {
    const f = feed([
      item({ id: 'earlier', kind: 'deadline', deadline: '2026-12-12T08:00:00+02:00', deadline_origin: 'moodle' }),
      item({ id: 'later', kind: 'deadline', deadline: '2026-12-12T23:59:00+02:00', deadline_origin: 'moodle' }),
    ])
    const vm = buildViewModel(f, NOW)
    expect(vm.find('earlier')!.deliverable).toMatchObject({ overdue: true, urgent: false, daysLeft: 0 })
    expect(vm.find('later')!.deliverable).toMatchObject({ overdue: false, urgent: true, daysLeft: 0 })
    expect(vm.deliverables.map((d) => d.item.id)).toEqual(['later', 'earlier'])
  })

  it('groups by course, sorted by short name, with projects upcoming, then undated, then passed', () => {
    const acc = { id: 9, name: 'Λογιστική Accounting' }
    const f = feed([
      item({ id: 'passed', course: acc, kind: 'deadline', deadline: '2026-12-01T23:59:00+02:00', deadline_origin: 'moodle' }),
      item({ id: 'undated', course: acc, kind: 'project' }),
      item({ id: 'soon', course: acc, kind: 'deadline', deadline: '2026-12-15T23:59:00+02:00', deadline_origin: 'moodle' }),
      item({ id: 'news', course: acc }),
      item({ id: 'mgmt' }),
    ])
    const vm = buildViewModel(f, NOW)
    expect(vm.courses.map((c) => c.shortName)).toEqual(['Διοίκηση Επιχειρήσεων', 'Λογιστική'])
    const accounting = vm.courses[1]!
    expect(accounting.projects.map((d) => d.item.id)).toEqual(['soon', 'undated', 'passed'])
    expect(accounting.announcements.map((i) => i.id)).toEqual(['news'])
    expect(vm.find('news')!.course.id).toBe(9)
    expect(vm.find('missing')).toBeNull()
  })

  it('gives clashing courses distinct initials', () => {
    const vm = buildViewModel(
      feed([item({ id: 'a', course: { id: 1, name: 'Μαθηματικά Ι Mathematics I' } }), item({ id: 'b', course: { id: 2, name: 'Μικροοικονομική Ι Microeconomics I' } })]),
      NOW,
    )
    expect(vm.courses.map((c) => c.initials)).toEqual(['Μα', 'Μι'])
  })
})
