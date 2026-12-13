import { ArrowLeft, Check, Copy } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { aiBrief } from './ai'
import { type Course, type Deliverable, safeMoodleHref, type ViewModel } from './model'
import { say } from './note'
import { hrefAll, hrefCourse, type Tab } from './route'
import { useText } from './text'
import { formatAgo, parseIso } from './time'
import { AnnouncementCard, Cards, DeadlineCard, DeadlineLine, MoodleButton, PageTitle } from './ui'
import type { FeedItem } from './types'

const STEP = 24
const DAY_MS = 24 * 60 * 60 * 1000

/** Posted within a day of now, either side, so a slow clock or a wrong offset still counts. */
function isFresh(item: FeedItem, nowMs: number) {
  const ms = parseIso(item.published)
  return ms !== null && Math.abs(nowMs - ms) < DAY_MS
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mb-12">
      <h2 id={id} className="section-title">
        {title}
      </h2>
      {children}
    </section>
  )
}

/** Deadlines, split into what is ahead and what has passed. `course` names each card's course. */
function DeadlineList({ items, course }: { items: Deliverable[]; course?: (d: Deliverable) => string }) {
  const t = useText()
  const ahead = items.filter((d) => !d.overdue)
  const passed = items.filter((d) => d.overdue)
  if (items.length === 0) return <p className="text-soft">{t.noDeadlines}</p>
  return (
    <>
      <Section id="ahead" title={t.ahead}>
        {ahead.length > 0 ? (
          <Cards>
            {ahead.map((d) => (
              <DeadlineCard key={d.item.id} d={d} course={course?.(d)} />
            ))}
          </Cards>
        ) : (
          <p className="text-soft">{t.noDeadlines}</p>
        )}
      </Section>
      {passed.length > 0 && (
        <Section id="passed" title={t.passed}>
          <Cards>
            {passed.map((d) => (
              <DeadlineCard key={d.item.id} d={d} course={course?.(d)} />
            ))}
          </Cards>
        </Section>
      )}
    </>
  )
}

function AnnouncementList({ items, nowMs, course }: { items: FeedItem[]; nowMs: number; course?: (i: FeedItem) => string }) {
  const t = useText()
  const [shown, setShown] = useState(STEP)
  // Only the newest recent one stays lit.
  const freshIndex = items.findIndex((item) => isFresh(item, nowMs))
  if (items.length === 0) return <p className="text-soft">{t.noAnnouncements}</p>
  return (
    <>
      <Cards>
        {items.slice(0, shown).map((item, i) => (
          <AnnouncementCard key={item.id} item={item} nowMs={nowMs} course={course?.(item)} fresh={i === freshIndex} />
        ))}
      </Cards>
      {items.length > shown && (
        <button type="button" className="btn btn-secondary mt-6" onClick={() => setShown((n) => n + STEP)}>
          {t.showMore}
        </button>
      )}
    </>
  )
}

/** Every course together: all deadlines, or all announcements. */
export function AllPage({ vm, tab, nowMs }: { vm: ViewModel; tab: Tab; nowMs: number }) {
  const t = useText()
  const courseOf = (item: FeedItem) => vm.find(item.id)!.course.shortName
  return tab === 'deadlines' ? (
    <>
      <PageTitle title={t.deadlines} sub={t.weekSummary(vm.dueThisWeek)} />
      <DeadlineList items={vm.deliverables} course={(d) => courseOf(d.item)} />
    </>
  ) : (
    <>
      <PageTitle title={t.announcements} />
      <AnnouncementList items={vm.announcements} nowMs={nowMs} course={courseOf} />
    </>
  )
}

/** One course: its deadlines or its announcements, one tab at a time. */
export function CoursePage({ course, tab, nowMs }: { course: Course; tab: Tab; nowMs: number }) {
  const t = useText()
  const tabs = [
    { id: 'deadlines' as const, label: t.deadlines, count: course.projects.length },
    { id: 'announcements' as const, label: t.announcements, count: course.announcements.length },
  ]
  return (
    <>
      <PageTitle title={course.primaryName} sub={course.secondaryName} />
      <nav aria-label={course.primaryName} className="tabs">
        {tabs.map((x) => (
          <a key={x.id} href={hrefCourse(course.id, x.id)} aria-current={tab === x.id ? 'page' : undefined}>
            {x.label} <span className="tab-count">{x.count}</span>
          </a>
        ))}
      </nav>
      {tab === 'deadlines' ? <DeadlineList items={course.projects} /> : <AnnouncementList items={course.announcements} nowMs={nowMs} />}
    </>
  )
}

