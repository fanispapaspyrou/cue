import { Link } from 'react-router'
import { courseName, type CourseSummary } from './feed'
import { useApp } from './state'
import { useText } from './text'

/** Compact course selector pills. All courses start selected; hiding one persists on this device. */
export function CourseFilter() {
  const t = useText()
  const { feed, isCourseVisible, toggleCourse, showAllCourses } = useApp()
  const courses = feed?.courses ?? []
  if (courses.length <= 1) return null
  const visibleCount = courses.filter((c) => isCourseVisible(c.id)).length
  const anyHidden = visibleCount < courses.length
  return (
    <section aria-label={t.myCourses} className="course-filter">
      <div className="course-filter-head">
        <span className="text-[0.9375rem] font-semibold text-soft">{t.myCourses}</span>
        {anyHidden && (
          <button type="button" className="link text-[0.9375rem] text-soft" onClick={showAllCourses}>
            {t.showAllCourses}
          </button>
        )}
      </div>
      <div className="course-chips" role="group" aria-label={t.myCourses}>
        {courses.map((course) => {
          const active = isCourseVisible(course.id)
          const label = courseName(course.fullname, t.locale)
          return (
            <button
              key={course.id}
              type="button"
              aria-pressed={active}
              className="course-chip"
              title={course.fullname}
              onClick={() => toggleCourse(course.id)}
            >
              <span aria-hidden="true" className={`course-dot ${course.activeProjects > 0 ? 'has-work' : ''}`} />
              <span>{label}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

/** Quiet reminder shown on Home or Changes when the student has hidden one or more courses. */
export function CourseFilterBanner() {
  const t = useText()
  const { feed, isCourseVisible, showAllCourses } = useApp()
  const courses = feed?.courses ?? []
  if (courses.length === 0) return null
  const shown = courses.filter((c) => isCourseVisible(c.id)).length
  if (shown === courses.length) return null
  return (
    <p className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.9375rem] text-soft">
      <span>{t.coursesHidden(shown, courses.length)}</span>
      <Link to="/projects" viewTransition className="link">
        {t.editCourses}
      </Link>
      <button type="button" className="link" onClick={showAllCourses}>
        {t.showAllCourses}
      </button>
    </p>
  )
}

/** Courses checked on Moodle that have no hand-in project, shown so coverage is transparent. */
export function NoProjectCourses({ courses }: { courses: CourseSummary[] }) {
  const t = useText()
  if (courses.length === 0) return null
  return (
    <section className="no-project-section" aria-label={t.noProjectCourses}>
      <h2 className="text-lg font-semibold text-soft">{t.noProjectCourses}</h2>
      <ul className="no-project-list">
        {courses.map((c) => (
          <li key={c.id} className="no-project-row">
            <span className="font-semibold">{courseName(c.fullname, t.locale)}</span>
            <span className="text-[0.9375rem] text-soft">{t.noProjectCourseNote}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
