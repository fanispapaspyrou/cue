import { describe, expect, it } from 'vitest'
import { buildFeed, courseName, projectItem, warning, whenExact, withoutProject, withProject } from './feed'
import { linksOnlyMarkdown, place, projectSources, proofQuote, teacherWords, workMode } from './markdown'
import { texts } from './text'
import { athensWall } from './time'
import type { Course, Deadline, Project, Source } from './types'

const date = new Date('2026-12-03T10:00:00Z')
const now = athensWall(date)

const proof: Source = { source_id: 'post:1', page: 1, quote: 'the exact words', verified: true }
const deadline = (what: string, due: string | null): Deadline => ({ what, due, due_text: due ?? 'TBA', status: 'confirmed', sources: [proof] })
const project = (title: string, deadlines: Deadline[], more: Partial<Project> = {}): Project => ({
  title, kind: 'group_project', work_mode: 'group', obligation: 'required', handin: [], task_proof: [], deadlines, project_sources: [], ...more,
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

  it('tracks every course including zero-project and past-only courses in feed.courses', () => {
    const withWork = course([project('P', [deadline('d', '2026-12-10')])])
    const pastOnly: Course = {
      course: { id: 3, shortname: 'Old', fullname: 'Old Course' },
      generated: '',
      errors: [],
      open_questions: [],
      projects: [project('Done', [deadline('d', '2026-10-01')])],
    }
    const noWork: Course = {
      course: { id: 2, shortname: 'MathI', fullname: 'Μαθηματικά Ι' },
      generated: '',
      errors: [],
      open_questions: [],
      projects: [],
    }
    const feed = buildFeed(data([noWork, pastOnly, withWork]), date)
    expect(feed.courses.map((c) => [c.shortname, c.activeProjects, c.totalProjects])).toEqual([
      ['A', 1, 1],
      ['MathI', 0, 0],
      ['Old', 0, 1],
    ])
  })
})

describe('markdown & sources', () => {
  const src = (id: string, more: Partial<Source> = {}): Source => ({ source_id: id, page: 1, quote: 'Hand in the report on eduportal', verified: true, ...more })

  it("copies only what cue can prove when there is no pack: facts, the teacher's words, links", () => {
    const p = project('Essay', [{ ...deadline('Final', '2027-01-10'), due_text: '10.1.2027 @ 23:59', due_text_verified: true }], {
      project_sources: [
        { source_id: 'post:10', role: 'supporting', title: 'News [2026]', url: 'https://moodle.example/post/10 (1)', kind: 'post', date: 1 },
        { source_id: 'file:brief.pdf', role: 'brief', title: 'Brief.pdf', url: 'https://moodle.example/brief.pdf', kind: 'file', date: 1 },
        { source_id: 'link:bad', role: 'brief', title: 'Evil', url: 'javascript:alert(1)', kind: 'link', date: 1 },
      ],
    })
    const md = linksOnlyMarkdown(p, course([p]), texts.en)
    expect(md).toContain(texts.en.linksOnlyPrompt)
    expect(md).toContain('- Work: Group')
    expect(md).toContain('- Status: Required')
    expect(md).toContain('- Final: «10.1.2027 @ 23:59»')
    // Briefs first, labels escaped, unsafe links dropped.
    expect(md.indexOf('Brief.pdf')).toBeLessThan(md.indexOf('News'))
    expect(md).toContain('[News \\[2026\\]](<https://moodle.example/post/10 (1)>)')
    expect(md).not.toContain('javascript:')
  })

  it('finds the sources of a project saved before the backend listed them, from what its quotes cite', () => {
    const p = project('Old', [deadline('x', null)], {
      project_sources: undefined,
      handin: [{ text: 'h', sources: [src('file:brief.pdf', { title: 'Brief.pdf', url: 'https://moodle.example/b' })] }],
      instructions: [
        {
          text: 'i',
          sources: [
            src('file:brief.pdf', { title: 'Brief.pdf', url: 'https://moodle.example/b', page: 2 }),
            src('post:3', { url: 'https://moodle.example/p', verified: false }),
          ],
        },
      ],
    })
    expect(projectSources(p).map((s) => s.source_id)).toEqual(['file:brief.pdf'])
  })

  it("shows the hand-in quote as proof, the teacher's words for a date, and group or individual", () => {
    const p = project('P', [], { handin: [{ text: 'h', sources: [src('file:a', { verified: false }), src('file:b')] }] })
    expect(proofQuote(p)?.source_id).toBe('file:b')
    expect(proofQuote(project('P', []))).toBeNull()
    expect(teacherWords({ ...deadline('x', null), due_text: ' την ημέρα της εξέτασης ' })).toBe('την ημέρα της εξέτασης')
    expect(teacherWords({ ...deadline('x', null), due_text: 'exam day', due_text_verified: true })).toBe('«exam day»')
    // Data saved before version 4 knows only the kind.
    expect(workMode({ ...project('P', []), work_mode: undefined, kind: 'individual_assignment' })).toBe('individual')
    expect(workMode({ ...project('P', []), work_mode: undefined, kind: 'presentation' })).toBe('unclear')
  })

  it('dates a project by its newest source, listed or cited', () => {
    const p = project('P', [deadline('x', '2026-12-20')], {
      project_sources: [{ source_id: 'post:1', role: 'brief', title: 't', url: 'https://m/1', kind: 'post', date: 1_700_000_500 }],
    })
    expect(projectItem(p, course([p]), now).announced).toBe(1_700_000_500)
  })

  it('formats link: sources cleanly in place()', () => {
    expect(place({ source_id: 'link:https://prometheus.dmst.aueb.gr/lab', page: 1, quote: 'q', verified: true }, texts.en)).toBe('Linked page')
    expect(place({ source_id: 'link:https://prometheus.dmst.aueb.gr/lab', page: 1, quote: 'q', verified: true }, texts.el)).toBe('Σελίδα')
  })
})

