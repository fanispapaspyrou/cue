/** Exact shape of GET /api/feed (schema/feed.schema.json, schema_version 1). */

export type ItemKind = 'announcement' | 'project' | 'deadline'
export type DeadlineOrigin = 'moodle' | 'inferred_text' | 'inferred_pdf'
export type SourceState = 'ok' | 'partial' | 'failed'

export interface CourseRef {
  id: number
  name: string
}

export interface DeadlineEvidence {
  quote: string
  page: number | null
  source_id: string
}

export interface FeedItem {
  id: string
  source: 'moodle'
  course: CourseRef
  kind: ItemKind
  title: string
  summary_el: string
  /** Deprecated, ignored: cue is Greek only. */
  summary_en?: string
  published: string
  modified: string
  deadline: string | null
  deadline_origin: DeadlineOrigin | null
  deadline_evidence: DeadlineEvidence | null
  /** Optional: the deadline in words when there is no exact date ("πριν την εξεταστική"). */
  deadline_note?: string | null
  action_required: boolean
  link: string
  attachments: string[]
  content_hash: string
  /** Optional: the facts behind the summary, for projects and deadlines. */
  details?: ItemDetails | null
}

export interface ItemDetails {
  goal?: string
  deliverables?: string[]
  requirements?: string[]
  submission?: string
  grading?: string
  team?: string
}

export interface SourceStatus {
  state: SourceState
  last_successful_moodle_check: string | null
}

export interface Feed {
  schema_version: 1
  generated_at: string
  academic_year: string
  source_status: SourceStatus
  items: FeedItem[]
}
