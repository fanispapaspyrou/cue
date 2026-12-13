/** Made-up fixture feeds for Playwright e2e tests. Never shipped in the app bundle. */
import type { Feed, FeedItem } from '../src/types'

const DAY = 86_400_000
const HOUR = 3_600_000

const athensIso = (ms: number): string => {
  // Format with +02:00 offset for deterministic test timestamps.
  const d = new Date(ms + 2 * HOUR)
  return `${d.toISOString().slice(0, 19)}+02:00`
}

export function testFeed(now = new Date(), overrides: Partial<Feed> = {}): Feed {
  const t = now.getTime()
  return {
    schema_version: 1,
    generated_at: athensIso(t - 15 * 60_000),
    academic_year: '2026-2027',
    source_status: {
      state: 'ok',
      last_successful_moodle_check: athensIso(t - 15 * 60_000),
    },
    items: [
      {
        id: 'moodle:assign:101',
        source: 'moodle',
        course: { id: 2, name: 'Μαθηματικά Ι Mathematics I' },
        kind: 'deadline',
        title: 'Άσκηση Matlab: Πίνακες',
        summary_el: 'Υποβολή δύο αρχείων Matlab για τεμαχισμό πινάκων.',
        summary_en: 'Submit two Matlab scripts covering matrix slicing.',
        published: athensIso(t - 4 * DAY),
        modified: athensIso(t - 4 * DAY),
        deadline: athensIso(t + 2 * DAY),
        deadline_origin: 'moodle',
        deadline_evidence: null,
        action_required: true,
        link: 'https://edu.dmst.aueb.gr/mod/assign/view.php?id=101',
        attachments: ['starter.m'],
        content_hash: 'sha256:aaa1',
      },
      {
        id: 'moodle:cmid:202',
        source: 'moodle',
        course: { id: 3, name: 'Εισαγωγή στη Διοίκηση Επιχειρήσεων Introduction to Management' },
        kind: 'project',
        title: 'Ομαδική εργασία ανάλυσης κλάδου',
        summary_el: 'Υποχρεωτική ομαδική εργασία 4–5 ατόμων, παρουσίαση 15 διαφανειών.',
        summary_en: 'Mandatory group project for 4–5 students, 15-slide presentation.',
        published: athensIso(t - 10 * DAY),
        modified: athensIso(t - 10 * DAY),
        deadline: athensIso(t + 12 * DAY),
        deadline_origin: 'inferred_pdf',
        deadline_evidence: {
          quote: 'Παράδοση της παρουσίασης έως την Παρασκευή 18 Δεκεμβρίου.',
          page: 3,
          source_id: 'moodle:file:202:guide.pdf',
        },
        action_required: true,
        link: 'https://edu.dmst.aueb.gr/mod/resource/view.php?id=202',
        attachments: ['guide.pdf'],
        content_hash: 'sha256:bbb2',
        details: {
          goal: 'Ανάλυση ενός κλάδου της ελληνικής αγοράς με SWOT και PESTEL.',
          deliverables: ['Αναφορά έως 10 σελίδες', 'Παρουσίαση 15 διαφανειών'],
          requirements: ['Τουλάχιστον 5 πηγές', 'Κάθε μέλος παρουσιάζει ένα μέρος'],
          submission: 'Ένα PDF ανά ομάδα στο Moodle',
          grading: '30% του τελικού βαθμού',
          team: 'Ομάδες 4–5 ατόμων',
        },
      },
      {
        id: 'moodle:cmid:303',
        source: 'moodle',
        course: { id: 4, name: 'Εισαγωγή στο Μάρκετινγκ Introduction to Marketing' },
        kind: 'project',
        title: 'Προαιρετική εργασία Μάρκετινγκ',
        summary_el: 'Προαιρετική ομαδική εργασία για 30% του βαθμού, παράδοση την ημέρα εξέτασης.',
        summary_en: 'Optional group project worth 30% of the grade, due on exam day.',
        published: athensIso(t - 14 * DAY),
        modified: athensIso(t - 14 * DAY),
        deadline: null,
        deadline_origin: null,
        deadline_evidence: null,
        deadline_note: 'την ημέρα της εξέτασης',
        action_required: false,
        link: 'https://edu.dmst.aueb.gr/mod/resource/view.php?id=303',
        attachments: [],
        content_hash: 'sha256:ccc3',
      },
      {
        id: 'moodle:discussion:404',
        source: 'moodle',
        course: { id: 47, name: 'Εισαγωγή στην Πληροφορική Introduction to Computer Science' },
        kind: 'announcement',
        title: 'Φροντιστήριο HTML τη Δευτέρα',
        summary_el: 'Επαναληπτικό φροντιστήριο στην αίθουσα Δ12 για την εγγραφή ομάδων.',
        summary_en: 'HTML revision tutorial in room D12 for group registration.',
        published: athensIso(t - 1 * DAY),
        modified: athensIso(t - 1 * DAY),
        deadline: null,
        deadline_origin: null,
        deadline_evidence: null,
        action_required: true,
        link: 'https://edu.dmst.aueb.gr/mod/forum/discuss.php?d=404',
        attachments: [],
        content_hash: 'sha256:ddd4',
      },
      {
        id: 'moodle:discussion:505',
        source: 'moodle',
        course: { id: 48, name: 'Λογιστική Accounting' },
        kind: 'announcement',
        title: 'Αναπλήρωση διάλεξης Λογιστικής',
        summary_el: 'Η αναπλήρωση γίνεται την Παρασκευή 17:00–19:00 στο αμφιθέατρο Κιντή.',
        summary_en: 'Makeup lecture on Friday 17:00–19:00 in the Kintis amphitheatre.',
        published: athensIso(t - 30 * DAY),
        modified: athensIso(t - 30 * DAY),
        deadline: null,
        deadline_origin: null,
        deadline_evidence: null,
        action_required: false,
        link: 'https://edu.dmst.aueb.gr/mod/forum/discuss.php?d=505',
        attachments: [],
        content_hash: 'sha256:eee5',
      },
    ],
    ...overrides,
  }
}

