import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { isSoon } from './agenda'
import { ProjectChanges } from './changes'
import { daysLeft, isUnsure, type Item, nextLabel, type Section, timeLeft } from './feed'
import { download, place, toMarkdown, webUrl } from './markdown'
import type { Opportunity } from './opportunities'
import { NotReady, Page } from './parts'
import { Tile, useMoving } from './rows'
import { useApp } from './state'
import { type Text, useText } from './text'
import { dayAndTime, daysUntil, exact, parseWall } from './time'
import { Together } from './together'
import type { Course, Deadline, Project, Source, SourcedText } from './types'

export function ItemPage({ section }: { section: Section }) {
  const { id } = useParams()
  const t = useText()
  const { feed, markOpened } = useApp()
  const item = feed?.items.find((i) => i.section === section && i.id === id)
  const found = item?.id
  const list = section === 'projects' ? 'projects' : 'opportunities'
  // The list you came from still has your search and filters.
  const { state } = useLocation() as { state: { list?: string } | null }
  const back = state?.list?.startsWith(`/${list}?`) ? state.list : `/${list}`

  useEffect(() => {
    if (found) markOpened(found)
  }, [found, markOpened])

  return (
    <Page title={item?.title ?? t[section]}>
      <p className="mb-5">
        <Link to={back} viewTransition className="back">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14.5 5.5 8 12l6.5 6.5" />
          </svg>
          {t[list]}
        </Link>
      </p>
      {item ? <Body key={item.id} item={item} /> : feed ? <p className="display">{t.gone}</p> : <NotReady />}
    </Page>
  )
}

/** Exams and solo work have no team to find. */
const solo = new Set(['exam', 'individual_assignment'])

/** What it is on the left, when it is on the right. On a phone, when comes before the small print. */
function Body({ item }: { item: Item }) {
  const t = useText()
  const moving = useMoving(item)
  const summary =
    item.section === 'projects' ? item.project.summary : item.section === 'events' ? item.event.summary : item.hackathon.summary
  const kind = item.section === 'projects' ? t.projectKinds[item.project.kind] : item.section === 'events' ? t.event : t.hackathon
  const canTeamUp = !item.over && !(item.section === 'projects' && solo.has(item.project.kind))
  return (
    <article className="item">
      <header className="item-head">
        <h1 className="display" style={moving('title')}>
          {item.title}
        </h1>
        <p className="row-facts mt-3">
          {kind && <span className="text-ink">{kind}</span>}
          {item.context && <span>{item.context}</span>}
        </p>
        {summary && <p className="mt-5 max-w-[60ch] text-lg leading-relaxed">{summary}</p>}
        {canTeamUp && <Together itemId={item.id} aliases={item.aliases} event={item.section === 'events'} />}
      </header>
      <aside className="item-side">
        {item.section === 'projects' ? <Deadlines item={item} /> : <Details item={item} />}
      </aside>
      {item.section === 'projects' && (
        <div className="item-more">
          <ProjectChanges item={item} />
          <ProjectFacts project={item.project} course={item.course} />
        </div>
      )}
    </article>
  )
}

/** The dates of a project, soonest first, then what has no date, then what has gone by. */
function Deadlines({ item }: { item: Extract<Item, { section: 'projects' }> }) {
  const t = useText()
  const { now } = useApp()
  const moving = useMoving(item)
  const { project, course } = item
  const read = (d: Deadline) => {
    const due = parseWall(d.due)
    const past = due !== null && due.ms < now
    // An unsure date that went by proves nothing (see projectItem): it is not over, and not a date to count to.
    return { d, due, over: past && !isUnsure(d), open: !due || (past && isUnsure(d)) }
  }
  const rank = ({ due, over, open }: ReturnType<typeof read>) => (open ? 1e15 : over ? 2e15 - due!.ms : due!.ms)
  return (
    <>
      <section className="panel">
        <h2 className="text-xl font-semibold">{t.deadlines}</h2>
        {project.deadlines.length === 0 ? (
          <p className="mt-2 text-soft">{t.noDate}</p>
        ) : (
          <ul className="deadlines">
            {project.deadlines
              .map(read)
              .toSorted((a, b) => rank(a) - rank(b))
              .map(({ d, due, over, open }, i) => {
                const unproven = d.sources.length === 0 || d.sources.some((s) => !s.verified)
                return (
                  // oxlint-disable-next-line react/no-array-index-key -- deadlines have no id
                  <li key={i}>
                    <Sourced sources={d.sources} className="deadline">
                      <Tile at={due} soon={due !== null && !open && !over && daysUntil(due.ms, now) <= 3} over={over} style={d === item.deadline ? moving('when') : undefined} />
                      <span className="min-w-0 flex-1">
                        <span className={`block leading-snug font-semibold ${over ? 'text-soft' : ''}`}>{d.what}</span>
                        <span className="block text-[0.9375rem] text-soft">{due ? dayAndTime(due, t.locale) : d.due_text || d.due || t.noDate}</span>
                        {(t.status[d.status] || unproven) && (
                          <span className="mt-1 flex flex-wrap gap-1.5">
                            {t.status[d.status] && <span className="flag">{t.status[d.status]}</span>}
                            {unproven && <span className="flag">{d.sources.length === 0 ? t.noSource : t.unverified}</span>}
                          </span>
                        )}
                      </span>
                      {due && !open && <span className="shrink-0 text-[0.9375rem] font-semibold whitespace-nowrap">{over ? t.over : daysLeft(due.ms, now, t)}</span>}
                    </Sourced>
                  </li>
                )
              })}
          </ul>
        )}
      </section>
      <button type="button" className="button plain mt-5 w-full" onClick={() => download(project.title, toMarkdown(project, course, t))}>
        {t.download}
      </button>
    </>
  )
}

