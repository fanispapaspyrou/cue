import { useState } from 'react'
import { EvidenceCallout } from './action-list'
import { type CourseGroup, safeMoodleHref } from './model'
import { useText } from './text'
import { formatDateTime, formatShortDate, parseIso } from './time'
import type { ItemKind } from './types'

type KindFilter = 'all' | 'deliverables' | 'announcements'

interface CourseListProps {
  courses: CourseGroup[]
}

const INITIAL_PER_COURSE = 5

function matchesKind(kind: ItemKind, filter: KindFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'deliverables') return kind === 'project' || kind === 'deadline'
  return kind === 'announcement'
}

export function CourseList({ courses }: CourseListProps) {
  const t = useText()
  const [selectedCourse, setSelectedCourse] = useState<number | null>(null)
  const [kindFilter, setKindFilter] = useState<KindFilter>('all')
  const [expandedCourses, setExpandedCourses] = useState<Record<number, boolean>>({})

  const visibleCourses = courses
    .filter((c) => selectedCourse === null || c.id === selectedCourse)
    .map((c) => ({ ...c, filteredItems: c.items.filter((i) => matchesKind(i.kind, kindFilter)) }))
    .filter((c) => c.filteredItems.length > 0)

  const toggleExpand = (id: number) =>
    setExpandedCourses((prev) => ({ ...prev, [id]: !prev[id] }))

  return (
    <section aria-labelledby="by-course-heading" className="page-gutter border-t border-line py-10 sm:py-14">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <h2 id="by-course-heading" className="section-heading text-ink">
          {t.byCourseHeading}
        </h2>

        <div role="group" aria-label={t.filterByType} className="flex flex-wrap gap-2">
          {(['all', 'deliverables', 'announcements'] as const).map((k) => {
            const label =
              k === 'all' ? t.filterAll : k === 'deliverables' ? t.filterDeliverables : t.filterAnnouncements
            return (
              <button
                key={k}
                type="button"
                className="chip"
                aria-pressed={kindFilter === k}
                onClick={() => setKindFilter(k)}
              >
                {label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="lg:grid lg:grid-cols-[16.5rem_minmax(0,1fr)] lg:items-start lg:gap-12">
        {/* Course filter rail: horizontal scroll on mobile, sticky vertical rail on desktop */}
        <nav aria-label={t.allCourses} className="mb-8 lg:sticky lg:top-24 lg:mb-0">
          <div className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
            <button
              type="button"
              className="chip lg:justify-between"
              aria-pressed={selectedCourse === null}
              onClick={() => setSelectedCourse(null)}
            >
              <span>{t.allCourses}</span>
              <span className="tabular text-[0.8125rem] opacity-75">
                {courses.reduce((sum, c) => sum + c.items.length, 0)}
              </span>
            </button>
            {courses.map((course) => (
              <button
                key={course.id}
                type="button"
                className="chip lg:w-full lg:justify-between lg:text-left"
                aria-pressed={selectedCourse === course.id}
                onClick={() => setSelectedCourse(selectedCourse === course.id ? null : course.id)}
              >
                <span className="truncate">{course.primaryName}</span>
                <span className="tabular shrink-0 text-[0.8125rem] opacity-75">{course.items.length}</span>
              </button>
            ))}
          </div>
        </nav>

        {/* Course groups */}
        <div className="space-y-12">
          {visibleCourses.length === 0 ? (
            <p className="rounded-lg border border-line bg-raised px-5 py-6 text-soft">{t.noMatchingItems}</p>
          ) : (
            visibleCourses.map((course) => {
              const showAll = selectedCourse !== null || Boolean(expandedCourses[course.id])
              const shown = showAll ? course.filteredItems : course.filteredItems.slice(0, INITIAL_PER_COURSE)
              const remaining = course.filteredItems.length - shown.length

              return (
                <article key={course.id} aria-labelledby={`course-${course.id}`} className="space-y-3">
                  <header className="flex flex-wrap items-baseline justify-between gap-2 pb-1">
                    <div>
                      <h3 id={`course-${course.id}`} className="section-heading text-ink">
                        {course.primaryName}
                      </h3>
                      {course.secondaryName && (
                        <p className="text-base text-soft">{course.secondaryName}</p>
                      )}
                    </div>
                    <span className="tabular text-[0.9375rem] text-soft">
                      {course.filteredItems.length}
                    </span>
                  </header>

                  <ol className="divide-y divide-line border-t border-line">
                    {shown.map((item) => {
                      const pubMs = parseIso(item.published)
                      const deadlineMs = parseIso(item.deadline)
                      const summary = t.lang === 'el' ? item.summary_el : item.summary_en
                      return (
                        <li key={item.id} className="py-4">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-5">
                            <time
                              dateTime={item.published}
                              className="tabular shrink-0 text-[0.9375rem] text-soft sm:w-20 sm:pt-0.5"
                            >
                              {pubMs !== null ? formatShortDate(pubMs, t.locale) : ''}
                            </time>

                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="pill pill-kind">{t.kindLabel[item.kind]}</span>
                                {item.kind === 'project' && (
                                  <span className={`pill ${item.action_required ? 'pill-required' : 'pill-optional'}`}>
                                    {item.action_required ? t.required : t.optional}
                                  </span>
                                )}
                                {deadlineMs !== null && item.deadline && (
                                  <time dateTime={item.deadline} className="tabular text-[0.9375rem] font-medium text-ink">
                                    {t.deadlinePrefix}: {formatDateTime(deadlineMs, t.locale)}
                                  </time>
                                )}
                              </div>

                              <h4 className="font-semibold leading-snug text-ink">{item.title}</h4>
                              <p className="max-w-[60ch] text-soft">{summary}</p>

                              <EvidenceCallout item={item} />

                              {item.attachments.length > 0 && (
                                <ul aria-label={t.attachments} className="flex flex-wrap gap-2 pt-1">
                                  {item.attachments.map((file) => (
                                    <li key={file} className="attachment-chip">
                                      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                                      </svg>
                                      <span className="truncate">{file}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>

                            <div className="shrink-0">
                              <a
                                href={safeMoodleHref(item.link)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="moodle-link"
                                aria-label={`${t.openMoodle}: ${item.title}`}
                              >
                                <span>{t.openMoodle}</span>
                                <span aria-hidden="true" className="moodle-arrow">↗</span>
                              </a>
                            </div>
                          </div>
                        </li>
                      )
                    })}
                  </ol>

                  {selectedCourse === null && course.filteredItems.length > INITIAL_PER_COURSE && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => toggleExpand(course.id)}
                        className="chip"
                      >
                        {showAll ? t.showLess : t.showMore(remaining)}
                      </button>
                    </div>
                  )}
                </article>
              )
            })
          )}
        </div>
      </div>
    </section>
  )
}
