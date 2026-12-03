import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { describe } from './change'
import { type Item, projectOf, thisWeek } from './feed'
import { NewMark, NotReady, Page, Row } from './parts'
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
    <p role="status" className={`font-semibold ${className}`}>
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

function Line({ change, project, fresh }: { change: ChangeEvent; project?: Item; fresh: boolean }) {
  const t = useText()
  const { label, detail } = describe(change, t, project?.title)
  return (
    <>
      {fresh && <NewMark />}
      <span className="font-semibold">{label}</span> {detail}
    </>
  )
}

function MoodleLink({ change, onOpen }: { change: ChangeEvent; onOpen?: () => void }) {
  const t = useText()
  if (!/^https?:\/\//.test(change.source.url)) return null
  return (
    <a href={change.source.url} target="_blank" rel="noreferrer" className="link ml-3 whitespace-nowrap text-[0.9375rem]" onClick={onOpen}>
      {t.openOriginal}
    </a>
  )
}

function Found({ change }: { change: ChangeEvent }) {
  const t = useText()
  return <span className="whitespace-nowrap text-soft">{formatWall(athensWall(new Date(change.detected)), t.locale, { day: 'numeric', month: 'short' })}</span>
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
      <Row left={<h2 className="text-xl">{t.changes}</h2>}>
        <ul className="space-y-1">
          {changes.map((c) => (
            <li key={c.id} className="py-2 text-lg">
              <Line change={c} project={item} fresh={fresh.has(c.id)} /> <Found change={c} />
              <MoodleLink change={c} />
            </li>
          ))}
        </ul>
        <p className="mt-3">
          <Link to="/changes" viewTransition className="link text-soft">
            {t.allChanges}
          </Link>
        </p>
      </Row>
    </section>
  )
}

/** On home, under the projects: what changed about them this week, and how much else changed. */
export function WeekChanges() {
  const t = useText()
  const { feed, date, isNewChange } = useApp()
  if (!feed) return null
  const week = thisWeek(feed.changes, date)
  const inProjects = week.flatMap((c) => {
    const project = projectOf(c, feed.items)
    return c.category === 'project' && project ? [{ c, project }] : []
  })
  const others = week.length - inProjects.length
  if (week.length === 0) return null
  return (
    <div className="relative z-10 mt-6">
      <p className="text-soft">{t.changedThisWeek}</p>
      <ul className="mt-2 space-y-2">
        {inProjects.slice(0, 3).map(({ c, project }) => (
          <li key={c.id}>
            <Link to={`/projects/${project.id}`} viewTransition className="link">
              <Line change={c} project={project} fresh={isNewChange(c)} />
            </Link>
            <span className="text-soft"> · {project.title}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2">
        <Link to="/changes" viewTransition className="link text-soft">
          {others > 0 && inProjects.length <= 3 ? t.moodleUpdates(others) : t.allChanges}
        </Link>
      </p>
    </div>
  )
}

/** Every change this month: project changes first, then Moodle's own, course by course. */
export function ChangesPage() {
  const t = useText()
  const { feed } = useApp()
  return (
    <Page title={t.changes}>
      <h1 className="display mb-10 font-semibold">{t.changes}</h1>
      {/* Mounted once the data is here, so what counts as new is read from real data. */}
      {feed ? <AllChanges changes={feed.changes} items={feed.items} /> : <NotReady />}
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
        <section className="mb-14">
          <Row left={<h2 className="text-xl">{t.inProjects}</h2>}>
            <ul className="space-y-3">
              {inProjects.map((c) => {
                const project = projectOf(c, items)
                return (
                  <li key={c.id} className="text-lg">
                    <Line change={c} project={project} fresh={fresh.has(c.id)} /> <Found change={c} />
                    <MoodleLink change={c} />
                    <p className="text-[0.9375rem] text-soft">
                      {project ? (
                        <Link to={`/projects/${project.id}`} viewTransition className="link">
                          {project.title}
                        </Link>
                      ) : (
                        c.course.shortname
                      )}
                    </p>
                  </li>
                )
              })}
            </ul>
          </Row>
        </section>
      )}
      {courses.map((course) => (
        <section key={course} className="mb-12">
          <Row left={<h2 className="text-xl">{`${t.onMoodle}: ${course}`}</h2>}>
            <ul className="space-y-2">
              {changes
                .filter((c) => c.category !== 'project' && c.course.shortname === course)
                .map((c) => (
                  <li key={c.id} className="text-lg">
                    <Line change={c} fresh={fresh.has(c.id)} /> <Found change={c} />
                    <MoodleLink change={c} />
                  </li>
                ))}
            </ul>
          </Row>
        </section>
      ))}
    </>
  )
}
