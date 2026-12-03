import { agenda } from './agenda'
import { CourseFilter, NoProjectCourses } from './courses'
import { Heading, Incomplete, Nothing, NotReady, Page } from './parts'
import { Group, Rows } from './rows'
import { useApp } from './state'
import { useText } from './text'

export function ProjectsPage() {
  const t = useText()
  const { feed, now, isCourseVisible, showAllCourses } = useApp()
  const items = (feed?.items ?? []).filter((i) => i.section === 'projects' && isCourseVisible(i.course.course.id))
  const stretches = agenda(items, now, t)
  const over = items.filter((i) => i.over)
  const visibleCourses = (feed?.courses ?? []).filter((c) => isCourseVisible(c.id))
  const allCoursesHidden = (feed?.courses.length ?? 0) > 0 && visibleCourses.length === 0
  const noProjectCourses = visibleCourses.filter((c) => c.totalProjects === 0 && !c.incomplete)

  return (
    <Page title={t.projects}>
      <Heading>{t.projects}</Heading>
      {!feed && <NotReady />}
      {feed && <CourseFilter />}
      {allCoursesHidden ? (
        <div className="py-10">
          <p className="text-xl font-semibold">{t.allCoursesHidden}</p>
          <button type="button" className="button plain mt-4" onClick={showAllCourses}>
            {t.showAllCourses}
          </button>
        </div>
      ) : (
        <>
          {feed && stretches.length === 0 && noProjectCourses.length === 0 && <Nothing section="projects" />}
          {stretches.map((s) => (
            <Group key={s.key} name={s.name}>
              <Rows items={s.items} />
            </Group>
          ))}
          <NoProjectCourses courses={noProjectCourses} />
          <Incomplete section="projects" />
          {over.length > 0 && (
            <details className="mt-14">
              <summary className="link inline-block cursor-pointer text-soft">{t.past(over.length)}</summary>
              <div className="pt-4">
                <Rows items={over} />
              </div>
            </details>
          )}
        </>
      )}
    </Page>
  )
}
