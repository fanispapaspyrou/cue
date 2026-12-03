import type { Text } from './text'
import { exact, parseWall } from './time'
import type { ChangeEvent } from './types'

type Fields = { what?: unknown; due?: unknown; status?: unknown }
const fields = (x: unknown): Fields => (typeof x === 'object' && x !== null ? (x as Fields) : {})
const str = (x: unknown) => (typeof x === 'string' ? x : '')

/** One change in plain words: what kind of change, and what it is about. `project` is the title of
 *  the project it belongs to, left out of the words because the page or line around it says it. */
export function describe(change: ChangeEvent, t: Text, project?: string): { label: string; detail: string } {
  const label = t.kinds[change.kind] ?? change.kind.replaceAll('_', ' ')
  const date = (x: unknown) => {
    const m = parseWall(str(x) || null)
    return m ? exact(m, t.locale) : str(x) || t.noDate
  }
  const status = (x: unknown) => t.statusWord[str(x) as keyof Text['statusWord']] ?? str(x)
  // Deadline changes are titled "<project>: <what>".
  const prefix = project ? `${project}: ` : ''
  const what = change.title.startsWith(prefix) ? change.title.slice(prefix.length) : change.title
  const [before, after] = [fields(change.before), fields(change.after)]
  switch (change.kind) {
    case 'deadline_moved':
      return { label, detail: `${what}: ${date(change.before)} → ${date(change.after)}` }
    case 'deadline_added':
      return { label, detail: `${what}, ${date(after.due)}` }
    case 'deadline_removed':
      return { label, detail: `${what}, ${date(before.due)}` }
    case 'deadline_status_changed':
      return { label, detail: `${what}: ${status(change.before)} → ${status(change.after)}` }
    case 'deliverable_added':
    case 'deliverable_removed':
    case 'rule_added':
    case 'rule_removed':
      return { label, detail: change.summary || what }
    default:
      return { label, detail: change.title || change.summary }
  }
}
