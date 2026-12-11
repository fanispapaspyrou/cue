import { useState } from 'react'
import { type CourseGroup, safeMoodleHref } from './model'
import { AttachmentList, DeliverableRow } from './overview-view'
import { useText } from './text'
import { formatShortDate, parseIso } from './time'

type Filter = 'all' | 'deliverables' | 'announcements'

interface CourseViewProps {
  course: CourseGroup
}

export function CourseView({ course }: CourseViewProps) {
  const t = useText()
  const [filter, setFilter] = useState<Filter>('all')

  const showDeliverables = (filter === 'all' || filter === 'deliverables') && course.deliverables.length > 0
  const showAnnouncements = (filter === 'all' || filter === 'announcements') && course.announcements.length > 0

  return (
    <div className="space-y-8">
      <header className="space-y-4 border-b border-line pb-5">
        <div className="space-y-1">
          <h1 className="view-heading text-ink">{course.primaryName}</h1>
          {course.secondaryName && <p className="text-base text-soft">{course.secondaryName}</p>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="tabular flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.9375rem] text-soft">
            <span>{t.statDeliverables(course.deliverables.length)}</span>
            <span aria-hidden="true">·</span>
            <span>{t.statAnnouncements(course.announcements.length)}</span>
          </div>

          <div role="group" aria-label={t.courseFilterLabel} className="flex flex-wrap gap-1.5">
            {(['all', 'deliverables', 'announcements'] as const).map((f) => {
              const label = f === 'all' ? t.filterAll : f === 'deliverables' ? t.filterDeliverables : t.filterAnnouncements
              return (
                <button key={f} type="button" className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {label}
                </button>
              )
            })}
          </div>
        </div>
      </header>

      {!showDeliverables && !showAnnouncements ? (
        <p className="rounded-md border border-line bg-sidebar px-4 py-5 text-base text-soft">{t.noMatchingItems}</p>
      ) : (
        <div className="space-y-10">
          {showDeliverables && (
            <section aria-labelledby="course-deliverables-heading" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 id="course-deliverables-heading" className="eyebrow">
                  {t.deliverablesHeading}
                </h2>
                <span className="tabular text-sm font-medium text-soft">{course.deliverables.length}</span>
              </div>
              <ol className="divide-y divide-line border-y border-line">
                {course.deliverables.map((entry) => (
                  <DeliverableRow key={entry.item.id} entry={entry} showCourse={false} />
                ))}
              </ol>
            </section>
          )}

          {showAnnouncements && (
            <section aria-labelledby="course-announcements-heading" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 id="course-announcements-heading" className="eyebrow">
                  {t.filterAnnouncements}
                </h2>
                <span className="tabular text-sm font-medium text-soft">{course.announcements.length}</span>
              </div>
              <ol className="divide-y divide-line border-y border-line">
                {course.announcements.map((item) => {
                  const pubMs = parseIso(item.published)
                  const summary = t.lang === 'el' ? item.summary_el : item.summary_en
                  return (
                    <li key={item.id} className="feed-row -mx-3 rounded-md px-3 py-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
                        <time dateTime={item.published} className="tabular shrink-0 text-[0.9375rem] text-soft sm:w-18 sm:pt-0.5">
                          {pubMs !== null ? formatShortDate(pubMs, t.locale) : ''}
                        </time>

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-lg font-semibold leading-snug text-ink">{item.title}</h3>
                            {item.action_required && <span className="pill pill-optional">{t.actionNeeded}</span>}
                          </div>
                          <p className="max-w-[64ch] text-base text-soft">{summary}</p>
                          <AttachmentList files={item.attachments} />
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
            </section>
          )}
        </div>
      )}
    </div>
  )
}
