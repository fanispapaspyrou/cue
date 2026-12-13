import { describe, expect, it } from 'vitest'
import { aiBrief } from './ai'
import { buildViewModel } from './model'
import { text } from './text'
import type { Feed, FeedItem } from './types'

const project: FeedItem = {
  id: 'moodle:cmid:202',
  source: 'moodle',
  course: { id: 3, name: 'Εισαγωγή στη Διοίκηση Επιχειρήσεων Introduction to Management' },
  kind: 'project',
  title: 'Ομαδική εργασία ανάλυσης κλάδου',
  summary_el: 'Ομαδική εργασία 4–5 ατόμων. Οδηγίες στο https://edu.dmst.aueb.gr/mod/page/view.php?id=9 και στο edu.dmst.aueb.gr/mod/page.',
  published: '2026-12-01T10:00:00+02:00',
  modified: '2026-12-01T10:00:00+02:00',
  deadline: '2026-12-18T23:59:00+02:00',
  deadline_origin: 'inferred_pdf',
  deadline_evidence: { quote: 'Παράδοση έως την Παρασκευή 18 Δεκεμβρίου.', page: 3, source_id: 'moodle:file:202:/:guide.pdf' },
  action_required: true,
  link: 'https://edu.dmst.aueb.gr/mod/resource/view.php?id=202',
  attachments: ['guide.pdf'],
  content_hash: 'sha256:0',
  details: {
    goal: 'Ανάλυση ενός κλάδου με SWOT.',
    deliverables: ['Αναφορά 10 σελίδων', 'Παρουσίαση 15 διαφανειών'],
    requirements: ['Τουλάχιστον 5 πηγές'],
    submission: 'Ένα PDF στο Moodle',
    grading: '30% του τελικού βαθμού',
    team: 'Ομάδες 4–5 ατόμων',
  },
}

const feed: Feed = {
  schema_version: 1,
  generated_at: '2026-12-12T09:00:00+02:00',
  academic_year: '2026-2027',
  source_status: { state: 'ok', last_successful_moodle_check: '2026-12-12T09:00:00+02:00' },
  items: [project],
}

describe('aiBrief', () => {
  const vm = buildViewModel(feed, Date.parse('2026-12-12T10:00:00+02:00'))
  const course = vm.find(project.id)!.course

  it('holds everything cue knows about the item, in Greek', () => {
    const brief = aiBrief(project, course, text)
    expect(brief).toContain('Μάθημα: Εισαγωγή στη Διοίκηση Επιχειρήσεων\n')
    expect(brief).toContain('Είδος: Εργασία')
    expect(brief).toContain('Τίτλος: Ομαδική εργασία ανάλυσης κλάδου')
    expect(brief).toContain('Προθεσμία: Παρασκευή 18 Δεκεμβρίου 2026, 23:59, ανεπιβεβαίωτη, βρέθηκε στη σελίδα 3 ενός PDF: «Παράδοση έως την Παρασκευή 18 Δεκεμβρίου.»')
    expect(brief).toContain('Περίληψη: Ομαδική εργασία 4–5 ατόμων.')
    expect(brief).not.toContain('Δημοσιεύτηκε:')
    for (const part of ['Τι είναι: Ανάλυση ενός κλάδου με SWOT.', '- Αναφορά 10 σελίδων', '- Τουλάχιστον 5 πηγές', 'Πώς υποβάλλεις: Ένα PDF στο Moodle', 'Βαθμολογία: 30%', 'Ομάδα: Ομάδες 4–5 ατόμων', '- guide.pdf']) {
      expect(brief).toContain(part)
    }
  })

  it('carries no links, not even ones written inside a summary', () => {
    expect(aiBrief(project, course, text)).not.toMatch(/https?:|edu\.dmst|aueb\.gr|view\.php/)
  })

  it('keeps code-like words whole, and strips links with any ending', () => {
    const odd = { ...project, summary_el: 'Χρησιμοποίησε df.groupby() και self.network. Μοντέλα στο huggingface.co/x, αρχεία στο ftp://files.example.de/a ή moodle.aueb.ac.uk.' }
    const brief = aiBrief(odd, course, text)
    expect(brief).toContain('df.groupby()')
    expect(brief).toContain('self.network')
    expect(brief).not.toMatch(/huggingface|ftp:|example\.de|ac\.uk/)
  })

  it('uses the deadline in words when there is no exact date', () => {
    const undated = { ...project, deadline: null, deadline_origin: null, deadline_evidence: null }
    expect(aiBrief({ ...undated, deadline_note: 'πριν την εξεταστική' }, course, text)).toContain('Προθεσμία: πριν την εξεταστική')
    expect(aiBrief(undated, course, text)).toContain('Προθεσμία: δεν αναφέρεται')
  })

  it('works without details', () => {
    const plain = { ...project, details: undefined, attachments: [] }
    const brief = aiBrief(plain, course, text)
    expect(brief).not.toContain('Τι είναι')
    expect(brief).toContain('Περίληψη:')
  })
})
