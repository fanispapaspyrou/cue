import type { Text } from './text'
import type { Course, Project, Source, SourcedText } from './types'

/** Where a quote is, in a few words: "p. 3", "announcement". */
export function place(s: Source, t: Text): string {
  if (s.source_id.startsWith('post:')) return t.announcement
  if (s.source_id.startsWith('assign:')) return t.assignment
  if (s.source_id.startsWith('file:')) return t.page(s.page)
  if (/^(course|page):/.test(s.source_id)) return t.coursePage
  return s.source_id
}

/** Only web links leave the app, whatever the data says. */
export const webUrl = (url: string | undefined) => (url && /^https?:\/\//i.test(url) ? url : null)

/** The whole project as one file a student can hand to any AI assistant. */
export function toMarkdown(project: Project, course: Course, t: Text): string {
  const cite = (sources: Source[]) =>
    sources.map((s) => {
      const url = webUrl(s.url)
      const name = [s.title, place(s, t)].filter(Boolean).join(', ')
      const flag = s.verified ? '' : ` (${t.quoteNotFound})`
      return `  > ${s.quote.replace(/\s+/g, ' ')}\n  > (${url ? `${name}, <${url}>` : name})${flag}`
    })
  const list = (title: string, items: SourcedText[]) =>
    items.length === 0 ? [] : [`## ${title}`, items.map((i) => [`- ${i.text}${i.sources.length === 0 ? ` (${t.noSource})` : ''}`, ...cite(i.sources)].join('\n')).join('\n')]
  const plain = (title: string, items: string[]) =>
    items.length === 0 ? [] : [`## ${title}`, items.map((i) => `- ${i}`).join('\n')]

  const deadlines = project.deadlines.map((d) => {
    const status = t.status[d.status]
    const due = d.due ? d.due.replace('T', ' ') + (d.due_text && ` (${d.due_text})`) : d.due_text || t.noDate
    return { text: `**${d.what}**: ${due}${status ? `, ${status}` : ''}`, sources: d.sources }
  })
  return (
    [
      `# ${project.title}`,
      course.course.fullname,
      project.summary,
      ...list(t.deadlines, deadlines),
      ...list(t.deliverables, project.deliverables),
      ...list(t.rules, project.rules),
      ...list(t.instructions, project.instructions),
      ...list(t.grading, project.grading),
      ...plain(t.conflicts, project.conflicts),
      ...plain(t.questions, course.open_questions),
    ]
      .filter(Boolean)
      .join('\n\n') + '\n'
  )
}

export function download(title: string, markdown: string) {
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${title.replace(/[\\/:*?"<>|\s]+/g, ' ').trim() || 'project'}.md`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