function Details({ item }: { item: Opportunity }) {
  const t = useText()
  const { now } = useApp()
  const moving = useMoving(item)
  const at = (text: string | null) => {
    const m = parseWall(text)
    return m && exact(m, t.locale)
  }
  const e = item.section === 'events' ? item.event : item.hackathon
  const [from, to] = [parseWall(e.starts), parseWall(e.ends)]
  const sameDay = from && to && Math.floor(from.ms / 864e5) === Math.floor(to.ms / 864e5)
  const end = sameDay && to.hasTime ? e.ends!.slice(11, 16) : sameDay ? null : at(e.ends)
  const facts: [string, ReactNode][] = [
    ...(item.section === 'hackathons' ? [[t.apply, at(item.hackathon.apply_by)] as [string, string | null]] : []),
    [
      t.when,
      <>
        <span className="inline-block">
          {at(e.starts)}
          {end && ' –'}
        </span>{' '}
        {end && <span className="inline-block">{end}</span>}
      </>,
    ],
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
    <section className="panel">
      <h2 className="sr-only">{t.details}</h2>
      <p className="flex items-center gap-4 pb-5">
        <Tile at={item.next} soon={isSoon(item, now)} over={item.over} style={moving('when')} />
        <span>
          <span className="block text-xl leading-snug font-semibold">{timeLeft(item, now, t)}</span>
          {!item.over && nextLabel(item, t) && <span className="block text-soft">{nextLabel(item, t)}</span>}
        </span>
      </p>
      <dl className="details">
        {facts.map(([name, value]) =>
          value ? (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {url && (
        <a href={url} target="_blank" rel="noreferrer" className="button plain mt-5 w-full">
          {t.website}
        </a>
      )}
    </section>
  )
}

function ProjectFacts({ project, course }: { project: Project; course: Course }) {
  const t = useText()
  const parts = (['deliverables', 'instructions', 'rules', 'grading'] as const).filter((k) => project[k].length > 0)
  return (
    <>
      {parts.map((k, i) => (
        <Facts key={k} title={t[k]} facts={project[k]} hint={i === 0 ? t.tapHint : undefined} />
      ))}
      <Plain title={t.conflicts} lines={project.conflicts} />
      <Plain title={t.questions} lines={course.open_questions} />
    </>
  )
}

/** A long part shows how long it is and opens in full when asked. Never to hide only one or two. */
const SHOWN = 6

function Facts({ title, facts, hint }: { title: string; facts: SourcedText[]; hint?: string }) {
  const t = useText()
  const [all, setAll] = useState(facts.length <= SHOWN + 2)
  const list = useRef<HTMLUListElement>(null)
  const opened = useRef(false)
  useEffect(() => {
    // The button is gone, so carry on from the first line it brought.
    if (all && opened.current) list.current?.children[SHOWN]?.querySelector<HTMLElement>('summary')?.focus()
  }, [all])
  return (
    <FactPart title={title} count={facts.length} hint={hint}>
      <ul ref={list} className="facts">
        {(all ? facts : facts.slice(0, SHOWN)).map((x, i) => (
          // oxlint-disable-next-line react/no-array-index-key -- facts have no id and never reorder
          <li key={i}>
            <Sourced sources={x.sources} className="fact">
              <span className="min-w-0 flex-1">
                {x.text}
                {x.sources.length === 0 && <> <span className="flag">{t.noSource}</span></>}
                {x.sources.some((s) => !s.verified) && <> <span className="flag">{t.unverified}</span></>}
              </span>
              {x.sources[0] && <span className="fact-place">{place(x.sources[0], t)}</span>}
            </Sourced>
          </li>
        ))}
      </ul>
      {!all && (
        <button
          type="button"
          className="button plain small mt-3"
          onClick={() => {
            opened.current = true
            setAll(true)
          }}
        >
          {t.showMore(facts.length - SHOWN)}
        </button>
      )}
    </FactPart>
  )
}

function FactPart({ title, count, hint, children }: { title: string; count?: number; hint?: string; children: ReactNode }) {
  return (
    <section>
      <div className="part-head">
        <h2 className="text-xl font-semibold">
          {title}
          {count !== undefined && count > SHOWN && <span className="ml-2 font-normal text-soft">{count}</span>}
        </h2>
        {hint && <p className="text-[0.9375rem] text-soft">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function Plain({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null
  return (
    <FactPart title={title}>
      <ul className="facts">
        {lines.map((l) => (
          <li key={l} className="fact">
            {l}
          </li>
        ))}
      </ul>
    </FactPart>
  )
}

/** One line from the brief. Open it for the professor's own words and the link to the original. */
function Sourced({ sources, className, children }: { sources: Source[]; className: string; children: ReactNode }) {
  const t = useText()
  if (sources.length === 0) return <div className={className}>{children}</div>
  return (
    <details>
      <summary className={className}>
        {children}
        <svg viewBox="0 0 24 24" aria-hidden="true" className="chevron" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9.5 6 6 6-6" />
        </svg>
      </summary>
      <div className="quotes">
        {sources.map((s, i) => (
          // oxlint-disable-next-line react/no-array-index-key -- sources can repeat and never reorder
          <Quote key={i} source={s} t={t} />
        ))}
      </div>
    </details>
  )
}

function Quote({ source, t }: { source: Source; t: Text }) {
  const url = webUrl(source.url)
  return (
    <figure>
      <blockquote>«{source.quote}»</blockquote>
      <figcaption className="mt-1 text-[0.9375rem] text-soft">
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
