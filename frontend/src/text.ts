import type { ItemKind } from './types'

export interface Text {
  locale: string
  skipToContent: string
  navLabel: string
  deadlines: string
  coursesGroup: string
  collapse: string
  expand: string
  closeMenu: string
  openMenu: string
  install: string
  installHow: Record<'iphone' | 'mac' | 'firefox' | 'menu', string>
  updatedAgo: (ago: string) => string
  updatedExact: (exact: string) => string

  ahead: string
  passed: string
  weekSummary: (n: number) => string
  showMore: string
  announcements: string
  noDeadlines: string
  noAnnouncements: string
  kind: Record<ItemKind, string>

  /** "Προθεσμία: …" on cards and item pages. */
  deadline: { label: string; today: string; tomorrow: string; passed: (date: string) => string; notMentioned: string }
  unconfirmed: string
  unconfirmedShort: string
  unconfirmedWhy: (page: number | null) => string

  back: (to: string) => string
  openInMoodle: string
  copyForAi: string
  copyHint: string
  copied: string
  copyFailed: string
  detailsHeadings: { goal: string; deliverables: string; requirements: string; submission: string; grading: string; team: string; files: string }
  notFoundTitle: string
  notFoundBody: string

  staleTitle: string
  staleOver24h: (ago: string) => string
  staleUnknownTime: string
  stalePartial: string
  staleFailed: string
  offlineBanner: (exact: string) => string

  loadingLabel: string
  emptyTitle: string
  emptyBody: string
  errorTitle: string
  errorBody: string
  retry: string
  footerNote: string

  ai: {
    intro: string
    course: string
    type: string
    title: string
    deadline: string
    deadlineUnconfirmed: (quote: string, page: number | null) => string
    noDeadline: string
    summary: string
    files: string
    published: string
  }
}

