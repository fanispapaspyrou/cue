import type { ReactNode } from 'react'
import { Link, useLocation, useViewTransitionState } from 'react-router'
import { isSoon } from './agenda'
import { courseName, type Item, nextLabel, timeLeft, warning } from './feed'
import { NewMark } from './parts'
import { useApp } from './state'
import { useText } from './text'
import { dayAndTime, formatWall, type Moment } from './time'

/** On the way to or from its own page, an item's title and date move instead of disappearing.
 *  Use it once per item on a page: two elements with one name cancel the whole transition. */
export function useMoving(item: Item): (part: 'title' | 'when') => { viewTransitionName: string } | undefined {
  const moving = useViewTransitionState(`/${item.section}/${item.id}`)
  return (part) => (moving ? { viewTransitionName: `item-${part}` } : undefined)
}

/** A page of a wall calendar: the one thing you look for in every list. Ciel when it is close.
 *  When a project has no fixed date yet, shows a calm calendar glyph instead of a broken "?". */
export function Tile({ at, soon = false, over = false, style }: { at: Moment | null; soon?: boolean; over?: boolean; style?: React.CSSProperties }) {
  const t = useText()
  return (
    <span className={`tile ${!at ? 'tile-none' : soon ? 'tile-soon' : ''} ${over ? 'text-soft' : ''}`} style={style}>
      {at ? (
        <>
          <span className="tile-day">{new Date(at.ms).getUTCDate()}</span>{' '}
          <span className="tile-month">{formatWall(at.ms, t.locale, { month: 'short' })}</span>
        </>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="5.5" width="16" height="14.5" rx="2" />
          <path d="M4 10h16M8.5 3.5v3.5M15.5 3.5v3.5M9.5 15h5" />
        </svg>
      )}
    </span>
  )
}

/** A name on the left and its rows on the right. Every list in cue is made of these. */
export function Group({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <section className="group-of-rows">
      <h2 className="group-name">{name}</h2>
      <div className="min-w-0">{children}</div>
    </section>
  )
}

export function Rows({ items, details = false }: { items: Item[]; details?: boolean }) {
  return (
    <ul className="rows">
      {items.map((item) => (
        <ItemRow key={item.id} item={item} details={details} />
      ))}
    </ul>
  )
}

/** Date, what it is, what happens then, how long is left: always in that order, always in line. */
function ItemRow({ item, details }: { item: Item; details: boolean }) {
  const t = useText()
  const { now, isNew } = useApp()
  const moving = useMoving(item)
  const { pathname, search } = useLocation()
  const what = item.over ? null : nextLabel(item, t)
  const flag = !item.over && item.deadline && warning(item.deadline, t)
  const at = item.next ? dayAndTime(item.next, t.locale) : item.deadline?.due_text || item.deadline?.due || t.noDate
  const summary = item.section === 'events' ? item.event.summary : item.section === 'hackathons' ? item.hackathon.summary : ''
  const obligation = item.section === 'projects' && item.project.obligation && item.project.obligation !== 'unclear' ? item.project.obligation : null
  const kind = item.section === 'projects' ? t.projectKinds[item.project.kind] : ''
  return (
    <li className="row">
      <Tile at={item.next} soon={isSoon(item, now)} over={item.over} style={moving('when')} />
      <div className="row-what">
        <h3 className="row-title" style={moving('title')}>
          <Link to={`/${item.section}/${item.id}`} viewTransition state={{ list: pathname + search }} className="cover">
            {item.title}
          </Link>
        </h3>
        {details && summary && <p className="row-summary">{summary}</p>}
        <p className="row-facts">
          {isNew(item) && <NewMark />}
          {item.section === 'projects' ? (
            <>
              {obligation && <span className={`pill pill-${obligation}`}>{t.obligation[obligation]}</span>}
              {kind && <span className="text-ink">{kind}</span>}
              <span>{courseName(item.context, t.locale)}</span>
            </>
          ) : (
            <>
              <span className="text-ink">{item.section === 'events' ? t.event : t.hackathon}</span>
              {item.context && <span>{item.context}</span>}
              {details && item.section === 'events' && item.event.price && <span>{item.event.price}</span>}
              {details && item.section === 'hackathons' && item.hackathon.prize && <span>{item.hackathon.prize}</span>}
            </>
          )}
        </p>
      </div>
      <p className="row-when">
        {what && <span className="row-next">{what}</span>}
        <span className="inline-block text-soft">{at}</span>{' '}
        {flag && <span className="flag">{flag}</span>}
      </p>
      <p className="row-left">{timeLeft(item, now, t)}</p>
    </li>
  )
}
