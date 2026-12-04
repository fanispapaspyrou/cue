import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { agenda } from './agenda'
import { byDay, dayId, monthKey } from './calendar'
import { WeekChanges } from './changes'
import { CourseFilterBanner } from './courses'
import { courseName, type Item } from './feed'
import { isOpportunity } from './opportunities'
import { Heading, Incomplete, Nothing, NotReady, Page } from './parts'
import { Rows } from './rows'
import { useApp } from './state'
import { useText } from './text'
import { DAY, formatWall } from './time'

/** The first five, and whatever just came out. Things that run for months lead the full list, but here
 *  they take two places at most, or they would hide what is next. */
function nextUp(items: Item[], isNew: (item: Item) => boolean): Item[] {
  const first = new Set([...items.filter((i) => i.on).slice(0, 2), ...items.filter((i) => !i.on)].slice(0, 5))
  return items.filter((i) => first.has(i) || isNew(i))
}

/** Calm semester overview: two-week strip only when dated items exist, concise project rows,
 *  meaningful changes only, and balanced layout that breathes when Opportunities is empty. */
export function Home() {
  const t = useText()
  const { feed, now, isNew, isCourseVisible, showAllCourses } = useApp()
  const inOrder = (items: Item[]) => agenda(items, now, t).flatMap((s) => s.items)
  const visibleItems = (feed?.items ?? []).filter((i) => i.section !== 'projects' || isCourseVisible(i.course.course.id))
  const projects = inOrder(visibleItems.filter((i) => i.section === 'projects'))
  const opportunities = inOrder(visibleItems.filter(isOpportunity))
  const visibleCourses = (feed?.courses ?? []).filter((c) => isCourseVisible(c.id))
  const allCoursesHidden = (feed?.courses.length ?? 0) > 0 && visibleCourses.length === 0
  const noProjectCourses = visibleCourses.filter((c) => c.totalProjects === 0 && !c.incomplete)

  const today = Math.floor(now / DAY) * DAY
  const days = byDay(visibleItems)
  const hasFortnightEntries = Array.from({ length: 14 }, (_, i) => today + i * DAY).some((day) => (days.get(day)?.length ?? 0) > 0)
  const hasOpportunities = opportunities.length > 0 || (feed?.problems.some((p) => p === 'events' || p === 'hackathons') ?? false)

  return (
    <Page title="">
      <Heading>{formatWall(now, t.locale, { weekday: 'long', day: 'numeric', month: 'long' })}</Heading>
      {feed ? (
        <>
          <CourseFilterBanner />
          {hasFortnightEntries && <Fortnight items={visibleItems} />}
          <div className={hasOpportunities ? 'grid gap-x-16 gap-y-14 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]' : 'max-w-3xl space-y-14'}>
            <div className="space-y-14">
              <Part name={t.projects} to="/projects" all={t.seeAll.projects} count={projects.length}>
                {allCoursesHidden ? (
                  <p className="mt-4 text-soft">
                    {t.allCoursesHidden}{' '}
                    <button type="button" className="link" onClick={showAllCourses}>
                      {t.showAllCourses}
                    </button>
                  </p>
                ) : projects.length > 0 ? (
                  <Rows items={nextUp(projects, isNew)} compact />
                ) : (
                  <Nothing section="projects" />
                )}
                {noProjectCourses.length > 0 && (
                  <p className="mt-4 text-base text-soft">
                    {t.noProjectInline(noProjectCourses.map((c) => courseName(c.fullname, t.locale)).join(', '))}
                  </p>
                )}
                <Incomplete section="projects" />
              </Part>
              <WeekChanges />
            </div>
            <Part name={t.opportunities} to="/opportunities" all={t.seeAll.opportunities} count={opportunities.length}>
              {opportunities.length > 0 ? <Rows items={nextUp(opportunities, isNew)} compact /> : <Nothing section="opportunities" />}
              <Incomplete section="events" />
              <Incomplete section="hackathons" />
            </Part>
          </div>
        </>
      ) : (
        <NotReady />
      )}
    </Page>
  )
}

function Part({ name, to, all, count, children }: { name: string; to: string; all: string; count: number; children: ReactNode }) {
  return (
    <section>
      <div className="part-head">
        <h2 className="text-xl font-semibold">{name}</h2>
        <Link to={to} viewTransition className="link text-[0.9375rem] text-soft">
          {all}
          {count > 0 && ` (${count})`}
        </Link>
      </div>
      {children}
    </section>
  )
}

/** The next fourteen days. A filled mark is a deadline, an outlined one is an event or a hackathon. */
function Fortnight({ items }: { items: Item[] }) {
  const t = useText()
  const { now } = useApp()
  const today = Math.floor(now / DAY) * DAY
  const days = byDay(items)
  return (
    <section aria-label={t.nextTwoWeeks} className="mb-12 sm:mb-14">
      <ol className="fortnight">
        {Array.from({ length: 14 }, (_, i) => today + i * DAY).map((day) => {
          const entries = days.get(day) ?? []
          const deadlines = entries.filter((e) => e.deadline).length
          const inside = (
            <>
              <span className="text-[0.8125rem] text-soft">{formatWall(day, t.locale, { weekday: 'short' })}</span>
              <span className={`fortnight-number ${day === today ? 'today' : ''}`}>{new Date(day).getUTCDate()}</span>
              <span aria-hidden="true" className="marks">
                {entries.toSorted((a, b) => Number(!a.deadline) - Number(!b.deadline)).slice(0, 4).map((e, n) => (
                  // oxlint-disable-next-line react/no-array-index-key -- plain marks, all alike
                  <span key={n} className={e.deadline ? 'mark' : 'mark mark-open'} />
                ))}
              </span>
            </>
          )
          const name = formatWall(day, t.locale, { weekday: 'long', day: 'numeric', month: 'long' })
          return (
            <li key={day} aria-current={day === today ? 'date' : undefined}>
              {entries.length > 0 ? (
                <Link
                  to={`/calendar?month=${monthKey(day)}#${dayId(day)}`}
                  viewTransition
                  aria-label={`${name}: ${[deadlines && t.deadlineCount(deadlines), entries.length > deadlines && t.otherCount(entries.length - deadlines)].filter(Boolean).join(', ')}`}
                >
                  {inside}
                </Link>
              ) : (
                <div>{inside}</div>
              )}
            </li>
          )
        })}
      </ol>
      <Legend />
    </section>
  )
}

export function Legend({ className = '' }: { className?: string }) {
  const t = useText()
  return (
    <p aria-hidden="true" className={`mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[0.875rem] text-soft ${className}`}>
      <span className="flex items-center gap-2">
        <span className="mark" /> {t.deadline}
      </span>
      <span className="flex items-center gap-2">
        <span className="mark mark-open" /> {t.eventOrHackathon}
      </span>
    </p>
  )
}
