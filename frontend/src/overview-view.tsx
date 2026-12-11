import { type DeliverableEntry, safeMoodleHref, splitCourseName } from './model'
import { useText } from './text'
import { formatDateTime, formatShortDate, formatTile, parseIso } from './time'
import type { FeedItem } from './types'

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
        <blockquote className="mt-1.5 border-l-2 border-warn-border pl-3 text-base italic">
          “{ev.quote}”
        </blockquote>
      )}
      <p className="mt-1 text-base opacity-90">{t.unconfirmedHint}</p>
    </div>
  )
}

export function AttachmentList({ files }: { files: string[] }) {
  const t = useText()
  if (files.length === 0) return null
  return (
    <ul aria-label={t.attachments} className="flex flex-wrap gap-2 pt-1">
      {files.map((file) => (
        <li key={file} className="attachment-chip">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
          </svg>
          <span className="truncate">{file}</span>
        </li>
      ))}
    </ul>
  )
}

function countdownLabel(entry: DeliverableEntry, t: ReturnType<typeof useText>): string {
  if (entry.daysLeft === null) return t.noFixedDate
  if (entry.daysLeft === 0) return entry.overdue ? t.passedToday : t.dueToday
  if (entry.daysLeft === 1) return t.dueTomorrow
  if (entry.daysLeft > 1) return t.dueInDays(entry.daysLeft)
  return t.passedDaysAgo(Math.abs(entry.daysLeft))
}

interface DeliverableRowProps {
  entry: DeliverableEntry
  showCourse?: boolean
  onSelectCourse?: (courseId: number) => void
}

export function DeliverableRow({ entry, showCourse = true, onSelectCourse }: DeliverableRowProps) {
  const t = useText()
  const { item } = entry
  const course = splitCourseName(item.course.name)
  const summary = t.lang === 'el' ? item.summary_el : item.summary_en
  const tile = entry.deadlineMs !== null ? formatTile(entry.deadlineMs, t.locale) : null
  const badgeClass = entry.imminent
    ? 'date-badge date-badge-imminent'
    : tile
      ? 'date-badge'
      : 'date-badge date-badge-muted'

  return (
    <li className="feed-row -mx-3 rounded-md px-3 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
        <div className="flex items-start gap-3.5 sm:contents">
          <div className={badgeClass} aria-hidden="true">
            {tile ? (
              <>
                <span className="text-xs font-semibold uppercase tracking-wider leading-tight">{tile.month}</span>
                <span className="text-lg font-bold leading-tight">{tile.day}</span>
              </>
            ) : (
              <>
                <svg viewBox="0 0 24 24" className="mb-0.5 size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 3.5h8.5L19 8v12.5H6ZM14 3.5V8.5h5" />
                </svg>
                <span className="text-xs font-semibold uppercase tracking-wider">
                  {t.lang === 'el' ? 'ΕΡΓ' : 'PRJ'}
                </span>
              </>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              {showCourse && onSelectCourse && (
                <button type="button" onClick={() => onSelectCourse(item.course.id)} className="course-tag">
                  {course.primary}
                </button>
              )}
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
              {item.kind === 'deadline' && <span className="pill pill-required">{t.kindLabel.deadline}</span>}
            </div>

            <h3 className="text-lg font-semibold leading-snug text-ink">{item.title}</h3>
            <p className="max-w-[64ch] text-base text-soft">{summary}</p>
            <EvidenceCallout item={item} />
            <AttachmentList files={item.attachments} />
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
}

interface OverviewViewProps {
  deliverables: DeliverableEntry[]
  latestAnnouncements: FeedItem[]
  onSelectCourse: (courseId: number) => void
}

export function OverviewView({ deliverables, latestAnnouncements, onSelectCourse }: OverviewViewProps) {
  const t = useText()

  return (
    <div className="space-y-10">
      <header className="space-y-2 border-b border-line pb-5">
        <h1 className="view-heading text-ink">{t.overviewHeading}</h1>
        <p className="max-w-[62ch] text-base text-soft">{t.overviewSub}</p>
      </header>

      <section aria-labelledby="deliverables-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="deliverables-heading" className="eyebrow">
            {t.deliverablesHeading}
          </h2>
          <span className="tabular text-sm font-medium text-soft">{deliverables.length}</span>
        </div>

        {deliverables.length === 0 ? (
          <p className="rounded-md border border-line bg-sidebar px-4 py-5 text-base text-soft">{t.noDeliverables}</p>
        ) : (
          <ol className="divide-y divide-line border-y border-line">
            {deliverables.map((entry) => (
              <DeliverableRow key={entry.item.id} entry={entry} showCourse onSelectCourse={onSelectCourse} />
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="latest-announcements-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="latest-announcements-heading" className="eyebrow">
            {t.latestAnnouncementsHeading}
          </h2>
          <span className="tabular text-sm font-medium text-soft">{latestAnnouncements.length}</span>
        </div>

        {latestAnnouncements.length === 0 ? (
          <p className="rounded-md border border-line bg-sidebar px-4 py-5 text-base text-soft">{t.noAnnouncements}</p>
        ) : (
          <ol className="divide-y divide-line border-y border-line">
            {latestAnnouncements.map((item) => {
              const pubMs = parseIso(item.published)
              const course = splitCourseName(item.course.name)
              const summary = t.lang === 'el' ? item.summary_el : item.summary_en
              return (
                <li key={item.id} className="feed-row -mx-3 rounded-md px-3 py-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
                    <time dateTime={item.published} className="tabular shrink-0 text-[0.9375rem] text-soft sm:w-18 sm:pt-1">
                      {pubMs !== null ? formatShortDate(pubMs, t.locale) : ''}
                    </time>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <button type="button" onClick={() => onSelectCourse(item.course.id)} className="course-tag">
                          {course.primary}
                        </button>
                        {item.action_required && <span className="pill pill-optional">{t.actionNeeded}</span>}
                      </div>

                      <h3 className="text-lg font-semibold leading-snug text-ink">{item.title}</h3>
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
        )}
      </section>
    </div>
  )
}
