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
  | 'exam'
  | 'other'

export interface Project {
  title: string
  kind: ProjectKind
  summary: string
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
