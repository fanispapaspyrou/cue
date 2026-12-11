import { createContext, useContext } from 'react'

export type Lang = 'el' | 'en'

export interface Text {
  lang: Lang
  locale: string
  skipToContent: string
  academicYear: (year: string) => string
  darkMode: string
  install: string
  installHow: Record<'iphone' | 'mac' | 'firefox' | 'menu', string>
  languageToggle: string
  navWorkspace: string
  navCoursesLabel: string
  overviewLabel: string
  overviewHeading: string
  overviewSub: string
  deliverablesHeading: string
  latestAnnouncementsHeading: string
  noDeliverables: string
  noAnnouncements: string
  noMatchingItems: string
  courseFilterLabel: string
  filterAll: string
  filterDeliverables: string
  filterAnnouncements: string
  updatedAgo: (ago: string) => string
  updatedExact: (exact: string) => string
  staleTitle: string
  staleOver24h: (ago: string) => string
  staleUnknownTime: string
  stalePartial: string
  staleFailed: string
  offlineBanner: (exact: string) => string
  kindLabel: Record<'announcement' | 'project' | 'deadline', string>
  required: string
  optional: string
  actionNeeded: string
  noFixedDate: string
  dueToday: string
  dueTomorrow: string
  dueInDays: (days: number) => string
  passedToday: string
  passedDaysAgo: (days: number) => string
  unconfirmedBadge: string
  unconfirmedHint: string
  evidencePage: (page: number) => string
  openMoodle: string
  attachments: string
  statDeliverables: (n: number) => string
  statAnnouncements: (n: number) => string
  loadingLabel: string
  emptyTitle: string
  emptyBody: string
  errorTitle: string
  errorBody: string
  retry: string
  footerNote: string
}

