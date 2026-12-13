import type { Course } from './model'
import { isInferredDeadline } from './model'
import type { Text } from './text'
import { formatFullDateTime, parseIso } from './time'
import type { FeedItem } from './types'

/** Web addresses and bare host names are dropped: the pack is for a chat, not a way back to Moodle. */
const LINKISH =
  /\b[a-z][a-z0-9+.-]*:\/\/\S+|\bwww\.\S+|\b[\w-]+(?:\.[\w-]+)+\/\S*|\b[\w-]+(?:\.[\w-]+)*\.(?:gr|com|org|net|edu|eu|io|co|uk|de|ai|dev|app|info|me)(?![\w-])/gi
const clean = (text: string) => text.replace(LINKISH, '').replace(/\s{2,}/g, ' ').trim()

/** Plain text a student pastes into their own AI to ask about one item: everything cue knows about
 *  it, in Greek, with no links. The feed holds no personal data, so neither does this. */
export function aiBrief(item: FeedItem, course: Course, t: Text): string {
  const lines: string[] = [t.ai.intro, '']
  const field = (label: string, value: string | undefined | null) => {
    const v = value ? clean(value) : ''
    if (v) lines.push(`${label}: ${v}`)
  }
  const list = (label: string, values: string[] | undefined) => {
    const vs = (values ?? []).map(clean).filter(Boolean)
    if (vs.length === 0) return
    lines.push('', `${label}:`, ...vs.map((v) => `- ${v}`))
  }

  field(t.ai.course, course.primaryName)
  field(t.ai.type, t.kind[item.kind])
  field(t.ai.title, item.title)

  const deadlineMs = parseIso(item.deadline)
  if (deadlineMs !== null) {
    const when = formatFullDateTime(deadlineMs, t.locale)
    const ev = item.deadline_evidence
    field(t.ai.deadline, isInferredDeadline(item) && ev ? `${when}, ${t.ai.deadlineUnconfirmed(ev.quote, ev.page)}` : when)
  } else if (item.kind !== 'announcement') {
    field(t.ai.deadline, item.deadline_note?.trim() || t.ai.noDeadline)
  }
  // Like the item page: the posting date only where there is no due date to show.
  const publishedMs = parseIso(item.published)
  if (publishedMs !== null && item.kind === 'announcement' && deadlineMs === null) field(t.ai.published, formatFullDateTime(publishedMs, t.locale))

  lines.push('')
  field(t.ai.summary, item.summary_el)

  const d = item.details
  if (d) {
    const h = t.detailsHeadings
    lines.push('')
    field(h.goal, d.goal)
    list(h.deliverables, d.deliverables)
    list(h.requirements, d.requirements)
    if (d.submission || d.grading || d.team) lines.push('')
    field(h.submission, d.submission)
    field(h.grading, d.grading)
    field(h.team, d.team)
  }
  list(t.ai.files, item.attachments)

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}
