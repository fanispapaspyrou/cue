import type { Text } from './text'
import type { Course, Project, Source, SourcedText } from './types'

export type BriefKind = 'file' | 'post' | 'page' | 'link'

export interface ProjectBrief {
  source_id: string
  title: string
  url: string
  kind: BriefKind
  mentions: number
}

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

function briefKind(sourceId: string): BriefKind {
  if (sourceId.startsWith('file:')) return 'file'
  if (sourceId.startsWith('post:')) return 'post'
  if (sourceId.startsWith('link:')) return 'link'
  return 'page'
}

const kindOrder: Record<BriefKind, number> = { file: 0, post: 1, page: 2, link: 3 }

/** Deduplicated official Moodle source links cited anywhere in the project, files first. */
export function projectBriefs(project: Project): ProjectBrief[] {
  const allSources: Source[] = [
    ...(project.handin ?? []),
    ...(project.obligation_basis ?? []),
    ...project.deadlines,
    ...project.deliverables,
    ...project.instructions,
    ...project.rules,
    ...project.grading,
  ].flatMap((entry) => entry.sources)

  const byUrl = new Map<string, ProjectBrief>()
  for (const s of allSources) {
    const url = webUrl(s.url)
    if (!url) continue
    const existing = byUrl.get(url)
    const fallbackTitle = s.source_id.replace(/^(file|post|assign|page|course|link):/, '')
    const title = (s.title ?? '').trim() || fallbackTitle
    if (existing) {
      existing.mentions += 1
      if (!existing.title && title) existing.title = title
    } else {
      byUrl.set(url, {
        source_id: s.source_id,
        title,
        url,
        kind: briefKind(s.source_id),
        mentions: 1,
      })
    }
  }
  return [...byUrl.values()].toSorted(
    (a, b) => kindOrder[a.kind] - kindOrder[b.kind] || b.mentions - a.mentions || a.title.localeCompare(b.title),
  )
}

/** The whole project as an AI-ready brief a student can paste into ChatGPT/Claude or save as .md. */
export function toMarkdown(project: Project, course: Course, t: Text): string {
  const cite = (sources: Source[]) =>
    sources.map((s) => {
      const url = webUrl(s.url)
      const name = [s.title, place(s, t)].filter(Boolean).join(', ')
      const flag = s.verified ? '' : ` (${t.quoteNotFound})`
      return `  > ${s.quote.replace(/\s+/g, ' ')}\n  > (${url ? `${name}, <${url}>` : name})${flag}`
    })
  const list = (title: string, items: SourcedText[]) =>
    items.length === 0
      ? []
      : [`## ${title}`, items.map((i) => [`- ${i.text}${i.sources.length === 0 ? ` (${t.noSource})` : ''}`, ...cite(i.sources)].join('\n')).join('\n')]
  const plain = (title: string, items: string[]) =>
    items.length === 0 ? [] : [`## ${title}`, items.map((i) => `- ${i}`).join('\n')]

  const kindText = t.projectKinds[project.kind]
  const metaLines = [
    `- **${t.courseLabel}:** ${course.course.fullname}`,
    kindText ? `- **${t.typeLabel}:** ${kindText}` : '',
    project.obligation ? `- **${t.statusLabel}:** ${t.obligation[project.obligation]}` : '',
  ].filter(Boolean)

  const mdLabel = (s: string) => s.replace(/[\\[\]]/g, '\\$&')
  const briefs = projectBriefs(project)
  const briefsSection =
    briefs.length === 0
      ? []
      : [`## ${t.officialBriefs}`, briefs.map((b) => `- [${mdLabel(b.title)}](<${b.url}>) (${t.sourceKinds[b.kind]})`).join('\n')]

  const deadlines = project.deadlines.map((d) => {
    const status = t.status[d.status]
    const due = d.due ? d.due.replace('T', ' ') + (d.due_text ? ` (${d.due_text})` : '') : d.due_text || t.noDate
    return { text: `**${d.what}**: ${due}${status ? `, ${status}` : ''}`, sources: d.sources }
  })
  return (
    [
      `# ${project.title}`,
      metaLines.join('\n'),
      `> **${t.aiGuideHeading}:** ${t.aiGuideIntro}`,
      project.summary,
      ...briefsSection,
      ...list(t.deadlines, deadlines),
      ...list(t.howToSubmit, project.handin ?? []),
      ...list(t.deliverables, project.deliverables),
      ...list(t.rules, project.rules),
      ...list(t.instructions, project.instructions),
      ...list(t.grading, project.grading),
      ...plain(t.conflicts, project.conflicts),
    ]
      .filter(Boolean)
      .join('\n\n') + '\n'
  )
}

export async function copyMarkdown(markdown: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return false
  try {
    await navigator.clipboard.writeText(markdown)
    return true
  } catch {
    return false
  }
}

export function download(title: string, markdown: string) {
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${title.replace(/[\\/:*?"<>|\s]+/g, ' ').trim() || 'project'}.md`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