/** cue is Greek only (decided 2026-12-13). */
export const text: Text = {
  locale: 'el-GR',
  skipToContent: 'Μετάβαση στο περιεχόμενο',
  navLabel: 'Μαθήματα',
  deadlines: 'Προθεσμίες',
  coursesGroup: 'Μαθήματα',
  collapse: 'Σύμπτυξη μενού',
  expand: 'Ανάπτυξη μενού',
  closeMenu: 'Κλείσιμο μενού',
  openMenu: 'Άνοιγμα μενού',
  install: 'Εγκατάσταση',
  installHow: {
    iphone: 'Στο Safari, πάτα Κοινή χρήση και μετά «Προσθήκη στην οθόνη Αφετηρίας».',
    mac: 'Στο Safari, επίλεξε Αρχείο → Προσθήκη στο Dock.',
    firefox: 'Ο Firefox δεν υποστηρίζει εγκατάσταση εφαρμογής — αποθήκευσε τη σελίδα στους σελιδοδείκτες.',
    menu: 'Χρησιμοποίησε το μενού του browser για εγκατάσταση ή προσθήκη στην αρχική οθόνη.',
  },
  updatedAgo: (ago) => `Ενημέρωση ${ago}`,
  updatedExact: (exact) => `Τελευταία ενημέρωση: ${exact} (ώρα Αθήνας)`,

  ahead: 'Μπροστά σου',
  passed: 'Έληξαν',
  weekSummary: (n) =>
    n === 0 ? 'Καμία προθεσμία μέσα στην εβδομάδα.' : n === 1 ? 'Μία προθεσμία μέσα στην εβδομάδα.' : `${n} προθεσμίες μέσα στην εβδομάδα.`,
  showMore: 'Περισσότερα',
  announcements: 'Ανακοινώσεις',
  noDeadlines: 'Καμία προθεσμία εδώ.',
  noAnnouncements: 'Καμία ανακοίνωση εδώ.',
  kind: { announcement: 'Ανακοίνωση', project: 'Εργασία', deadline: 'Προθεσμία' },

  deadline: { label: 'Προθεσμία', today: 'σήμερα', tomorrow: 'αύριο', passed: (d) => `έληξε, ${d}`, notMentioned: 'δεν αναφέρεται' },
  unconfirmed: 'Ανεπιβεβαίωτη ημερομηνία',
  unconfirmedShort: 'ανεπιβεβαίωτη',
  unconfirmedWhy: (page) =>
    page === null
      ? 'Η ημερομηνία βρέθηκε μέσα σε κείμενο, όχι σε πεδίο προθεσμίας του Moodle. Έλεγξέ τη στο Moodle.'
      : `Η ημερομηνία βρέθηκε στη σελίδα ${page} ενός PDF, όχι σε πεδίο προθεσμίας του Moodle. Έλεγξέ τη στο Moodle.`,

  back: (to) => `Πίσω σε ${to}`,
  openInMoodle: 'Άνοιγμα στο Moodle',
  copyForAi: 'Αντιγραφή για AI',
  copyHint: 'Αντιγράφει όλα τα στοιχεία (χωρίς συνδέσμους) για να ρωτήσεις το AI σου.',
  copied: 'Αντιγράφηκε. Επικόλλησέ το στο AI σου.',
  copyFailed: 'Η αντιγραφή δεν έγινε. Δοκίμασε ξανά.',
  detailsHeadings: {
    goal: 'Τι είναι',
    deliverables: 'Τι παραδίδεις',
    requirements: 'Κανόνες',
    submission: 'Πώς υποβάλλεις',
    grading: 'Βαθμολογία',
    team: 'Ομάδα',
    files: 'Αρχεία στο Moodle',
  },
  notFoundTitle: 'Δεν υπάρχει πια',
  notFoundBody: 'Αυτό δεν είναι πια στη ροή.',

  staleTitle: 'Ίσως όχι ενημερωμένο',
  staleOver24h: (ago) => `Τελευταία ενημέρωση ${ago}. Έλεγξε το Moodle για νεότερα.`,
  staleUnknownTime: 'Δεν ξέρουμε πότε έγινε η τελευταία ενημέρωση. Έλεγξε το Moodle.',
  stalePartial: 'Κάποια μαθήματα δεν ενημερώθηκαν στον τελευταίο έλεγχο.',
  staleFailed: 'Ο τελευταίος έλεγχος του Moodle απέτυχε. Βλέπεις το τελευταίο έγκυρο αντίγραφο.',
  offlineBanner: (exact) => `Χωρίς σύνδεση. Βλέπεις το αποθηκευμένο αντίγραφο (${exact}).`,

  loadingLabel: 'Φόρτωση…',
  emptyTitle: 'Τίποτα ακόμη',
  emptyBody: 'Οι εργασίες και οι ανακοινώσεις θα εμφανιστούν εδώ μετά τον επόμενο έλεγχο του Moodle.',
  errorTitle: 'Δεν φόρτωσε',
  errorBody: 'Έλεγξε τη σύνδεσή σου και δοκίμασε ξανά.',
  retry: 'Δοκίμασε ξανά',
  footerNote: 'Μόνο περιλήψεις. Επιβεβαίωνε πάντα τις προθεσμίες στο Moodle.',

  ai: {
    intro:
      'Είμαι φοιτητής στο Τμήμα Διοικητικής Επιστήμης και Τεχνολογίας (ΟΠΑ). Βοήθησέ με να καταλάβω και να οργανώσω την παρακάτω εργασία. Κάνε μου ερωτήσεις αν κάτι δεν είναι σαφές και μην προσθέτεις απαιτήσεις που δεν αναφέρονται εδώ.',
    course: 'Μάθημα',
    type: 'Είδος',
    title: 'Τίτλος',
    deadline: 'Προθεσμία',
    deadlineUnconfirmed: (quote, page) =>
      `ανεπιβεβαίωτη, βρέθηκε ${page === null ? 'σε κείμενο' : `στη σελίδα ${page} ενός PDF`}: «${quote}»`,
    noDeadline: 'δεν αναφέρεται',
    summary: 'Περίληψη',
    files: 'Αρχεία στο Moodle',
    published: 'Δημοσιεύτηκε',
  },
}

export const useText = () => text
