import { type ReactNode, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { describe } from './change'
import { CourseFilterBanner } from './courses'
import { type Item, projectOf, thisWeek } from './feed'
import { webUrl } from './markdown'
import { Heading, NewMark, NotReady, Page } from './parts'
import { Group } from './rows'
import { useApp } from './state'
import { useText } from './text'
import { ago, athensWall, formatWall } from './time'
import type { ChangeEvent } from './types'

/** Says so when the data may be old: the hourly check failed, or stopped running. */
export function Freshness({ className }: { className: string }) {
  const t = useText()
  const { feed, date } = useApp()
  const f = feed?.freshness
  if (!f || (!f.old && !f.failedAt)) return null
  const line = f.failedAt
    ? t.checkFailed(ago(f.failedAt, date, t.locale))
    : f.checkedAt
      ? t.checkOld(ago(f.checkedAt, date, t.locale))
      : t.neverChecked
  return (
    <p role="status" className={`notice ${className}`}>
      {line}
    </p>
  )
}

/** "Moodle checked 12 minutes ago", for the footer. */
export function CheckedAt() {
  const t = useText()
  const { feed, date } = useApp()
  const at = feed?.freshness?.checkedAt
  return at ? <p>{t.checkedAgo(ago(at, date, t.locale))}</p> : null
}

/** What kind of change, what exactly, and where it is from. When it was found is on the right. */
function Line({ change, project, fresh, to, children }: { change: ChangeEvent; project?: Item; fresh: boolean; to?: string; children?: ReactNode }) {
  const t = useText()
  const { label, detail } = describe(change, t, project?.title)
  const words = (
    <>
      <span className="change-label">{label}</span> <span className="block">{detail}</span>
    </>
  )
  return (
    <li className="change">
      {to ? (
        <Link to={to} viewTransition className="cover block">
          {words}
        </Link>
      ) : (
        words
      )}
      <p className="change-found">
        {fresh && <NewMark />}
        <span>{formatWall(athensWall(new Date(change.detected)), t.locale, { day: 'numeric', month: 'short' })}</span>
      </p>
      <p className="change-more">
        {children}
        {!to && webUrl(change.source.url) && (
          <a href={change.source.url} target="_blank" rel="noreferrer" className="link whitespace-nowrap">
            {t.openOriginal}
          </a>
        )}
      </p>
    </li>
  )
}

/** On a project's page: everything that changed about it this month. Seen once the page is open. */
export function ProjectChanges({ item }: { item: Item }) {
  const t = useText()
  const { feed, isNewChange, markOpened } = useApp()
  const changes = feed?.changes.filter((c) => c.project_id === item.id) ?? []
  // "New" stays on screen for this visit, and is gone the next time.
  const [fresh] = useState(() => new Set(changes.filter(isNewChange).map((c) => c.id)))
  useEffect(() => {
    for (const id of fresh) markOpened(id)
  }, [fresh, markOpened])
  if (changes.length === 0) return null
  return (
    <section>
      <div className="part-head">
        <h2 className="text-xl font-semibold">{t.changes}</h2>
        <Link to="/changes" viewTransition className="link text-[0.9375rem] text-soft">
          {t.allChanges}
        </Link>
      </div>
      <ul className="rows">
        {changes.map((c) => (
          <Line key={c.id} change={c} project={item} fresh={fresh.has(c.id)} />
        ))}
      </ul>
    </section>
  )
}

/** On home: what changed about your courses this week — project changes first, plus recent Moodle updates. */
export function WeekChanges() {
  const t = useText()
  const { feed, date, isNewChange, isCourseVisible } = useApp()
  if (!feed) return null
  const week = thisWeek(feed.changes, date).filter((c) => isCourseVisible(c.course.id))
  const inProjects = week
    .filter((c) => c.category === 'project')
    .map((c) => ({ c, project: projectOf(c, feed.items) }))
  const rawUpdates = week.filter((c) => c.category !== 'project')
  const shownProjects = inProjects.slice(0, 3)
  const rawSlots = Math.max(0, 3 - shownProjects.length)
  const shownRaw = rawUpdates.slice(0, rawSlots)
  const moreRaw = rawUpdates.length - shownRaw.length
  if (week.length === 0) return null
  return (
    <section>
      <div className="part-head">
        <h2 className="text-xl font-semibold">{t.changedThisWeek}</h2>
        <Link to="/changes" viewTransition className="link text-[0.9375rem] text-soft">
          {t.allChanges}
        </Link>
      </div>
      {(shownProjects.length > 0 || shownRaw.length > 0) && (
        <ul className="rows">
          {shownProjects.map(({ c, project }) => (
            <Line
              key={c.id}
              change={c}
              project={project}
              fresh={isNewChange(c)}
              to={project ? `/projects/${project.id}` : undefined}
            >
              {project ? project.title : <span>{c.course.shortname}</span>}
            </Line>
          ))}
          {shownRaw.map((c) => (
            <Line key={c.id} change={c} fresh={isNewChange(c)}>
              <span>{c.course.shortname}</span>
            </Line>
          ))}
        </ul>
      )}
      {moreRaw > 0 && (
        <p className="mt-2 text-[0.9375rem] text-soft">
          {shownRaw.length > 0 ? t.moreMoodleUpdates(moreRaw) : t.moodleUpdates(moreRaw)}
        </p>
      )}
    </section>
  )
}

/** Every change this month: project changes first, then Moodle's own, course by course. */
export function ChangesPage() {
  const t = useText()
  const { feed, hiddenCourses, isCourseVisible } = useApp()
  const visibleChanges = feed ? feed.changes.filter((c) => isCourseVisible(c.course.id)) : []
  const filterKey = hiddenCourses.toSorted((a, b) => a - b).join(',')
  return (
    <Page title={t.changes}>
      <Heading>{t.changes}</Heading>
      {feed && <CourseFilterBanner />}
      {/* Mounted per filter state so newly revealed changes get "New" marks and are marked opened. */}
      {feed ? <AllChanges key={filterKey} changes={visibleChanges} items={feed.items} /> : <NotReady />}
    </Page>
  )
}

function AllChanges({ changes, items }: { changes: ChangeEvent[]; items: Item[] }) {
  const t = useText()
  const { isNewChange, markOpened } = useApp()
  const [fresh] = useState(() => new Set(changes.filter(isNewChange).map((c) => c.id)))
  // Moodle's own changes have no page to open, so seeing this list is seeing them.
  const [seenHere] = useState(() => changes.filter((c) => c.category !== 'project' && isNewChange(c)).map((c) => c.id))
  useEffect(() => {
    for (const id of seenHere) markOpened(id)
  }, [seenHere, markOpened])
  const inProjects = changes.filter((c) => c.category === 'project')
  const courses = [...new Set(changes.filter((c) => c.category !== 'project').map((c) => c.course.shortname))]
  if (changes.length === 0) return <p className="text-soft">{t.noChanges}</p>
  return (
    <>
      {inProjects.length > 0 && (
        <Group name={t.inProjects}>
          <ul className="rows">
            {inProjects.map((c) => {
              const project = projectOf(c, items)
              return (
                <Line key={c.id} change={c} project={project} fresh={fresh.has(c.id)}>
                  {project ? (
                    <Link to={`/projects/${project.id}`} viewTransition className="link">
                      {project.title}
                    </Link>
                  ) : (
                    <span>{c.course.shortname}</span>
                  )}
                </Line>
              )
            })}
          </ul>
        </Group>
      )}
      {courses.map((course) => (
        <Group key={course} name={`${t.onMoodle}: ${course}`}>
          <ul className="rows">
            {changes
              .filter((c) => c.category !== 'project' && c.course.shortname === course)
              .map((c) => (
                <Line key={c.id} change={c} fresh={fresh.has(c.id)} />
              ))}
          </ul>
        </Group>
      ))}
    </>
  )
}
