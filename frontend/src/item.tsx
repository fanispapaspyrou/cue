import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { isSoon } from './agenda'
import { ProjectChanges } from './changes'
import { courseName, daysLeft, isUnsure, type Item, nextLabel, type Section, timeLeft } from './feed'
import { fetchPack } from './load'
import { copyText, downloadMarkdown, linksOnlyMarkdown, place, projectSources, proofQuote, sourceKind, teacherWords, webUrl, workMode } from './markdown'
import { say } from './note'
import type { Opportunity } from './opportunities'
import { NotReady, Page } from './parts'
import { Tile, useMoving } from './rows'
import { useApp } from './state'
import { type Text, useText } from './text'
import { dayAndTime, daysUntil, exact, parseWall } from './time'
import { Together } from './together'
import type { Course, Deadline, PackResponse, Project, Source } from './types'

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

/** What it is and where the course says so on the left, when it is due on the right. */
function Body({ item }: { item: Item }) {
  const t = useText()
  const moving = useMoving(item)
  if (item.section === 'projects') return <ProjectBody item={item} />
  const summary = item.section === 'events' ? item.event.summary : item.hackathon.summary
  return (
    <article className="item">
      <header className="item-head">
        <h1 className="display" style={moving('title')}>
          {item.title}
        </h1>
        <div className="row-facts mt-3">
          <span className="text-ink">{item.section === 'events' ? t.event : t.hackathon}</span>
          {item.context && <span>{item.context}</span>}
        </div>
        {summary && <p className="mt-5 max-w-[60ch] text-lg leading-relaxed">{summary}</p>}
        {!item.over && <Together itemId={item.id} aliases={item.aliases} event={item.section === 'events'} />}
      </header>
      <aside className="item-side">
        <Details item={item} />
      </aside>
    </article>
  )
}

/** A project is what the course says, never a retelling: the facts cue can prove, one quote that
 *  shows it is handed in, and the sources for the student's own chatbot to read. */
function ProjectBody({ item }: { item: Extract<Item, { section: 'projects' }> }) {
  const t = useText()
  const moving = useMoving(item)
  const { project } = item
  const mode = workMode(project)
  const proof = proofQuote(project)
  return (
    <article className="item">
      <header className="item-head">
        <h1 className="display" style={moving('title')}>
          {item.title}
        </h1>
        <div className="row-facts mt-3">
          {project.obligation && <span className={`pill pill-${project.obligation}`}>{t.obligation[project.obligation]}</span>}
          {t.workMode[mode] && <span className="text-ink">{t.workMode[mode]}</span>}
          <span>{courseName(item.context, t.locale)}</span>
        </div>
        {proof && (
          <div className="quotes proof">
            <p className="text-soft">{t.proofHeading}</p>
            <Quote source={proof} t={t} />
          </div>
        )}
        <CopyForAi project={project} course={item.course} />
      </header>
      <aside className="item-side">
        <Deadlines item={item} />
      </aside>
      <div className="item-more">
        <ProjectSources project={project} />
        <ProjectChanges item={item} />
        <NotAProject project={project} />
      </div>
    </article>
  )
}

type PackState = { status: 'loading' } | { status: 'ready'; pack: PackResponse } | { status: 'failed' }

/** The one thing to do here. Local cue copies the full pack; hosted cue holds no course text, so it
 *  copies what it knows and the links. */