export function staleFeed(now = new Date()): Feed {
  const old = athensIso(now.getTime() - 30 * HOUR)
  return testFeed(now, {
    generated_at: old,
    source_status: { state: 'partial', last_successful_moodle_check: old },
  })
}

type DemoSeed = [course: number, kind: FeedItem['kind'], title: string, el: string, en: string, ageDays: number, dueDays: number | null, inferred?: boolean]

const DEMO_COURSES: Record<number, string> = {
  2: 'Μαθηματικά Ι Mathematics I',
  3: 'Εισαγωγή στη Διοίκηση Επιχειρήσεων Introduction to Management',
  4: 'Εισαγωγή στο Μάρκετινγκ Introduction to Marketing',
  47: 'Εισαγωγή στην Πληροφορική Introduction to Computer Science',
  48: 'Λογιστική Accounting',
  51: 'Μικροοικονομική Ι Microeconomics I',
  52: 'Αγγλικά Ι English I',
}

const DEMO_SEEDS: DemoSeed[] = [
  [47, 'deadline', 'Εργαστήριο Python 3', 'Υποβολή τριών ασκήσεων σε Python.', 'Submit three Python exercises.', 6, 5],
  [51, 'deadline', 'Σετ ασκήσεων 2', 'Ασκήσεις ελαστικότητας και ζήτησης.', 'Elasticity and demand problem set.', 9, 5],
  [52, 'project', 'Γραπτή εργασία: essay 500 λέξεων', 'Δοκίμιο 500 λέξεων για θέμα της επιλογής σου.', '500-word essay on a topic of your choice.', 12, 9, true],
  [48, 'deadline', 'Ενδιάμεση άσκηση Λογιστικής', 'Ημερολόγιο και καθολικό για μία εταιρεία.', 'Journal and ledger for one company.', 5, 16],
  [2, 'deadline', 'Πρόοδος: Παράγωγοι', 'Γραπτή πρόοδος στα κεφάλαια 3–4.', 'Midterm on chapters 3–4.', 20, 23, true],
  [47, 'project', 'Ομαδική εργασία ιστοσελίδας', 'Στατική ιστοσελίδα σε ομάδες των 3.', 'Static website in teams of 3.', 18, 30],
  [3, 'deadline', 'Μελέτη περίπτωσης', 'Ανάλυση SWOT δύο σελίδων.', 'Two-page SWOT analysis.', 3, 48],
  [47, 'announcement', 'Αλλαγή αίθουσας εργαστηρίου', 'Το εργαστήριο μεταφέρεται στο Δ22.', 'The lab moves to room D22.', 2, null],
  [51, 'announcement', 'Ανέβηκαν οι διαφάνειες 5ης διάλεξης', 'Διαθέσιμες οι διαφάνειες για το μονοπώλιο.', 'Slides on monopoly are available.', 3, null],
  [2, 'announcement', 'Επιπλέον ώρες γραφείου', 'Ώρες γραφείου και την Τετάρτη 12:00–14:00.', 'Extra office hours on Wednesday 12:00–14:00.', 4, null],
  [52, 'announcement', 'Οδηγίες για το essay', 'Μορφοποίηση και κριτήρια αξιολόγησης.', 'Formatting and marking criteria.', 11, null],
  [3, 'announcement', 'Ομιλία επισκέπτη την Πέμπτη', 'Προαιρετική ομιλία για τις νεοφυείς επιχειρήσεις.', 'Optional guest talk on start-ups.', 16, null],
  [48, 'announcement', 'Λύσεις ασκήσεων κεφαλαίου 2', 'Αναρτήθηκαν οι λύσεις.', 'Solutions have been posted.', 24, null],
  [51, 'announcement', 'Πρόγραμμα φροντιστηρίων', 'Τα φροντιστήρια ξεκινούν την επόμενη εβδομάδα.', 'Tutorials start next week.', 38, null],
  [2, 'announcement', 'Καλωσόρισμα στο μάθημα', 'Ύλη, βιβλία και τρόπος αξιολόγησης.', 'Syllabus, books and grading.', 52, null],
]

/** A fuller made-up feed for looking at the design in `npm run dev` (CUE_MOCK_FEED=demo). Never shipped. */
export function demoFeed(now = new Date()): Feed {
  const t = now.getTime()
  const base = testFeed(now)
  const extra: FeedItem[] = DEMO_SEEDS.map(([course, kind, title, el, en, age, due, inferred], i) => ({
    id: `moodle:demo:${900 + i}`,
    source: 'moodle',
    course: { id: course, name: DEMO_COURSES[course]! },
    kind,
    title,
    summary_el: el,
    summary_en: en,
    published: athensIso(t - age * DAY),
    modified: athensIso(t - age * DAY),
    deadline: due === null ? null : athensIso(t + due * DAY + 4 * HOUR),
    deadline_origin: due === null ? null : inferred ? 'inferred_text' : 'moodle',
    deadline_evidence: due !== null && inferred ? { quote: 'Η παράδοση γίνεται στο τέλος του μήνα.', page: null, source_id: `moodle:post:${900 + i}` } : null,
    action_required: kind !== 'announcement',
    link: `https://edu.dmst.aueb.gr/mod/forum/discuss.php?d=${900 + i}`,
    attachments: i % 4 === 0 ? ['odigies.pdf'] : [],
    content_hash: `sha256:demo${i}`,
  }))
  return { ...base, items: [...base.items, ...extra] }
}
