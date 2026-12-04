import type { ReactNode } from 'react'
import { Link, useLocation, useViewTransitionState } from 'react-router'
import { isSoon } from './agenda'
import { courseName, type Item, nextLabel, timeLeft, warning } from './feed'
import { workMode } from './markdown'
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
 *  Without a fixed date it stays an empty page: the words beside it say when. */
export function Tile({ at, soon = false, over = false, style }: { at: Moment | null; soon?: boolean; over?: boolean; style?: React.CSSProperties }) {
  const t = useText()
  return (
    <span className={`tile ${!at ? 'tile-none' : soon ? 'tile-soon' : ''} ${over ? 'text-soft' : ''}`} style={style}>
      {at ? (
        <>
          <span className="tile-day">{new Date(at.ms).getUTCDate()}</span>{' '}
          <span className="tile-month">{formatWall(at.ms, t.locale, { month: 'short' })}</span>
        </>
      ) : null}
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

export function Rows({ items, details = false, compact = false }: { items: Item[]; details?: boolean; compact?: boolean }) {
  // Keep vertical alignment across a compact list: only show tiles when at least one row has a date.
  const showTile = !compact || items.some((i) => i.next !== null)
  return (
    <ul className="rows">
      {items.map((item) => (
        <ItemRow key={item.id} item={item} details={details} compact={compact} showTile={showTile} />
      ))}
    </ul>
  )
}

/** Date, what it is, what happens then, how long is left: always in that order, always in line.
 *  `compact` (used on Home) trims verbose undated phrasing down to two calm, scannable lines while
 *  preserving milestone names and unsure-date warnings whenever a date is shown. */
function ItemRow({ item, details, compact, showTile }: { item: Item; details: boolean; compact: boolean; showTile: boolean }) {
  const t = useText()
  const { now, isNew } = useApp()
  const moving = useMoving(item)
  const { pathname, search } = useLocation()
  const hasDate = item.next !== null
  const what = item.over || !hasDate ? null : nextLabel(item, t)
  // Only flag "may change" on rows that actually show a date (or changed/unverified status),
  // avoiding repetitive boxes on every undated exam-period project.
  const rawFlag = !item.over && item.deadline ? warning(item.deadline, t) : ''
  const flag = hasDate || item.deadline?.status === 'changed' ? rawFlag : ''
  // The teacher's own words when there are any: "the day of the exam" says more than a date cue made up.
  const at = item.deadline?.due_text.trim() || (hasDate ? dayAndTime(item.next!, t.locale) : item.deadline?.due || t.noDate)
  const left = timeLeft(item, now, t)
  const summary = item.section === 'events' ? item.event.summary : item.section === 'hackathons' ? item.hackathon.summary : ''
  const obligation = item.section === 'projects' && item.project.obligation && item.project.obligation !== 'unclear' ? item.project.obligation : null
  const kind = item.section === 'projects' ? t.workMode[workMode(item.project)] : ''

  if (compact) {
    return (
      <li className={`row-compact ${showTile ? '' : 'row-compact-plain'}`}>
        {showTile && <Tile at={item.next} soon={isSoon(item, now)} over={item.over} style={moving('when')} />}
        <div className="row-compact-main">
          <h3 className="row-title" style={moving('title')}>
            <Link to={`/${item.section}/${item.id}`} viewTransition state={{ list: pathname + search }} className="cover">
              {item.title}
            </Link>
          </h3>
          <p className="row-facts">
            {isNew(item) && <NewMark />}
            {item.section === 'projects' ? (
              <>
                {obligation && <span className={`pill pill-${obligation}`}>{t.obligation[obligation]}</span>}
                <span>{courseName(item.context, t.locale)}</span>
              </>
            ) : (
              <>
                <span className="text-ink">{item.section === 'events' ? t.event : t.hackathon}</span>
                {item.context && <span>{item.context}</span>}
              </>
            )}
          </p>
        </div>
        <p className="row-compact-when">
          {what && <span className="row-compact-what">{what}</span>}
          <span className={left ? 'font-semibold whitespace-nowrap' : 'text-soft whitespace-nowrap'}>{left || t.noDate}</span>
          {flag && <span className="flag">{flag}</span>}
        </p>
      </li>
    )
  }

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
        <span className="row-at text-soft">{at}</span>{' '}
        {flag && <span className="flag">{flag}</span>}
      </p>
      <p className="row-left">{left}</p>
    </li>
  )
}