export const texts: Record<Lang, Text> = {
  el: {
    lang: 'el',
    locale: 'el-GR',
    skipToContent: 'Μετάβαση στο περιεχόμενο',
    academicYear: (y) => `${y}`,
    darkMode: 'Σκούρο θέμα',
    install: 'Εγκατάσταση',
    installHow: {
      iphone: 'Στο Safari, πάτα Κοινή χρήση και μετά «Προσθήκη στην οθόνη Αφετηρίας».',
      mac: 'Στο Safari, επίλεξε Αρχείο → Προσθήκη στο Dock.',
      firefox: 'Ο Firefox δεν υποστηρίζει εγκατάσταση εφαρμογής — αποθήκευσε τη σελίδα στους σελιδοδείκτες.',
      menu: 'Χρησιμοποίησε το μενού του browser για εγκατάσταση ή προσθήκη στην αρχική οθόνη.',
    },
    languageToggle: 'Εναλλαγή γλώσσας περιλήψεων',
    navWorkspace: 'Πλοήγηση μαθημάτων',
    navCoursesLabel: 'Μαθήματα',
    overviewLabel: 'Επισκόπηση',
    overviewHeading: 'Επισκόπηση',
    overviewSub: 'Ενεργές εργασίες, προθεσμίες και οι 5 πιο πρόσφατες ανακοινώσεις. Επίλεξε μάθημα για το πλήρες ιστορικό του.',
    deliverablesHeading: 'Προθεσμίες & Εργασίες',
    latestAnnouncementsHeading: 'Πρόσφατες ανακοινώσεις',
    noDeliverables: 'Καμία ενεργή εργασία ή προθεσμία.',
    noAnnouncements: 'Καμία ανακοίνωση ακόμη.',
    noMatchingItems: 'Δεν βρέθηκαν στοιχεία για αυτό το φίλτρο.',
    courseFilterLabel: 'Φίλτρο ανά τύπο',
    filterAll: 'Όλα',
    filterDeliverables: 'Εργασίες & Προθεσμίες',
    filterAnnouncements: 'Ανακοινώσεις',
    updatedAgo: (ago) => `Ενημέρωση ${ago}`,
    updatedExact: (exact) => `Τελευταία ενημέρωση: ${exact} (Αθήνα)`,
    staleTitle: 'Παλαιά ή ελλιπή δεδομένα',
    staleOver24h: (ago) => `Η ροή ενημερώθηκε ${ago} (πάνω από 24 ώρες). Έλεγξε το Moodle για νεότερες αλλαγές.`,
    staleUnknownTime: 'Δεν ήταν δυνατή η ανάγνωση της ώρας ενημέρωσης. Έλεγξε το Moodle για νεότερες αλλαγές.',
    stalePartial: 'Ο τελευταίος έλεγχος του Moodle ήταν μερικός — κάποια μαθήματα ίσως δεν ενημερώθηκαν.',
    staleFailed: 'Ο τελευταίος έλεγχος του Moodle απέτυχε. Εμφανίζεται το τελευταίο έγκυρο αντίγραφο.',
    offlineBanner: (exact) => `Χωρίς σύνδεση — βλέπεις το αποθηκευμένο αντίγραφο (${exact}).`,
    kindLabel: {
      announcement: 'Ανακοίνωση',
      project: 'Εργασία',
      deadline: 'Προθεσμία',
    },
    required: 'Υποχρεωτική',
    optional: 'Προαιρετική',
    actionNeeded: 'Ενέργεια',
    noFixedDate: 'Χωρίς σταθερή ημερομηνία',
    dueToday: 'Σήμερα',
    dueTomorrow: 'Αύριο',
    dueInDays: (d) => `Σε ${d} ημέρες`,
    passedToday: 'Έληξε σήμερα',
    passedDaysAgo: (d) => (d === 1 ? 'Έληξε χθες' : `Έληξε πριν ${d} ημέρες`),
    unconfirmedBadge: 'Ανεπιβεβαίωτη ημερομηνία — έλεγξε την πηγή',
    unconfirmedHint: 'Διαβάστηκε από κείμενο ή PDF, όχι από πεδίο προθεσμίας του Moodle.',
    evidencePage: (p) => `σελ. ${p}`,
    openMoodle: 'Moodle',
    attachments: 'Συνημμένα',
    statDeliverables: (n) => (n === 1 ? '1 εργασία/προθεσμία' : `${n} εργασίες & προθεσμίες`),
    statAnnouncements: (n) => (n === 1 ? '1 ανακοίνωση' : `${n} ανακοινώσεις`),
    loadingLabel: 'Φόρτωση ροής μαθημάτων…',
    emptyTitle: 'Δεν υπάρχει ακόμη ροή μαθημάτων',
    emptyBody: 'Μόλις ολοκληρωθεί ο επόμενος συγχρονισμός από το Moodle, οι ανακοινώσεις και οι εργασίες θα εμφανιστούν εδώ.',
    errorTitle: 'Δεν ήταν δυνατή η φόρτωση της ροής',
    errorBody: 'Έλεγξε τη σύνδεσή σου και δοκίμασε ξανά. Αν χρειάζεσαι κάτι άμεσα, άνοιξε το Moodle.',
    retry: 'Δοκίμασε ξανά',
    footerNote: 'Μόνο περιλήψεις και σύνδεσμοι προς edu.dmst.aueb.gr. Πάντα να επιβεβαιώνεις τις προθεσμίες στην πηγή.',
  },
  en: {
    lang: 'en',
    locale: 'en-GB',
    skipToContent: 'Skip to content',
    academicYear: (y) => `${y}`,
    darkMode: 'Dark mode',
    install: 'Install',
    installHow: {
      iphone: 'In Safari, tap Share then “Add to Home Screen”.',
      mac: 'In Safari, choose File → Add to Dock.',
      firefox: 'Firefox does not support installing web apps — bookmark this page instead.',
      menu: 'Use your browser menu to install or add cue to your home screen.',
    },
    languageToggle: 'Switch summary language',
    navWorkspace: 'Course navigation',
    navCoursesLabel: 'Courses',
    overviewLabel: 'Overview',
    overviewHeading: 'Overview',
    overviewSub: 'Active projects, deadlines, and the 5 latest announcements. Pick a course to see its full feed.',
    deliverablesHeading: 'Deadlines & Projects',
    latestAnnouncementsHeading: 'Latest announcements',
    noDeliverables: 'No active deadlines or projects.',
    noAnnouncements: 'No announcements yet.',
    noMatchingItems: 'No items match this filter.',
    courseFilterLabel: 'Filter by type',
    filterAll: 'All',
    filterDeliverables: 'Projects & Deadlines',
    filterAnnouncements: 'Announcements',
    updatedAgo: (ago) => `Updated ${ago}`,
    updatedExact: (exact) => `Last updated: ${exact} (Athens)`,
    staleTitle: 'Feed may be out of date',
    staleOver24h: (ago) => `This feed was generated ${ago} (over 24 hours ago). Check Moodle for newer updates.`,
    staleUnknownTime: 'Could not read when this feed was generated. Check Moodle for newer updates.',
    stalePartial: 'The last Moodle check was partial — some courses may not have updated.',
    staleFailed: 'The last Moodle check failed. Showing the last good copy.',
    offlineBanner: (exact) => `Offline — showing your saved copy (${exact}).`,
    kindLabel: {
      announcement: 'Announcement',
      project: 'Project',
      deadline: 'Deadline',
    },
    required: 'Required',
    optional: 'Optional',
    actionNeeded: 'Action',
    noFixedDate: 'No fixed date yet',
    dueToday: 'Today',
    dueTomorrow: 'Tomorrow',
    dueInDays: (d) => `In ${d} days`,
    passedToday: 'Passed today',
    passedDaysAgo: (d) => (d === 1 ? 'Passed yesterday' : `Passed ${d} days ago`),
    unconfirmedBadge: 'Unconfirmed date — check source',
    unconfirmedHint: 'Inferred from text or a PDF rather than a Moodle deadline field.',
    evidencePage: (p) => `p. ${p}`,
    openMoodle: 'Moodle',
    attachments: 'Attachments',
    statDeliverables: (n) => (n === 1 ? '1 deliverable' : `${n} deliverables`),
    statAnnouncements: (n) => (n === 1 ? '1 announcement' : `${n} announcements`),
    loadingLabel: 'Loading course feed…',
    emptyTitle: 'No course feed yet',
    emptyBody: 'Once the next Moodle sync finishes, announcements, projects and deadlines will appear here.',
    errorTitle: 'Could not load the feed',
    errorBody: 'Check your connection and try again, or open Moodle directly if you need something right away.',
    retry: 'Try again',
    footerNote: 'Summaries and links to edu.dmst.aueb.gr only. Always verify deadlines at the source.',
  },
}

export const TextContext = createContext<Text>(texts.el)
export const useText = () => useContext(TextContext)
