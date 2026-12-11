import { describe, expect, it } from 'vitest'
import { buildViewModel, getStaleInfo, isInferredDeadline, safeMoodleHref, splitCourseName } from './model'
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

describe('buildViewModel', () => {
  it('separates deliverables (soonest first, then required/optional projects) from the 5 latest announcements', () => {
    const f = feed([
      item({ id: 'a1', published: '2026-12-01T10:00:00+02:00' }),
      item({ id: 'a2', published: '2026-12-02T10:00:00+02:00' }),
      item({ id: 'a3', published: '2026-12-03T10:00:00+02:00' }),
      item({ id: 'a4', published: '2026-12-04T10:00:00+02:00' }),
      item({ id: 'a5', published: '2026-12-05T10:00:00+02:00' }),
      item({ id: 'a6', published: '2026-12-06T10:00:00+02:00' }),
      item({ id: 'p-opt', kind: 'project', action_required: false, published: '2026-10-01T10:00:00+03:00' }),
      item({ id: 'p-req', kind: 'project', action_required: true, published: '2026-10-02T10:00:00+03:00' }),
      item({ id: 'd-later', kind: 'deadline', deadline: '2026-12-20T23:59:00+02:00', deadline_origin: 'moodle', action_required: true }),
      item({ id: 'd-soon', kind: 'deadline', deadline: '2026-12-14T23:59:00+02:00', deadline_origin: 'inferred_pdf', deadline_evidence: { quote: 'Παράδοση 14/12', page: 2, source_id: 'f1' }, action_required: true }),
    ])

    const vm = buildViewModel(f, NOW)
    expect(vm.deliverables.map((x) => x.item.id)).toEqual(['d-soon', 'd-later', 'p-req', 'p-opt'])
    expect(vm.latestAnnouncements.map((x) => x.id)).toEqual(['a6', 'a5', 'a4', 'a3', 'a2'])
    expect(vm.deliverables[0]?.imminent).toBe(true)
    expect(vm.deliverables[0]?.inferred).toBe(true)
    expect(isInferredDeadline(vm.deliverables[0]!.item)).toBe(true)
  })

  it('marks same-day passed deadlines as overdue and not imminent', () => {
    const f = feed([
      item({ id: 'd-earlier-today', kind: 'deadline', deadline: '2026-12-12T08:00:00+02:00', deadline_origin: 'moodle', action_required: true }),
      item({ id: 'd-later-today', kind: 'deadline', deadline: '2026-12-12T23:59:00+02:00', deadline_origin: 'moodle', action_required: true }),
    ])
    const vm = buildViewModel(f, NOW)
    expect(vm.deliverables.map((x) => x.item.id)).toEqual(['d-later-today', 'd-earlier-today'])
    expect(vm.deliverables[0]).toMatchObject({ overdue: false, imminent: true, daysLeft: 0 })
    expect(vm.deliverables[1]).toMatchObject({ overdue: true, imminent: false, daysLeft: 0 })
  })
})
