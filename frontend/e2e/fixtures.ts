/** For tests only: made-up data in the API's shapes, dated relative to a given day. The app never
 *  imports this file. */
import { athensWall, DAY, formatWall } from '../src/time'
import type { ChangeEvent, Course, Source, Status } from '../src/types'

function clock(date: Date) {
  const wall = athensWall(date)
  const iso = (days: number, time?: string) => {
    const day = new Date(wall + days * DAY).toISOString().slice(0, 10)
    return time ? `${day}T${time}` : day
  }
  return {
    iso,
    greek: (days: number) =>
      formatWall(wall + days * DAY, 'el-GR', { day: 'numeric', month: 'numeric', year: 'numeric' }),
    ago: (days: number) => Math.floor(date.getTime() / 1000 - days * 86_400),
    /** Days from today until the next given weekday (0 = Sunday). */
    next: (weekday: number) => ((weekday - new Date(wall).getUTCDay() + 6) % 7) + 1,
  }
}

const src = (title: string, page: number, quote: string, date: number, more: Partial<Source> = {}): Source => ({
  source_id: /\.(pdf|md)$/.test(title) ? `file:Εργασίες/${title}` : `post:${title}`,
  page,
  quote,
  verified: true,
  title,
  url: '',
  date,
  ...more,
})

/** The brief of the database project on (made-up) Moodle. */
export const BRIEF_URL = 'https://moodle.example/pluginfile.php/1/mod_resource/content/1/brief.md'

export function testCourses(date: Date): Course[] {
  const { iso, greek, ago } = clock(date)
  const base = { generated: date.toISOString(), errors: [], open_questions: [] }
  const brief = (page: number, quote: string, more?: Partial<Source>) =>
    src('Εκφώνηση εργασίας.md', page, quote, ago(24), { url: BRIEF_URL, ...more })
  const plan = (page: number, quote: string) => src('Ομαδική εργασία.pdf', page, quote, ago(1), { url: 'https://moodle.example/pluginfile.php/2/plan.pdf' })
  const news = src('Νέα ημερομηνία παράδοσης', 1, `Η παράδοση της εργασίας μετατίθεται για τις ${greek(33)}.`, ago(9), {
    url: 'https://moodle.example/mod/forum/discuss.php?d=77',
  })
  return [
    {
      ...base,
      course: { id: 901, shortname: 'SampleDB', fullname: 'Βάσεις Δεδομένων' },
      projects: [
        {
          id: 'db-shop',
          title: 'Βάση δεδομένων για ένα μικρό κατάστημα',
          kind: 'group_project',
          work_mode: 'group',
          work_mode_basis: [{ text: 'Ομάδες 3 έως 4 ατόμων', sources: [brief(1, 'Οι ομάδες αποτελούνται από 3 έως 4 άτομα. Ατομικές εργασίες δεν γίνονται δεκτές.')] }],
          obligation: 'required',
          obligation_basis: [
            { text: 'Υποχρεωτική ομαδική εργασία', sources: [brief(1, 'Η εργασία είναι υποχρεωτική για την επιτυχή ολοκλήρωση του μαθήματος.')] },
          ],
          handin: [
            { text: 'Υποβολή στο eduportal από ένα μέλος της ομάδας', sources: [brief(1, 'Η υποβολή γίνεται ηλεκτρονικά στο eduportal από ένα μόνο μέλος.')] },
          ],
          task_proof: [{ text: 'Αναφορά σε PDF', sources: [brief(1, 'Η αναφορά παραδίδεται σε μορφή PDF και δεν ξεπερνά τις 15 σελίδες.')] }],
          deadlines: [
            { what: 'Δήλωση ομάδας', due: iso(5, '23:59'), due_text: `έως ${greek(5)} και ώρα 23:59`, due_text_verified: true, status: 'confirmed', sources: [brief(1, `Οι ομάδες δηλώνονται έως ${greek(5)} και ώρα 23:59.`)] },
            { what: 'Παράδοση εργασίας', due: iso(33, '23:59'), due_text: greek(33), due_text_verified: true, status: 'changed', sources: [news] },
            { what: 'Παρουσίαση', due: null, due_text: 'στο τελευταίο μάθημα', due_text_verified: true, status: 'tentative', sources: [brief(1, 'Οι παρουσιάσεις θα γίνουν στο τελευταίο μάθημα.', { verified: false })] },
          ],
          project_sources: [
            { source_id: 'file:Εργασίες/Εκφώνηση εργασίας.md', role: 'brief', title: 'Εκφώνηση εργασίας.md', url: BRIEF_URL, kind: 'file', date: ago(24) },
            { source_id: 'post:Νέα ημερομηνία παράδοσης', role: 'supporting', title: 'Νέα ημερομηνία παράδοσης', url: news.url!, kind: 'post', date: ago(9) },
          ],
        },
      ],
    },
    {
      ...base,
      course: { id: 902, shortname: 'SampleMkt', fullname: 'Αρχές Μάρκετινγκ' },
      projects: [
        {
          id: 'mkt-plan',
          title: 'Σχέδιο μάρκετινγκ για νέο προϊόν',
          kind: 'group_project',
          work_mode: 'group',
          obligation: 'optional',
          obligation_basis: [{ text: 'Προαιρετική', sources: [plan(1, 'Η εργασία είναι προαιρετική και δίνει έως 2 μονάδες bonus.')] }],
          handin: [{ text: 'Παρουσίαση έως 12 διαφάνειες', sources: [plan(2, 'Η παρουσίαση δεν ξεπερνά τις 12 διαφάνειες.')] }],
          task_proof: [{ text: 'Σχέδιο μάρκετινγκ', sources: [plan(1, 'Κάθε ομάδα μιλά με τουλάχιστον 20 πιθανούς πελάτες.')] }],
          deadlines: [{ what: 'Παράδοση διαφανειών', due: iso(15, '20:00'), due_text: `${greek(15)}, 20:00`, status: 'confirmed', sources: [plan(1, `Παράδοση έως ${greek(15)} στις 20:00.`)] }],
          project_sources: [
            { source_id: 'file:Εργασίες/Ομαδική εργασία.pdf', role: 'brief', title: 'Ομαδική εργασία.pdf', url: 'https://moodle.example/pluginfile.php/2/plan.pdf', kind: 'file', date: ago(1) },
          ],
        },
      ],
    },
    {
      ...base,
      course: { id: 903, shortname: 'SampleStat', fullname: 'Στατιστική Ι' },
      projects: [
        {
          id: 'stat-2',
          title: 'Δεύτερη σειρά ασκήσεων',
          kind: 'exercise_set',
          work_mode: 'individual',
          obligation: 'unclear',
          handin: [{ text: 'Λύσεις σε ένα PDF', sources: [src('Ασκήσεις 2.pdf', 1, 'Οι λύσεις υποβάλλονται σε ένα αρχείο PDF.', ago(12))] }],
          task_proof: [],
          deadlines: [{ what: 'Υποβολή', due: iso(9), due_text: greek(9), status: 'confirmed', sources: [src('Ασκήσεις 2.pdf', 1, `Υποβολή έως ${greek(9)}.`, ago(12))] }],
          project_sources: [],
        },
        // Saved before prompt version 4: the old long fields, no work mode, no source list.
        {
          id: 'stat-1',
          title: 'Πρώτη σειρά ασκήσεων',
          kind: 'exercise_set',
          summary: 'Έξι ασκήσεις στις πιθανότητες.',
          deliverables: [],
          rules: [],
          instructions: [],
          grading: [],
          deadlines: [{ what: 'Υποβολή', due: iso(-14), due_text: greek(-14), status: 'confirmed', sources: [src('Ασκήσεις 1.pdf', 1, `Υποβολή έως ${greek(-14)}.`, ago(40))] }],
          conflicts: [],
        },
      ],
    },
  ]
}

