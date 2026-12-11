import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { agenda } from './agenda'
import { WeekChanges } from './changes'
import { CourseFilterBanner } from './courses'
import { courseName, type Item } from './feed'
import { Heading, Incomplete, Nothing, NotReady, Page } from './parts'
import { Rows } from './rows'
import { useApp } from './state'
import { useText } from './text'
import { formatWall } from './time'

/** The first five, and whatever just came out. */
function nextUp(items: Item[], isNew: (item: Item) => boolean): Item[] {
  const first = new Set(items.slice(0, 5))
  return items.filter((i) => first.has(i) || isNew(i))
}

/** Calm semester overview: concise project rows and meaningful changes only. */
export function Home() {
  const t = useText()
  const { feed, now, isNew, isCourseVisible, showAllCourses } = useApp()
  const inOrder = (items: Item[]) => agenda(items, now, t).flatMap((s) => s.items)
  const projects = inOrder((feed?.items ?? []).filter((i) => isCourseVisible(i.course.course.id)))
  const visibleCourses = (feed?.courses ?? []).filter((c) => isCourseVisible(c.id))
  const allCoursesHidden = (feed?.courses.length ?? 0) > 0 && visibleCourses.length === 0
  const noProjectCourses = visibleCourses.filter((c) => c.totalProjects === 0 && !c.incomplete)

  return (
    <Page title="">
      <Heading>{formatWall(now, t.locale, { weekday: 'long', day: 'numeric', month: 'long' })}</Heading>
      {feed ? (
        <>
          <CourseFilterBanner />
          <div className="max-w-3xl space-y-14">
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
                <Nothing />
              )}
              {noProjectCourses.length > 0 && (
                <p className="mt-4 text-base text-soft">
                  {t.noProjectInline(noProjectCourses.map((c) => courseName(c.fullname, t.locale)).join(', '))}
                </p>
              )}
              <Incomplete />
            </Part>
            <WeekChanges />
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