function CopyForAi({ project, course }: { project: Project; course: Course }) {
  const t = useText()
  const { feed } = useApp()
  const full = (feed?.capabilities.pack ?? false) && Boolean(project.id)
  const [pack, setPack] = useState<PackState>({ status: 'loading' })
  const pending = useRef<Promise<PackResponse> | null>(null)
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  const request = useCallback(() => {
    const p = fetchPack(project.id!)
    pending.current = p
    p.then(
      (ready) => pending.current === p && setPack({ status: 'ready', pack: ready }),
      () => pending.current === p && setPack({ status: 'failed' }),
    )
    return p
  }, [project.id])

  // Built when the page opens, so the copy is instant and its size is known before the click.
  useEffect(() => {
    if (full) request().catch(() => {})
  }, [full, request])
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  /** The pack, or the links when it cannot be built, and which of the two it is. */
  const markdown = () => {
    const links = () => linksOnlyMarkdown(project, course, t)
    if (!full) return Promise.resolve({ text: links(), linksOnly: true })
    const p = pack.status === 'failed' || !pending.current ? request() : pending.current
    return p.then(
      (x) => ({ text: x.markdown, linksOnly: false }),
      () => ({ text: links(), linksOnly: true }),
    )
  }

  const onCopy = async () => {
    // Started inside the click: Safari allows the clipboard only then (see copyText).
    const got = markdown()
    const ok = await copyText(got.then((g) => g.text))
    if (timer.current !== null) window.clearTimeout(timer.current)
    setCopied(ok)
    if (!ok) {
      say(t.copyFailed)
      return
    }
    say((await got).linksOnly ? t.copiedLinksToast : t.copiedToast)
    timer.current = window.setTimeout(() => setCopied(false), 2200)
  }

  const onDownload = async () => downloadMarkdown(project.title, (await markdown()).text)

  const stats = pack.status === 'ready' ? pack.pack.stats : null
  return (
    <div className="mt-8">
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
        <button type="button" className="button plain" onClick={() => void onDownload()}>
          {t.downloadMd}
        </button>
      </div>
      <p className="mt-3 max-w-[58ch] text-base text-soft">
        {full ? t.copyWhat : t.copyWhatLinks}
        {stats && (
          <span className="mt-1 block tabular-nums">
            {t.packSize(stats.files_full + stats.files_excerpted, stats.announcements, stats.approx_tokens)}
          </span>
        )}
      </p>
    </div>
  )
}

/** Every milestone, soonest first, in the teacher's own words. */
function Deadlines({ item }: { item: Extract<Item, { section: 'projects' }> }) {
  const t = useText()
  const { now } = useApp()
  const moving = useMoving(item)
  const { project } = item
  const read = (d: Deadline) => {
    const due = parseWall(d.due)
    const past = due !== null && due.ms < now
    // An unsure date that went by proves nothing (see projectItem): it is not over, and not a date to count to.
    return { d, due, over: past && !isUnsure(d), open: !due || (past && isUnsure(d)) }
  }
  const rank = ({ due, over, open }: ReturnType<typeof read>) => (open ? 1e15 : over ? 2e15 - due!.ms : due!.ms)
  return (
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
              const said = teacherWords(d)
              return (
                // oxlint-disable-next-line react/no-array-index-key -- deadlines have no id
                <li key={i}>
                  <Sourced sources={d.sources} className="deadline">
                    <Tile at={due} soon={due !== null && !open && !over && daysUntil(due.ms, now) <= 3} over={over} style={d === item.deadline ? moving('when') : undefined} />
                    <span className="min-w-0 flex-1">
                      <span className={`block leading-snug font-semibold ${over ? 'text-soft' : ''}`}>{d.what}</span>
                      <span className="block text-[0.9375rem] text-soft">{said || (due ? dayAndTime(due, t.locale) : d.due || t.noDate)}</span>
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
  )
}

/** Links only: the student reads the originals, or hands them to their chatbot. */
function ProjectSources({ project }: { project: Project }) {
  const t = useText()
  const sources = projectSources(project)
  if (sources.length === 0) return null
  return (
    <section>
      <h2 className="part-head text-xl font-semibold">{t.sourcesOnMoodle}</h2>
      <ul className="briefs">
        {sources.map((s) => {
          const kind = t.sourceKinds[sourceKind(s.source_id)]
          const what = s.role === 'brief' ? `${t.sourceRoles.brief} · ${kind}` : `${kind} · ${t.sourceRoles.supporting}`
          return (
            <li key={s.source_id}>
              <a href={s.url} target="_blank" rel="noreferrer" aria-label={`${s.title} (${what})`} className="brief-link">
                <span className="min-w-0 flex-1">
                  <span className="block leading-snug font-semibold break-words">{s.title}</span>
                  <span className="block text-[0.875rem] text-soft">{what}</span>
                </span>
                <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0 text-soft" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M7 17 17 7M9 7h8v8" />
                </svg>
              </a>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Quiet on purpose: a correction, not the thing to do here. Undo comes in the note. */
function NotAProject({ project }: { project: Project }) {
  const t = useText()
  const { feed, hideProject } = useApp()
  const navigate = useNavigate()
  const { state } = useLocation() as { state: { list?: string } | null }
  if (!feed?.capabilities.hide || !project.id) return null
  const id = project.id
  return (
    <p>
      <button
        type="button"
        className="button plain small"
        onClick={() => {
          hideProject(id, project.title)
          void navigate(state?.list?.startsWith('/projects') ? state.list : '/projects', { viewTransition: true })
        }}
      >
        {t.notAProject}
      </button>
    </p>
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