function CopyForAi({ text }: { text: string }) {
  const t = useText()
  const [done, setDone] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setDone(true)
      say(t.copied)
      setTimeout(() => setDone(false), 2500)
    } catch {
      say(t.copyFailed)
    }
  }
  return (
    <button type="button" className="btn btn-secondary" onClick={() => void copy()}>
      {done ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
      {t.copyForAi}
    </button>
  )
}

/** A link to an item or course that is no longer in the feed. */
export function NotFound() {
  const t = useText()
  return (
    <section className="reading">
      <a href={hrefAll()} className="back">
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t.deadlines}
      </a>
      <h1 className="page-title mb-3">{t.notFoundTitle}</h1>
      <p className="text-soft">{t.notFoundBody}</p>
    </section>
  )
}

/** One item: when it is due, what it is, what to do, and the two ways out (Moodle, your AI). */
export function ItemPage({ vm, itemId, nowMs }: { vm: ViewModel; itemId: string; nowMs: number }) {
  const t = useText()
  const found = vm.find(itemId)
  if (!found) return <NotFound />
  const { item, course, deliverable: d } = found
  const ev = item.deadline_evidence
  const details = item.details
  const h = t.detailsHeadings
  const publishedMs = parseIso(item.published)
  const tab: Tab = d ? 'deadlines' : 'announcements'

  return (
    <article className="reading">
      <a href={hrefCourse(course.id, tab)} className="back" aria-label={t.back(course.shortName)}>
        <ArrowLeft aria-hidden="true" className="size-4" />
        {course.shortName}
      </a>
      <h1 className="page-title mb-3">{item.title}</h1>

      {d ? (
        <p>
          <DeadlineLine d={d} big />
        </p>
      ) : (
        publishedMs !== null && <p className="text-soft">{formatAgo(publishedMs, nowMs, t.locale)}</p>
      )}

      {d?.inferred && (
        <div className="side-note mt-4 border-unsure">
          <p className="font-semibold text-unsure">{t.unconfirmed}</p>
          <p>{t.unconfirmedWhy(ev?.page ?? null)}</p>
          {ev?.quote && <blockquote className="mt-1 italic">“{ev.quote}”</blockquote>}
        </div>
      )}

      <p className="lead mt-6">{item.summary_el}</p>

      <div className="mt-6 flex flex-wrap gap-3">
        <MoodleButton href={safeMoodleHref(item.link)} label={t.openInMoodle} />
        <CopyForAi text={aiBrief(item, course, t)} />
      </div>
      <p className="mt-2 text-soft">{t.copyHint}</p>

      {details && (
        <div className="mt-10 grid gap-8">
          {details.goal && (
            <section>
              <h2 className="section-title">{h.goal}</h2>
              <p>{details.goal}</p>
            </section>
          )}
          {!!details.deliverables?.length && (
            <section>
              <h2 className="section-title">{h.deliverables}</h2>
              <ul className="bullets">
                {details.deliverables.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </section>
          )}
          {!!details.requirements?.length && (
            <section>
              <h2 className="section-title">{h.requirements}</h2>
              <ul className="bullets">
                {details.requirements.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </section>
          )}
          {(details.submission || details.grading || details.team) && (
            <dl className="facts">
              {details.submission && (
                <div>
                  <dt>{h.submission}</dt>
                  <dd>{details.submission}</dd>
                </div>
              )}
              {details.grading && (
                <div>
                  <dt>{h.grading}</dt>
                  <dd>{details.grading}</dd>
                </div>
              )}
              {details.team && (
                <div>
                  <dt>{h.team}</dt>
                  <dd>{details.team}</dd>
                </div>
              )}
            </dl>
          )}
        </div>
      )}

      {item.attachments.length > 0 && (
        <section className="mt-10">
          <h2 className="section-title">{h.files}</h2>
          <ul className="bullets">
            {item.attachments.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}
