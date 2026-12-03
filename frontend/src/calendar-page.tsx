import { type ReactNode, useEffect } from 'react'
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router'
import { addMonths, byDay, dayId, type Entry, monthKey, monthStart, undated, weeksOf } from './calendar'
import { CourseFilterBanner } from './courses'
import { sections, warning } from './feed'
import { Legend } from './home'
import { Heading, Incomplete, NotReady, Page } from './parts'
import { useApp } from './state'
import { type Text, useText } from './text'
import { DAY, formatWall } from './time'

/** One month with everything in it. Wide screens read it in the grid. Narrow ones get the days as
 *  dots, and the same things as a list underneath. */
export function CalendarPage() {
  const t = useText()
  const { feed, now, isCourseVisible } = useApp()
  const [params] = useSearchParams()
  const { state, hash } = useLocation() as { state: { going?: 'back' | 'on' } | null; hash: string }
  const arrived = useNavigationType() !== 'POP'
  useEffect(() => {
    // A day's link leads to the list, which wide screens do not show: there, start at the top.
    const day = hash && document.getElementById(hash.slice(1))
    if (arrived && day && day.getClientRects().length === 0) window.scrollTo(0, 0)
  }, [arrived, hash])
  const month = monthStart(params.get('month'), now)
  const thisMonth = monthStart(null, now)
  const next = addMonths(month, 1)
  const today = Math.floor(now / DAY) * DAY
  const visibleItems = (feed?.items ?? []).filter((i) => i.section !== 'projects' || isCourseVisible(i.course.course.id))
  const days = byDay(visibleItems)
  const loose = undated(visibleItems, now)
  // What is already behind you this month stays in the grid, but does not open the list.
  const listed = [...days.keys()]
    .filter((d) => d >= (month === thisMonth ? today : month) && d < next)
    .toSorted((a, b) => a - b)
  const name = formatWall(month, t.locale, { month: 'long', year: 'numeric' })

  return (
    <Page title={t.calendar}>
      <Heading
        beside={
          <nav aria-label={t.calendar} className="flex items-center gap-2">
            {month !== thisMonth && <Month to={thisMonth} from={month}>{t.today}</Month>}
            <Month to={addMonths(month, -1)} from={month} name={t.previous}><Arrow d="M14.5 5.5 8 12l6.5 6.5" /></Month>
            <Month to={next} from={month} name={t.next}><Arrow d="M9.5 5.5 16 12l-6.5 6.5" /></Month>
          </nav>
        }
      >
        {name}
      </Heading>
      {!feed && <NotReady />}
      {feed && <CourseFilterBanner />}
      <table key={month} data-going={state?.going} className="month w-full table-fixed border-separate border-spacing-0">
        <caption className="sr-only">{name}</caption>
        <thead>
          <tr>
            {weeksOf(month)[0]!.map((d) => (
              <th key={d} scope="col" className="pb-2 text-center text-[0.9375rem] font-normal text-soft lg:pl-3.5 lg:text-left">
                {formatWall(d, t.locale, { weekday: 'short' })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeksOf(month).map((week) => (
            <tr key={week[0]}>
              {week.map((d) => (
                <td key={d} className="day h-12 p-0 align-top lg:h-32">
                  {d >= month && d < next && (
                    <Day day={d} today={today} entries={days.get(d) ?? []} listed={listed.includes(d)} />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {/* The grid has room to say what each thing is. */}
      <Legend className="lg:hidden" />
      <div className="mt-10 space-y-8 lg:hidden">
        {listed.map((d) => (
          <section key={d} id={dayId(d)} className="scroll-mt-20">
            <h2 className="mb-2 text-lg font-semibold">
              {d === today ? t.today : formatWall(d, t.locale, { weekday: 'long', day: 'numeric', month: 'long' })}
            </h2>
            <Entries entries={days.get(d)!} />
          </section>
        ))}
      </div>
      {feed?.connected && feed.courses.every((c) => !c.incomplete || !isCourseVisible(c.id)) && feed.problems.length === 0 && listed.length === 0 && <p className="mt-8 text-soft lg:hidden">{t.freeMonth}</p>}
      {loose.length > 0 && (
        <section className="mt-12">
          <h2 className="mb-3 text-xl font-semibold">{t.noDate}</h2>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {loose.map(({ item, deadline }) => (
              <li key={`${item.id} ${deadline.what} ${deadline.due_text}`}>
                <Block item={item} flag={warning(deadline, t)}>
                  {[deadline.what, deadline.due_text || deadline.due].filter(Boolean).join(', ')}
                </Block>
              </li>
            ))}
          </ul>
        </section>
      )}
      {feed && !feed.connected && <p className="mt-8 text-soft">{t.notConnected}</p>}
      {sections.map((s) => (
        <Incomplete key={s} section={s} />
      ))}
    </Page>
  )
}

function Arrow({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}

function Month({ to, from, name, children }: { to: number; from: number; name?: string; children: ReactNode }) {
  return (
    <Link
      to={`/calendar?month=${monthKey(to)}`}
      state={{ going: to < from ? 'back' : 'on' }}
      preventScrollReset
      aria-label={name}
      title={name}
      className={`button plain small ${name ? 'square' : ''}`}
    >
      {children}
    </Link>
  )
}

function Day(props: { day: number; today: number; entries: Entry[]; listed: boolean }) {
  const t = useText()
  const [params] = useSearchParams()
  const { day, today, entries } = props
  const number = (
    <span
      aria-current={day === today ? 'date' : undefined}
      className={`inline-flex size-8 items-center justify-center rounded-full ${day === today ? 'today font-semibold' : `lg:w-auto lg:px-2 ${day < today ? 'text-soft' : ''}`}`}
    >
      {new Date(day).getUTCDate()}
    </span>
  )
  const dots = (
    <span aria-hidden="true" className="flex h-2 justify-center gap-0.5">
      {entries.slice(0, 4).map((e) => (
        <span key={`${e.item.id} ${String(e.at?.ms)}`} className={`size-2 rounded-full ${e.deadline ? 'bg-accent' : 'mark-open'}`} />
      ))}
    </span>
  )
  return (
    <>
      <div className="text-center lg:hidden">
        {props.listed ? (
          <Link
            to={{ search: params.toString(), hash: dayId(day) }}
            aria-label={`${formatWall(day, t.locale, { day: 'numeric', month: 'long' })}, ${t.things(entries.length)}`}
            className="block pb-1.5"
          >
            {number}
            {dots}
          </Link>
        ) : (
          <>
            {number}
            {dots}
          </>
        )}
      </div>
      <div className="hidden px-1.5 pt-1 pb-2 lg:block">
        <div className="mb-1">{number}</div>
        <Entries entries={entries} />
      </div>
    </>
  )
}

function Entries({ entries }: { entries: Entry[] }) {
  const t = useText()
  return (
    <ul className="space-y-1.5">
      {entries.map((e) => (
        <li key={`${e.item.id} ${String(e.at?.ms)} ${label(e, t)}`}>
          <Block item={e.item} flag={e.deadline ? warning(e.deadline, t) : ''}>
            {[label(e, t), e.at?.hasTime && formatWall(e.at.ms, t.locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })]
              .filter(Boolean)
              .join(' ')}
          </Block>
        </li>
      ))}
    </ul>
  )
}

/** What happens that day, or at least what kind of thing it is. */
function label(e: Entry, t: Text): string {
  if (typeof e.what === 'string') return e.what
  if (e.what) return t[e.what.key]
  return e.item.section === 'events' ? t.event : t.hackathon
}

function Block({ item, flag, children }: { item: Entry['item']; flag?: string; children: ReactNode }) {
  return (
    <Link
      to={`/${item.section}/${item.id}`}
      viewTransition
      className={`entry ${item.section === 'projects' ? '' : 'entry-open'}`}
    >
      <span className="entry-title">{item.title}</span>
      <span className="block text-soft">{children}</span>
      {flag && <span className="flag mt-1">{flag}</span>}
    </Link>
  )
}
