/** Shapes from the backend (see ../README.md). Times are Athens wall time without an offset. */

export interface Source {
  source_id: string
  page: number
  quote: string
  verified: boolean
  title?: string
  url?: string
  date?: number
  cited_page?: number
}

export interface SourcedText {
  text: string
  sources: Source[]
}

export interface Deadline {
  what: string
  due: string | null
  due_text: string
  status: 'confirmed' | 'tentative' | 'changed' | 'unknown'
  sources: Source[]
}

export type ProjectKind =
  | 'group_project'
  | 'individual_assignment'
  | 'exercise_set'
  | 'presentation'
  | 'exam' // prompt version 1 only: exams are no longer listed
  | 'other'

export interface Project {
  /** Stable across re-runs, renames included (Phase 4). Missing only in data from before. */
  id?: string
  title: string
  kind: ProjectKind
  summary: string
  /** Prompt version 2: where a source says it is handed in. Missing in older data. */
  handin?: SourcedText[]
  /** Prompt version 2: required, optional, or unclear (no source says). Missing in older data. */
  obligation?: 'required' | 'optional' | 'unclear'
  obligation_basis?: SourcedText[]
  instructions: SourcedText[]
  deliverables: SourcedText[]
  rules: SourcedText[]
  grading: SourcedText[]
  deadlines: Deadline[]
  conflicts: string[]
}

export interface Course {
  course: { id: number; shortname: string; fullname: string }
  generated: string
  errors: string[]
  open_questions: string[]
  projects: Project[]
}

/** One line of a course's change log (`GET /api/changes`, see ../README.md). */
export interface ChangeEvent {
  id: string
  /** ISO time with an offset. */
  detected: string
  category: 'project' | 'raw'
  kind: string
  title: string
  summary: string
  source: { source_id: string; title: string; url: string }
  before: unknown
  after: unknown
  course: { id: number; shortname: string }
  project_id?: string
}

/** How fresh the data is (`GET /api/status`). Times are ISO with an offset, null when never. */
export interface Status {
  last_check: string | null
  last_attempt: string | null
  last_result: 'ok' | 'partial' | 'failed' | null
}

/** Proposed shapes: no backend produces these yet. */
export interface AthensEvent {
  id: string
  title: string
  summary: string
  starts: string
  ends: string | null
  place: string
  price: string
  url: string
  announced: number
}

export interface Hackathon {
  id: string
  title: string
  summary: string
  apply_by: string | null
  starts: string
  ends: string | null
  place: string
  team: string
  prize: string
  url: string
  announced: number
}

export interface Person {
  name: string
  contact: string
}

/** People looking for others, for one project, event or hackathon. */
export interface Group {
  id: string
  item_id: string
  people: Person[]
  note: string
}