describe('Not a project', () => {
  it('takes a project out at once and puts it back where it was on Undo', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ ...project(id, []), id }))
    const before = data([course([a!, b!, c!])])
    const { data: after, removed } = withoutProject(before, 'b')
    expect(after.courses![0]!.projects.map((p) => p.id)).toEqual(['a', 'c'])
    expect(withProject(after, removed!).courses![0]!.projects.map((p) => p.id)).toEqual(['a', 'b', 'c'])
    // A reload that brought it back already: never twice.
    expect(withProject(before, removed!).courses![0]!.projects).toHaveLength(3)
    expect(withoutProject(before, 'zzz').removed).toBeNull()
  })

  it('can hide and pack only when the backend says so', () => {
    expect(buildFeed(data([]), date).capabilities).toEqual({ pack: false, hide: false })
    const status = { last_check: null, last_attempt: null, last_result: null, capabilities: { pack: true, hide: true } }
    expect(buildFeed({ ...data([]), status }, date).capabilities).toEqual({ pack: true, hide: true })
  })
})

describe('courseName', () => {
  it('splits bilingual Moodle course names by active language without corrupting monolingual titles', () => {
    expect(courseName('ΛογιστικήAccounting', 'en-GB')).toBe('Accounting')
    expect(courseName('ΛογιστικήAccounting', 'el-GR')).toBe('Λογιστική')
    expect(courseName('Εισαγωγή στη Διοίκηση Επιχειρήσεων Introduction to Management', 'en-GB')).toBe('Introduction to Management')
    expect(courseName('Εισαγωγή στη Διοίκηση Επιχειρήσεων Introduction to Management', 'el-GR')).toBe('Εισαγωγή στη Διοίκηση Επιχειρήσεων')
    expect(courseName('Μαθηματικά Ι Mathematics I', 'en-GB')).toBe('Mathematics I')
    expect(courseName('Μαθηματικά I Mathematics I', 'en-GB')).toBe('Mathematics I')
    expect(courseName('Μαθηματικά I Mathematics I', 'el-GR')).toBe('Μαθηματικά I')
    expect(courseName('Διοίκηση Επιχειρήσεων - Business Management', 'el-GR')).toBe('Διοίκηση Επιχειρήσεων')
    expect(courseName('Διοίκηση Επιχειρήσεων - Business Management', 'en-GB')).toBe('Business Management')
    // Must not split single English loanwords, acronyms, or parentheticals.
    expect(courseName('Βάσεις Δεδομένων', 'en-GB')).toBe('Βάσεις Δεδομένων')
    expect(courseName('Εισαγωγή στην SQL', 'en-GB')).toBe('Εισαγωγή στην SQL')
    expect(courseName('Εισαγωγή στην Python', 'el-GR')).toBe('Εισαγωγή στην Python')
    expect(courseName('Αρχές Marketing', 'en-GB')).toBe('Αρχές Marketing')
    expect(courseName('Μαθηματικά Ι (Calculus)', 'el-GR')).toBe('Μαθηματικά Ι (Calculus)')
  })
})
