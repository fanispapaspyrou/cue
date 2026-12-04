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
  /** For sorting, the calendar and "3 days": set only when the source gives a full date. */
  due: string | null
  /** The teacher's own words for the date: what the student reads. */
  due_text: string
  /** Prompt version 4: `due_text` was found word for word in a cited source. */
  due_text_verified?: boolean
  status: 'confirmed' | 'tentative' | 'changed' | 'unknown'
  sources: Source[]
}

export type WorkMode = 'group' | 'individual' | 'either' | 'unclear'

/** A course source that belongs to a project (prompt version 4; the backend derives it for older data). */
export interface ProjectSource {
  source_id: string
  /** brief: the work's own instructions. supporting: a syllabus, lecture or post that mentions it. */
  role: 'brief' | 'supporting'
  title: string
  url: string
  kind: string
  date: number
}

export type ProjectKind =
  | 'group_project'
  | 'individual_assignment'
  | 'exercise_set'
  | 'presentation'
  | 'exam' // prompt version 1 only: exams are no longer listed
  | 'other'

/** A project as the backend classifies it (prompt version 4): what it is, never a retelling of the
 *  brief. The student's own chatbot reads the sources through Copy for AI. */
export interface Project {
  /** Stable across re-runs, renames included (Phase 4). Missing only in data from before. */
  id?: string
  title: string
  kind: ProjectKind
  /** Group or individual, only when a source says so. Missing in data saved before version 4. */
  work_mode?: WorkMode
  work_mode_basis?: SourcedText[]
  /** Prompt version 2: where a source says it is handed in. Missing in older data. */
  handin?: SourcedText[]
  /** Prompt version 2: required, optional, or unclear (no source says). Missing in older data. */
  obligation?: 'required' | 'optional' | 'unclear'
  obligation_basis?: SourcedText[]
  task_proof?: SourcedText[]
  deadlines: Deadline[]
  project_sources?: ProjectSource[]
  // Up to prompt version 3 (still in copies saved on a device, and in hosted rows). Never shown.
  summary?: string
  instructions?: SourcedText[]
  deliverables?: SourcedText[]
  rules?: SourcedText[]
  grading?: SourcedText[]
  conflicts?: string[]
}

/** `GET /api/projects/{id}/pack` (local `cue serve` only). */
export interface PackResponse {
  project_id: string
  course_id: number
  markdown: string
  stats: {
    chars: number
    approx_tokens: number
    files_full: number
    files_excerpted: number
    files_unreadable: number
    announcements: number
    other_links: number
    truncated: boolean
  }
  sources: { source_id: string; title: string; url: string; mode: 'full' | 'excerpt' | 'unreadable' | 'announcement' }[]
}

/** `GET /api/hidden`: projects the student marked "Not a project". Title and course are null once
 *  no extraction lists the project any more. */
export interface HiddenProject {
  id: string
  title: string | null
  course: { id: number; shortname: string; fullname: string } | null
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
  /** What this backend can do. Local `cue serve`: both. Hosted (no course text): neither.
   *  Missing from older backends and saved copies: then neither. */
  capabilities?: { pack: boolean; hide: boolean }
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
