import type { Text } from './text'
import type { Course, Deadline, Project, ProjectSource, Source, SourcedText, WorkMode } from './types'

/** Where a quote is, in a few words: "p. 3", "announcement". */
export function place(s: Source, t: Text): string {
  if (s.source_id.startsWith('post:')) return t.announcement
  if (s.source_id.startsWith('assign:')) return t.assignment
  if (s.source_id.startsWith('file:')) return t.page(s.page)
  if (s.source_id.startsWith('link:')) return t.sourceKinds.link
  if (/^(course|page):/.test(s.source_id)) return t.coursePage
  return s.source_id
}

/** Only web links leave the app, whatever the data says. */
export const webUrl = (url: string | undefined) => (url && /^https?:\/\//i.test(url) ? url : null)

const KIND_MODE: Partial<Record<Project['kind'], WorkMode>> = { group_project: 'group', individual_assignment: 'individual' }

/** Group or individual, as a source says it. Data saved before prompt version 4 knows only the kind. */
export const workMode = (p: Project): WorkMode => p.work_mode ?? KIND_MODE[p.kind] ?? 'unclear'

/** Every list of quotes a project carries, newest fields first (older data has the legacy ones). */
export function citing(p: Project): (SourcedText | Deadline)[] {
  return [
    ...(p.handin ?? []),
    ...(p.task_proof ?? []),
    ...(p.obligation_basis ?? []),
    ...(p.work_mode_basis ?? []),
    ...p.deadlines,
    ...(p.deliverables ?? []),
    ...(p.instructions ?? []),
    ...(p.rules ?? []),
    ...(p.grading ?? []),
  ]
}

export type SourceKind = 'file' | 'post' | 'page' | 'link'

export const sourceKind = (sourceId: string): SourceKind =>
  sourceId.startsWith('file:') ? 'file' : sourceId.startsWith('post:') ? 'post' : sourceId.startsWith('link:') ? 'link' : 'page'

/** The project's own sources on Moodle, briefs first. The backend lists them; a copy saved before it did
 *  gets them from the sources its quotes cite. */
export function projectSources(p: Project): ProjectSource[] {
  const listed = p.project_sources?.filter((s) => webUrl(s.url)) ?? []
  if (listed.length > 0) return listed.toSorted((a, b) => Number(a.role !== 'brief') - Number(b.role !== 'brief'))
  const seen = new Map<string, ProjectSource>()
  for (const s of citing(p).flatMap((x) => x.sources)) {
    if (!webUrl(s.url) || seen.has(s.source_id) || !s.verified) continue
    const title = (s.title ?? '').trim() || s.source_id.replace(/^\w+:/, '')
    seen.set(s.source_id, { source_id: s.source_id, role: 'supporting', title, url: s.url!, kind: sourceKind(s.source_id), date: s.date ?? 0 })
  }
  return [...seen.values()]
}

/** The one quote that shows why cue calls this a project: where a source says it is handed in. */
export function proofQuote(p: Project): Source | null {
  for (const list of [p.handin, p.task_proof, p.obligation_basis]) {
    const found = (list ?? []).flatMap((x) => x.sources).find((s) => s.verified && s.quote)
    if (found) return found
  }
  return null
}

/** The date as the teacher wrote it, in quotes when it was found word for word. */
export function teacherWords(d: Deadline): string {
  const said = d.due_text.trim()
  if (!said) return ''
  return d.due_text_verified ? `«${said}»` : said
}

const mdLabel = (s: string) => s.replace(/[\\[\]]/g, '\\$&')

/** When the full pack cannot be built (hosted cue holds no course text, or the local API is down):
 *  what cue knows about the project and the links to its sources, never a retelling of them. */
export function linksOnlyMarkdown(project: Project, course: Course, t: Text): string {
  const mode = workMode(project)
  const facts = [
    `- ${t.courseLabel}: ${course.course.fullname}`,
    mode !== 'unclear' ? `- ${t.workModeLabel}: ${t.workMode[mode]}` : '',
    project.obligation && project.obligation !== 'unclear' ? `- ${t.statusLabel}: ${t.obligation[project.obligation]}` : '',
    ...project.deadlines.map((d) => `- ${d.what}: ${teacherWords(d) || d.due || t.noDate}`),
  ].filter(Boolean)
  const lines = [`# ${project.title}`, '', t.linksOnlyPrompt, '', ...facts]
  const sources = projectSources(project)
  if (sources.length > 0) {
    lines.push('', `## ${t.sourcesOnMoodle}`, ...sources.map((s) => `- [${mdLabel(s.title)}](<${s.url}>)`))
  }
  return lines.join('\n') + '\n'
}

/** Copies text that is still being fetched. Safari only lets a page write to the clipboard during the
 *  click itself, so the write starts now with a promise of the text (ClipboardItem), not after an await.
 *  Falls back to writeText where ClipboardItem is missing. */
export async function copyText(text: Promise<string>): Promise<boolean> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      const blob = text.then((s) => new Blob([s], { type: 'text/plain' }))
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
      return true
    } catch {
      // Firefox before 127 and some embedded views refuse a promise: try the plain way.
    }
  }
  if (!navigator.clipboard?.writeText) return false
  try {
    await navigator.clipboard.writeText(await text)
    return true
  } catch {
    return false
  }
}

/** Saves the pack as a .md file: for a clipboard that refuses, or a pack too long to paste. */
export function downloadMarkdown(name: string, markdown: string) {
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'cue'}.md`
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
