import type { ReactNode } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { addMonths, byDay, type Entry, monthKey, monthStart, undated, weeksOf } from './calendar'
import { sections, warning } from './feed'
import { Incomplete, NotReady, Page } from './parts'
import { useApp } from './state'
import { type Text, useText } from './text'
import { DAY, formatWall } from './time'

const dayId = (day: number) => `d-${new Date(day).toISOString().slice(0, 10)}`

/** One month with everything in it. Wide screens read it in the grid. Narrow ones get the days as
 *  dots, and the same things as a list underneath. */
export function CalendarPage() {
  const t = useText()
  const { feed, now } = useApp()
  const [params] = useSearchParams()
  const { state } = useLocation() as { state: { going?: 'back' | 'on' } | null }
  const month = monthStart(params.get('month'), now)
  const thisMonth = monthStart(null, now)
  const next = addMonths(month, 1)
  const today = Math.floor(now / DAY) * DAY
  const days = byDay(feed?.items ?? [])
  const loose = undated(feed?.items ?? [], now)
  // What is already behind you this month stays in the grid, but does not open the list.
  const listed = [...days.keys()]
    .filter((d) => d >= (month === thisMonth ? today : month) && d < next)
    .toSorted((a, b) => a - b)
  const name = formatWall(month, t.locale, { month: 'long', year: 'numeric' })

  return (
    <Page title={t.calendar}>
      <div className="mb-6 flex flex-wrap items-baseline gap-x-6 gap-y-2">
        <h1 className="display font-semibold">{name}</h1>
        <nav aria-label={t.calendar} className="flex gap-x-5">
          <Month to={addMonths(month, -1)} from={month}>{t.previous}</Month>
          <Month to={next} from={month}>{t.next}</Month>
          {month !== thisMonth && <Month to={thisMonth} from={month}>{t.today}</Month>}
        </nav>
      </div>
      {!feed && <NotReady />}
      <table key={month} data-going={state?.going} className="month w-full table-fixed border-collapse">
        <caption className="sr-only">{name}</caption>
        <thead>
          <tr>
            {weeksOf(month)[0]!.map((d) => (
              <th key={d} scope="col" className="pb-2 text-center text-[0.9375rem] font-normal text-soft lg:text-left">
                {formatWall(d, t.locale, { weekday: 'short' })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeksOf(month).map((week) => (
            <tr key={week[0]}>
              {week.map((d) => (
                <td key={d} className="day h-12 p-0 align-top lg:h-28 lg:pr-2 lg:pb-3">
                  {d >= month && d < next && (
                    <Day day={d} today={today} entries={days.get(d) ?? []} listed={listed.includes(d)} />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-8 space-y-8 lg:hidden">
        {listed.map((d) => (
          <section key={d} id={dayId(d)} className="scroll-mt-20">
            <h2 className="mb-2 text-xl">
              {d === today ? t.today : formatWall(d, t.locale, { weekday: 'long', day: 'numeric', month: 'long' })}
            </h2>
            <Entries entries={days.get(d)!} />
          </section>
        ))}
      </div>
      {feed?.connected && feed.incomplete.length === 0 && feed.problems.length === 0 && listed.length === 0 && <p className="mt-8 text-soft lg:hidden">{t.freeMonth}</p>}
      {loose.length > 0 && (
        <section className="mt-12 max-w-2xl">
          <h2 className="mb-2 text-xl">{t.noDate}</h2>
          <ul className="space-y-1.5">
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

function Month({ to, from, children }: { to: number; from: number; children: ReactNode }) {
  return (
    <Link
      to={`/calendar?month=${monthKey(to)}`}
      state={{ going: to < from ? 'back' : 'on' }}
      preventScrollReset
      className="link py-1">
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
      className={`inline-flex size-8 items-center justify-center rounded-full ${day === today ? 'today font-semibold lg:-ml-2' : `lg:justify-start ${day < today ? 'text-soft' : ''}`}`}
    >
      {new Date(day).getUTCDate()}
    </span>
  )
  const dots = (
    <span aria-hidden="true" className="flex h-2 justify-center gap-0.5">
      {entries.slice(0, 4).map((e) => (
        <span key={`${e.item.id} ${String(e.at?.ms)}`} className="size-2 rounded-full bg-accent" />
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
      <div className="hidden lg:block">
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
      className="entry block rounded-md px-3 py-2 leading-snug lg:px-2 lg:py-1.5 lg:text-sm"
    >
      <span className="block font-semibold hyphens-auto break-words">{item.title}</span>
      <span className="block text-soft">{children}</span>
      {flag && <span className="mt-0.5 block font-semibold">{flag}</span>}
    </Link>
  )
}
