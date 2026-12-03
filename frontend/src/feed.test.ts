import { describe, expect, it } from 'vitest'
import { buildFeed, courseName, projectItem, warning, whenExact } from './feed'
import { place, projectBriefs, toMarkdown } from './markdown'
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
  it('exports every fact with its source, includes AI guide and briefs, and flags quotes that were not found', () => {
    const c = testCourses(date)[0]!
    const md = toMarkdown(c.projects[0]!, c, texts.en)
    const p = c.projects[0]!
    for (const f of [...p.deliverables, ...p.rules, ...p.instructions, ...p.grading]) expect(md).toContain(f.text)
    expect(md).toContain(texts.en.aiGuideHeading)
    expect(md).toContain(texts.en.obligation.required)
    expect(md).toContain(texts.en.howToSubmit)
    expect(md.match(/not found in the source/g)).toHaveLength(1)
  })

  it('formats link: sources cleanly in place()', () => {
    expect(place({ source_id: 'link:https://prometheus.dmst.aueb.gr/lab', page: 1, quote: 'q', verified: true }, texts.en)).toBe('Linked page')
    expect(place({ source_id: 'link:https://prometheus.dmst.aueb.gr/lab', page: 1, quote: 'q', verified: true }, texts.el)).toBe('Σελίδα')
  })

  it('deduplicates official Moodle briefs, ignores unsafe URLs, and escapes markdown links', () => {
    const p = project(
      'P',
      [
        {
          what: 'Hand in',
          due: null,
          due_text: 'exam day',
          status: 'tentative',
          sources: [
            { source_id: 'post:10', page: 1, quote: 'q1', verified: true, title: 'News [2026]', url: 'https://moodle.example/post/10 (1)' },
            { source_id: 'file:brief.pdf', page: 1, quote: 'q2', verified: true, title: 'Brief.pdf', url: 'https://moodle.example/brief.pdf' },
            { source_id: 'link:bad', page: 1, quote: 'q4', verified: true, title: 'Evil', url: 'javascript:alert(1)' },
          ],
        },
      ],
      {
        handin: [
          {
            text: 'Upload on eduportal',
            sources: [
              { source_id: 'file:brief.pdf', page: 2, quote: 'q3', verified: true, title: 'Brief.pdf', url: 'https://moodle.example/brief.pdf' },
            ],
          },
        ],
      },
    )
    const briefs = projectBriefs(p)
    expect(briefs).toHaveLength(2)
    expect(briefs.map((b) => [b.kind, b.title, b.mentions])).toEqual([
      ['file', 'Brief.pdf', 2],
      ['post', 'News [2026]', 1],
    ])
    const md = toMarkdown(p, course([p]), texts.en)
    expect(md).toContain('[News \\[2026\\]](<https://moodle.example/post/10 (1)>)')
    expect(md).not.toContain('javascript:')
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
