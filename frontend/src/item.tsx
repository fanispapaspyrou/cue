import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { isSoon } from './agenda'
import { ProjectChanges } from './changes'
import { courseName, daysLeft, isUnsure, type Item, nextLabel, type Section, timeLeft } from './feed'
import { copyMarkdown, download, place, projectBriefs, toMarkdown, webUrl } from './markdown'
import { say } from './note'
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

/** What it is on the left, when & how to submit on the right. On a phone, essentials come before the deep dive. */
function Body({ item }: { item: Item }) {
  const t = useText()
  const moving = useMoving(item)
  const [showBasis, setShowBasis] = useState(false)
  const summary =
    item.section === 'projects' ? item.project.summary : item.section === 'events' ? item.event.summary : item.hackathon.summary
  const kind = item.section === 'projects' ? t.projectKinds[item.project.kind] : item.section === 'events' ? t.event : t.hackathon
  const canTeamUp = !item.over && item.section !== 'projects'
  const obligation = item.section === 'projects' ? item.project.obligation : undefined
  const basis = item.section === 'projects' ? (item.project.obligation_basis ?? []) : []
  const basisSources = basis.flatMap((b) => b.sources)

  return (
    <article className="item">
      <header className="item-head">
        <h1 className="display" style={moving('title')}>
          {item.title}
        </h1>
        <div className="row-facts mt-3">
          {obligation &&
            (basisSources.length > 0 ? (
              <button
                type="button"
                aria-expanded={showBasis}
                className={`pill pill-${obligation} pill-button`}
                onClick={() => setShowBasis((open) => !open)}
              >
                {t.obligation[obligation]}
                <svg viewBox="0 0 24 24" aria-hidden="true" className={`size-3.5 transition-transform ${showBasis ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m6 9.5 6 6 6-6" />
                </svg>
              </button>
            ) : (
              <span className={`pill pill-${obligation}`}>{t.obligation[obligation]}</span>
            ))}
          {kind && <span className="text-ink">{kind}</span>}
          {item.context && <span>{item.section === 'projects' ? courseName(item.context, t.locale) : item.context}</span>}
        </div>
        {showBasis && basisSources.length > 0 && (
          <div className="quotes appear mt-3 max-w-[60ch]">
            {basisSources.map((s, i) => (
              // oxlint-disable-next-line react/no-array-index-key -- sources never reorder
              <Quote key={i} source={s} t={t} />
            ))}
          </div>
        )}
        {summary && <p className="mt-5 max-w-[60ch] text-lg leading-relaxed">{summary}</p>}
        {item.section === 'projects' && <AiPackActions project={item.project} course={item.course} />}
        {canTeamUp && <Together itemId={item.id} aliases={item.aliases} event={item.section === 'events'} />}
      </header>
      <aside className="item-side">
        {item.section === 'projects' ? <ProjectSide item={item} /> : <Details item={item} />}
      </aside>
      {item.section === 'projects' && (
        <div className="item-more">
          <ProjectChanges item={item} />
          <Conflicts lines={item.project.conflicts} />
          <ProjectBreakdown project={item.project} />
        </div>
      )}
    </article>
  )
}

/** Hero actions: one-click Copy for AI and Download .md. */
function AiPackActions({ project, course }: { project: Project; course: Course }) {
  const t = useText()
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])

  const onCopy = async () => {
    const ok = await copyMarkdown(toMarkdown(project, course, t))
    if (!ok) {
      say(t.copyFailed)
      return
    }
    setCopied(true)
    say(t.copiedToast)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 2200)
  }

  return (
    <div className="ai-pack mt-7">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="button inline-flex items-center gap-2" onClick={() => void onCopy()}>
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4.5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
            {copied ? (
              <path d="M5 12.5 9.5 17 19 7.5" />
            ) : (
              <>
                <rect x="9" y="9" width="11" height="11" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </>
            )}
          </svg>
          {copied ? t.copiedForAi : t.copyForAi}
        </button>
        <button
          type="button"
          className="button plain inline-flex items-center gap-2"
          onClick={() => download(project.title, toMarkdown(project, course, t))}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4.5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 4v11m0 0-4-4m4 4 4-4M4 19h16" />
          </svg>
          {t.downloadMd}
        </button>
      </div>
      <p className="mt-2.5 max-w-[58ch] text-base text-soft">{t.aiPackHint}</p>
    </div>
  )
}

/** Right sidebar for projects: Deadlines, How to hand in, and direct links to official Moodle briefs. */
function ProjectSide({ item }: { item: Extract<Item, { section: 'projects' }> }) {
  const t = useText()
  const { now } = useApp()
  const moving = useMoving(item)
  const { project } = item
  const briefs = projectBriefs(project)
  const handin = project.handin ?? []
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
        {handin.length > 0 && (
          <div className="mt-5 border-t border-line pt-4">
            <h2 className="text-xl font-semibold">{t.howToSubmit}</h2>
            <ul className="facts mt-1">
              {handin.map((h, i) => (
                // oxlint-disable-next-line react/no-array-index-key -- handin items have no id
                <li key={i}>
                  <Sourced sources={h.sources} className="fact">
                    <span className="min-w-0 flex-1 text-[0.9375rem]">
                      {h.text}
                      {h.sources.length === 0 && <> <span className="flag">{t.noSource}</span></>}
                      {h.sources.some((s) => !s.verified) && <> <span className="flag">{t.unverified}</span></>}
                    </span>
                  </Sourced>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      {briefs.length > 0 && (
        <section className="panel mt-5">
          <h2 className="text-xl font-semibold">{t.officialBriefs}</h2>
          <ul className="briefs mt-2">
            {briefs.map((b) => (
              <li key={b.url}>
                <a href={b.url} target="_blank" rel="noreferrer" aria-label={`${b.title} (${t.sourceKinds[b.kind]})`} className="brief-link">
                  <span className="min-w-0 flex-1">
                    <span className="block leading-snug font-semibold break-words">{b.title}</span>
                    <span className="block text-[0.875rem] text-soft">{t.sourceKinds[b.kind]}</span>
                  </span>
                  <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0 text-soft" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M7 17 17 7M9 7h8v8" />
                  </svg>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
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

function Conflicts({ lines }: { lines: string[] }) {
  const t = useText()
  if (lines.length === 0) return null
  return (
    <section className="notice space-y-2">
      <h2 className="text-lg font-semibold">{t.conflicts}</h2>
      <ul className="list-disc space-y-1 pl-5 font-normal">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </section>
  )
}

/** Analytical breakdown tucked into one calm drawer so the page stays scannable and honest about AI limits. */
function ProjectBreakdown({ project }: { project: Project }) {
  const t = useText()
  const parts = (['deliverables', 'instructions', 'rules', 'grading'] as const).filter((k) => project[k].length > 0)
  const total = parts.reduce((sum, k) => sum + project[k].length, 0)
  if (total === 0) return null
  return (
    <details className="breakdown">
      <summary className="breakdown-summary" aria-label={`${t.extractedBreakdown} (${total})`}>
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <span className="text-xl font-semibold">{t.extractedBreakdown}</span>
          <span className="text-[0.9375rem] font-normal text-soft tabular-nums">({total})</span>
        </span>
        <svg viewBox="0 0 24 24" aria-hidden="true" className="chevron" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9.5 6 6 6-6" />
        </svg>
      </summary>
      <div className="breakdown-body">
        <p className="text-base text-soft">{t.breakdownDisclaimer}</p>
        {parts.map((k, i) => (
          <Facts key={k} title={t[k]} facts={project[k]} hint={i === 0 ? t.tapHint : undefined} />
        ))}
      </div>
    </details>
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
        <h3 className="text-lg font-semibold">
          {title}
          {count !== undefined && count > SHOWN && <span className="ml-2 font-normal text-soft">{count}</span>}
        </h3>
        {hint && <p className="text-base text-soft">{hint}</p>}
      </div>
      {children}
    </section>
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
