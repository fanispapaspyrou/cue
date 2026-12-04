import { useEffect, useState } from 'react'
import { agenda } from './agenda'
import { CourseFilter, NoProjectCourses } from './courses'
import { courseName } from './feed'
import { fetchHidden } from './load'
import { Heading, Incomplete, Nothing, NotReady, Page } from './parts'
import { Group, Rows } from './rows'
import { useApp } from './state'
import { useText } from './text'
import type { HiddenProject } from './types'

export function ProjectsPage() {
  const t = useText()
  const { feed, now, isCourseVisible, showAllCourses, hiddenRevision } = useApp()
  const items = (feed?.items ?? []).filter((i) => i.section === 'projects' && isCourseVisible(i.course.course.id))
  const stretches = agenda(items, now, t)
  const over = items.filter((i) => i.over)
  const visibleCourses = (feed?.courses ?? []).filter((c) => isCourseVisible(c.id))
  const allCoursesHidden = (feed?.courses.length ?? 0) > 0 && visibleCourses.length === 0
  const noProjectCourses = visibleCourses.filter((c) => c.totalProjects === 0 && !c.incomplete)
  // Here, not in the list: it is read again (a new one) after every change, and should stay open.
  const [hiddenOpen, setHiddenOpen] = useState(false)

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
      {/* Read again after every hide and unhide. */}
      {feed?.capabilities.hide && <HiddenProjects key={hiddenRevision} open={hiddenOpen} onToggle={setHiddenOpen} />}
    </Page>
  )
}

/** What the student marked "Not a project", to take back later. Only local cue can hide. */
function HiddenProjects({ open, onToggle }: { open: boolean; onToggle: (open: boolean) => void }) {
  const t = useText()
  const { unhideProject } = useApp()
  const [hidden, setHidden] = useState<HiddenProject[]>([])
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    fetchHidden().then(
      (list) => current && setHidden(list),
      () => {},
    )
    return () => {
      current = false
    }
  }, [])

  if (hidden.length === 0) return null
  return (
    <details className="mt-14" open={open} onToggle={(e) => onToggle(e.currentTarget.open)}>
      <summary className="link inline-block cursor-pointer text-soft">{t.hiddenByYou(hidden.length)}</summary>
      <ul className="briefs max-w-[40rem] pt-3">
        {hidden.map((h) => (
          <li key={h.id} className="flex items-center gap-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block leading-snug font-semibold break-words">{h.title ?? h.id}</span>
              <span className="block text-[0.9375rem] text-soft">{h.course ? courseName(h.course.fullname, t.locale) : t.notOnMoodleAnyMore}</span>
            </span>
            <button
              type="button"
              className="button plain small"
              disabled={busy === h.id}
              onClick={() => {
                setBusy(h.id)
                void unhideProject(h.id).finally(() => setBusy(null))
              }}
            >
              {t.showAgain}
            </button>
          </li>
        ))}
      </ul>
    </details>
  )
}
