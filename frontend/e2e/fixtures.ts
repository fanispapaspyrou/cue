/** Made-up fixture feeds for Playwright e2e tests. Never shipped in the app bundle. */
import type { Feed } from '../src/types'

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