/** The change log: two project changes this week, one last month, and Moodle's own changes. */
export function testChanges(date: Date): ChangeEvent[] {
  const { iso } = clock(date)
  const found = (hours: number) => new Date(date.getTime() - hours * 3_600_000).toISOString()
  const db = { id: 901, shortname: 'SampleDB' }
  const post = { source_id: 'post:77', title: 'Νέα ημερομηνία παράδοσης', url: 'https://moodle.example/mod/forum/discuss.php?d=77' }
  const brief = { source_id: 'file:Εργασίες/Εκφώνηση εργασίας.pdf', title: 'Εκφώνηση εργασίας.pdf', url: 'https://moodle.example/pluginfile.php/1/brief.pdf' }
  return [
    { id: 'ch-moved', detected: found(20), category: 'project', kind: 'deadline_moved', title: 'Βάση δεδομένων για ένα μικρό κατάστημα: Παράδοση εργασίας', summary: '', source: post, before: iso(26, '23:59'), after: iso(33, '23:59'), course: db, project_id: 'db-shop' },
    { id: 'ch-rule', detected: found(30), category: 'project', kind: 'rule_added', title: 'Βάση δεδομένων για ένα μικρό κατάστημα', summary: 'Εκπρόθεσμες εργασίες δεν βαθμολογούνται', source: brief, before: null, after: 'Εκπρόθεσμες εργασίες δεν βαθμολογούνται', course: db, project_id: 'db-shop' },
    { id: 'ch-file', detected: found(30), category: 'raw', kind: 'file_added', title: 'Εκφώνηση εργασίας.pdf', summary: '', source: brief, before: null, after: null, course: db },
    { id: 'ch-post', detected: found(50), category: 'raw', kind: 'announcement_new', title: 'Ώρες γραφείου', summary: '', source: { ...post, source_id: 'post:78', title: 'Ώρες γραφείου' }, before: null, after: null, course: { id: 902, shortname: 'SampleMkt' } },
    { id: 'ch-old', detected: found(24 * 20), category: 'project', kind: 'deadline_added', title: 'Δεύτερη σειρά ασκήσεων: Υποβολή', summary: '', source: brief, before: null, after: { what: 'Υποβολή', due: iso(9), status: 'confirmed' }, course: { id: 903, shortname: 'SampleStat' }, project_id: 'stat-2' },
  ]
}

/** `cue check` ran ten minutes ago and worked. */
export function testStatus(date: Date): Status {
  const at = new Date(date.getTime() - 10 * 60_000).toISOString()
  return { last_check: at, last_attempt: at, last_result: 'ok' }
}
