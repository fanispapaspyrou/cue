import { type ActionItem, safeMoodleHref, splitCourseName } from './model'
import { useText } from './text'
import { formatAgo, formatDateTime, formatTile, parseIso } from './time'
import type { FeedItem } from './types'

interface ActionListProps {
  items: ActionItem[]
  counts: { deadlines: number; projects: number; courses: number }
  generatedAt: string
  stale: boolean
  nowMs: number
}

function countdownLabel(item: ActionItem, t: ReturnType<typeof useText>): string {
  if (item.daysLeft === null) return item.item.kind === 'project' ? t.noFixedDate : t.actionNeeded
  if (item.daysLeft === 0) return item.overdue ? t.passedToday : t.dueToday
  if (item.daysLeft === 1) return t.dueTomorrow
  if (item.daysLeft > 1) return t.dueInDays(item.daysLeft)
  return t.passedDaysAgo(Math.abs(item.daysLeft))
}

export function EvidenceCallout({ item }: { item: FeedItem }) {
  const t = useText()
  if (item.deadline_origin !== 'inferred_text' && item.deadline_origin !== 'inferred_pdf') return null
  const ev = item.deadline_evidence
  return (
    <div className="evidence-box">
      <div className="flex flex-wrap items-center gap-2">
        <span className="pill pill-unconfirmed">{t.unconfirmedBadge}</span>
        {ev?.page !== null && ev?.page !== undefined && (
          <span className="tabular text-[0.8125rem] font-semibold">{t.evidencePage(ev.page)}</span>
        )}
      </div>
      {ev?.quote && (
        <blockquote className="mt-1.5 border-l-2 border-warn-border pl-3 text-[0.9375rem] italic">
          “{ev.quote}”
        </blockquote>
      )}
      <p className="mt-1 text-[0.8125rem] opacity-90">{t.unconfirmedHint}</p>
    </div>
  )
}

export function ActionList({ items, counts, generatedAt, stale, nowMs }: ActionListProps) {
  const t = useText()
  const genMs = parseIso(generatedAt)

  return (
    <section aria-labelledby="needs-action-heading" className="page-gutter pt-8 pb-10 sm:pt-11 sm:pb-14">
      <div className="flex flex-col gap-4 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <h1 id="needs-action-heading" className="display-heading text-ink">
            {t.needsActionHeading}
          </h1>
          <p className="max-w-[54ch] text-soft">{t.needsActionSub}</p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.9375rem] text-soft tabular">
          <span>{t.statDeadlines(counts.deadlines)}</span>
          <span aria-hidden="true">·</span>
          <span>{t.statProjects(counts.projects)}</span>
          <span aria-hidden="true">·</span>
          <span>{t.statCourses(counts.courses)}</span>
          {genMs !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span
                title={t.updatedExact(formatDateTime(genMs, t.locale))}
                className="inline-flex items-center gap-1.5"
              >
                <span
                  aria-hidden="true"
                  className={`inline-block size-2 rounded-full ${stale ? 'bg-warn-border' : 'bg-accent'}`}
                />
                {t.updatedAgo(formatAgo(genMs, nowMs, t.locale))}
              </span>
            </>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-lg border border-line bg-raised px-5 py-6 text-soft">
          {t.nothingUrgent}
        </div>
      ) : (
        <ol className="divide-y divide-line border-y border-line">
          {items.map((entry, idx) => {
            const { item } = entry
            const course = splitCourseName(item.course.name)
            const summary = t.lang === 'el' ? item.summary_el : item.summary_en
            const tile = entry.deadlineMs !== null ? formatTile(entry.deadlineMs, t.locale) : null
            const tileClass = entry.imminent
              ? 'date-tile date-tile-imminent'
              : tile
                ? 'date-tile'
                : 'date-tile date-tile-muted'

            return (
              <li
                key={item.id}
                className="action-row -mx-3 rounded-lg px-3 py-5"
                style={{ transitionDelay: `${Math.min(idx * 35, 140)}ms` }}
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-5">
                  <div className="flex items-start gap-4 sm:contents">
                    <div className={tileClass} aria-hidden="true">
                      {tile ? (
                        <>
                          <span className="date-tile-month">{tile.month}</span>
                          <span className="date-tile-day">{tile.day}</span>
                        </>
                      ) : (
                        <>
                          <svg viewBox="0 0 24 24" className="mb-0.5 size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                            {item.kind === 'project' ? (
                              <path d="M6 3.5h8.5L19 8v12.5H6ZM14 3.5V8.5h5" />
                            ) : (
                              <path d="M12 6v6l4 2M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z" />
                            )}
                          </svg>
                          <span className="text-[0.8125rem] font-semibold uppercase tracking-wider">
                            {item.kind === 'project' ? (t.lang === 'el' ? 'ΕΡΓ' : 'PRJ') : 'NEW'}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                        <span className="text-[0.9375rem] font-medium text-soft">{course.primary}</span>
                        <span aria-hidden="true" className="text-line">•</span>
                        <span className={`tabular text-[0.9375rem] font-semibold ${entry.imminent ? 'text-ink' : 'text-soft'}`}>
                          {countdownLabel(entry, t)}
                          {tile && tile.time !== '00:00' ? ` · ${tile.time}` : ''}
                        </span>
                        {entry.deadlineMs !== null && item.deadline && (
                          <time dateTime={item.deadline} className="sr-only">
                            {formatDateTime(entry.deadlineMs, t.locale)}
                          </time>
                        )}
                        {item.kind === 'project' && (
                          <span className={`pill ${item.action_required ? 'pill-required' : 'pill-optional'}`}>
                            {item.action_required ? t.required : t.optional}
                          </span>
                        )}
                        {item.kind === 'deadline' && (
                          <span className="pill pill-required">{t.kindLabel.deadline}</span>
                        )}
                        {item.kind === 'announcement' && (
                          <span className="pill pill-optional">{t.actionNeeded}</span>
                        )}
                      </div>

                      <h2 className="text-[1.1875rem] font-semibold leading-snug text-ink">
                        {item.title}
                      </h2>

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
                  </div>

                  <div className="shrink-0 sm:pt-0.5">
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
      )}
    </section>
  )
}
