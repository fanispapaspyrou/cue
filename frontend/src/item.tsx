import { type ReactNode, useEffect } from 'react'
import { Link, useParams } from 'react-router'
import { useApp } from './state'
import type { Item, Section } from './feed'
import { download, place, toMarkdown, webUrl } from './markdown'
import { NotReady, Page, Row, Title, When } from './parts'
import { type Text, useText } from './text'
import { exact, parseWall } from './time'
import { Together } from './together'
import { ProjectChanges } from './changes'
import type { Course, Project, Source } from './types'

export function ItemPage({ section }: { section: Section }) {
  const { id } = useParams()
  const t = useText()
  const { feed, markOpened } = useApp()
  const item = feed?.items.find((i) => i.section === section && i.id === id)
  const found = item?.id

  useEffect(() => {
    if (found) markOpened(found)
  }, [found, markOpened])

  return (
    <Page title={item?.title ?? t[section]}>
      {item ? <Body key={item.id} item={item} /> : feed ? <p className="display font-light">{t.gone}</p> : <NotReady />}
      <p className="mt-16">
        <Link to={`/${section}`} viewTransition className="link">
          {t.back[section]}
        </Link>
      </p>
    </Page>
  )
}

/** Exams and solo work have no team to find. */
const solo = new Set(['exam', 'individual_assignment'])

function Body({ item }: { item: Item }) {
  const summary =
    item.section === 'projects' ? item.project.summary : item.section === 'events' ? item.event.summary : item.hackathon.summary
  const canTeamUp = !item.over && !(item.section === 'projects' && solo.has(item.project.kind))
  return (
    <>
      <Row left={<When item={item} big />}>
        <Title item={item} big as="h1" />
        <p className="mt-2 text-soft">{item.context}</p>
        <p className="mt-6 text-xl leading-relaxed">{summary}</p>
        {canTeamUp && (
          <Together itemId={item.id} aliases={item.aliases} event={item.section === 'events'} />
        )}
      </Row>
      <div className="mt-14 space-y-12">
        {item.section === 'projects' && <ProjectChanges item={item} />}
        {item.section === 'projects' ? <ProjectFacts project={item.project} course={item.course} /> : <Facts item={item} />}
      </div>
    </>
  )
}

function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section>
      <Row
        left={
          <>
            <h2 className="text-xl">{title}</h2>
            {hint && <p className="mt-1 mb-2 text-[0.9375rem] text-soft">{hint}</p>}
          </>
        }
      >
        {children}
      </Row>
    </section>
  )
}

function Facts({ item }: { item: Exclude<Item, { section: 'projects' }> }) {
  const t = useText()
  const at = (text: string | null) => {
    const m = parseWall(text)
    return m && exact(m, t.locale)
  }
  const e = item.section === 'events' ? item.event : item.hackathon
  const [from, to] = [parseWall(e.starts), parseWall(e.ends)]
  const sameDay = from && to && Math.floor(from.ms / 864e5) === Math.floor(to.ms / 864e5)
  const end = sameDay && to.hasTime ? e.ends!.slice(11, 16) : at(e.ends)
  const facts: [string, string | null][] = [
    ...(item.section === 'hackathons' ? [[t.apply, at(item.hackathon.apply_by)] as [string, string | null]] : []),
    [t.when, [at(e.starts), end].filter(Boolean).join(' – ')],
    [t.where, e.place],
    ...(item.section === 'events'
      ? [[t.price, item.event.price] as [string, string]]
      : ([
          [t.teamSize, item.hackathon.team],
          [t.prize, item.hackathon.prize],
        ] as [string, string][])),
  ]
  const url = webUrl(e.url)
  return (
    <>
      <dl className="space-y-5">
        {facts.map(([name, value]) =>
          value ? <Row key={name} className="max-sm:gap-y-0" left={<dt className="text-soft">{name}</dt>}><dd className="text-lg">{value}</dd></Row> : null,
        )}
      </dl>
      {url && (
        <Row left={null}>
          <a href={url} target="_blank" rel="noreferrer" className="link">
            {t.website}
          </a>
        </Row>
      )}
    </>
  )
}

function ProjectFacts({ project, course }: { project: Project; course: Course }) {
  const t = useText()
  const parts = (['deliverables', 'rules', 'instructions', 'grading'] as const).filter((k) => project[k].length > 0)
  return (
    <>
      {project.deadlines.length > 0 && (
        <Part title={t.deadlines} hint={t.tapHint}>
          <ul className="facts">
            {project.deadlines.map((d, i) => {
              const due = parseWall(d.due)
              return (
                // oxlint-disable-next-line react/no-array-index-key -- facts have no id and never reorder
                <Fact key={i} sources={d.sources}>
                  <span className="font-semibold">{due ? exact(due, t.locale) : d.due_text || d.due || t.noDate}</span> {d.what}
                  {t.status[d.status] && <span className="flag">{t.status[d.status]}</span>}
                </Fact>
              )
            })}
          </ul>
        </Part>
      )}
      {parts.map((k) => (
        <Part key={k} title={t[k]}>
          <ul className="facts">
            {project[k].map((x, i) => (
              // oxlint-disable-next-line react/no-array-index-key -- facts have no id and never reorder
              <Fact key={i} sources={x.sources}>
                {x.text}
              </Fact>
            ))}
          </ul>
        </Part>
      ))}
      <Plain title={t.conflicts} lines={project.conflicts} />
      <Plain title={t.questions} lines={course.open_questions} />
      <Row left={null}>
        <button type="button" className="link" onClick={() => download(project.title, toMarkdown(project, course, t))}>
          {t.download}
        </button>
      </Row>
    </>
  )
}

function Plain({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null
  return (
    <Part title={title}>
      <ul className="space-y-3 text-lg">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </Part>
  )
}

/** One line from the brief. Open it for the professor's own words and the link to the original. */
function Fact({ sources, children }: { sources: Source[]; children: ReactNode }) {
  const t = useText()
  const first = sources[0]
  if (!first) {
    return (
      <li className="py-2.5 text-lg">
        {children} <span className="flag">{t.noSource}</span>
      </li>
    )
  }
  return (
    <li>
      <details>
        <summary className="cursor-pointer py-2.5 text-lg">
          {children}
          {sources.some((s) => !s.verified) && <span className="flag">{t.unverified}</span>}{' '}
          <span className="source">{place(first, t)}</span>
        </summary>
        <div className="space-y-5 pt-1 pb-5">
          {sources.map((s, i) => (
            // oxlint-disable-next-line react/no-array-index-key -- sources can repeat and never reorder
            <Quote key={i} source={s} t={t} />
          ))}
        </div>
      </details>
    </li>
  )
}

function Quote({ source, t }: { source: Source; t: Text }) {
  const url = webUrl(source.url)
  return (
    <figure>
      <blockquote className="text-lg">«{source.quote}»</blockquote>
      <figcaption className="mt-1 text-soft">
        {[source.title, place(source, t)].filter(Boolean).join(', ')}
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="link ml-3">
            {t.openOriginal}
          </a>
        )}
      </figcaption>
      {!source.verified && <p className="mt-1 font-semibold">{t.quoteNotFound}</p>}
    </figure>
  )
}
