import { ArrowUpRight, CalendarClock, Megaphone, RotateCw } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import type { Deliverable, StaleInfo } from './model'
import { AnimatedBorder } from '@/components/ui/animated-border'
import { hrefItem } from './route'
import { type Text, useText } from './text'
import { formatAgo, formatDateTime, formatDay, formatTime, parseIso } from './time'
import type { FeedItem } from './types'

export function Logo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" className={className}>
      <path d="M98.3 27.9A50 50 0 1 0 98.3 92.1" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" />
      <circle cx="60" cy="60" r="16" fill="var(--color-accent)" />
    </svg>
  )
}

/** The deadline in words: "αύριο, 23:59", "Παρασκευή 18 Δεκεμβρίου, 23:59", "πριν την εξεταστική",
 *  "δεν αναφέρεται". No day counts. */
export function deadlineValue(d: Deliverable, t: Text, short = false): string {
  if (d.deadlineMs === null) return d.item.deadline_note?.trim() || t.deadline.notMentioned
  if (d.overdue) return t.deadline.passed(formatDay(d.deadlineMs, t.locale, short))
  const day = d.daysLeft === 0 ? t.deadline.today : d.daysLeft === 1 ? t.deadline.tomorrow : formatDay(d.deadlineMs, t.locale, short)
  return `${day}, ${formatTime(d.deadlineMs, t.locale)}`
}

export function DeadlineLine({ d, big = false }: { d: Deliverable; big?: boolean }) {
  const t = useText()
  return (
    <span className={big ? 'due due-big' : 'due'}>
      <CalendarClock aria-hidden="true" className="due-icon" />
      <span>
        <span className="text-soft">{t.deadline.label}: </span>
        <span className={d.urgent ? 'font-semibold text-urgent' : d.overdue ? 'text-soft' : 'font-semibold'}>{deadlineValue(d, t, !big)}</span>
        {d.inferred && <span className="text-unsure"> · {t.unconfirmedShort}</span>}
      </span>
    </span>
  )
}

/** The frame every card shares: an Animated Border whose light runs on hover and focus, or always when
 *  `lit`. The link is named by the parts listed in `labelledBy` (course, title, deadline or age), not the summary. */
function FramedCard({ href, labelledBy, lit = false, done = false, children }: { href: string; labelledBy: string[]; lit?: boolean; done?: boolean; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <li>
      <a href={href} className="ab-host" aria-labelledby={labelledBy.map((part) => `${id}-${part}`).join(' ')}>
        <AnimatedBorder lit={lit}>
          <span className={`card-body ${done ? 'card-done' : ''}`}>{children(id)}</span>
        </AnimatedBorder>
      </a>
    </li>
  )
}

/** A project or deadline: course, title, and when it is due. The whole card opens the item. */
export function DeadlineCard({ d, course }: { d: Deliverable; course?: string }) {
  return (
    <FramedCard href={hrefItem(d.item.id)} labelledBy={course ? ['c', 't', 'd'] : ['t', 'd']} done={d.overdue}>
      {(id) => (
        <>
          {course && (
            <span id={`${id}-c`} className="card-course">
              {course}
            </span>
          )}
          <span id={`${id}-t`} className="card-title">
            {d.item.title}
          </span>
          <span id={`${id}-d`} className="card-foot">
            <DeadlineLine d={d} />
          </span>
        </>
      )}
    </FramedCard>
  )
}

/** An announcement: course, title, the first lines of the summary, and how long ago. `fresh` keeps the
 *  border light running (the newest one, from the last day); otherwise it runs on hover and focus. */
export function AnnouncementCard({ item, course, nowMs, fresh = false }: { item: FeedItem; course?: string; nowMs: number; fresh?: boolean }) {
  const t = useText()
  const ms = parseIso(item.published)
  return (
    <FramedCard href={hrefItem(item.id)} labelledBy={[...(course ? ['c'] : []), 't', ...(ms !== null ? ['d'] : [])]} lit={fresh}>
      {(id) => (
        <>
          {course && (
            <span id={`${id}-c`} className="card-course">
              {course}
            </span>
          )}
          <span id={`${id}-t`} className="card-title">
            {item.title}
          </span>
          <span className="card-peek" aria-hidden="true">
            {item.summary_el}
          </span>
          {ms !== null && (
            <span id={`${id}-d`} className="card-foot due text-soft">
              <Megaphone aria-hidden="true" className="due-icon" />
              {formatAgo(ms, nowMs, t.locale)}
            </span>
          )}
        </>
      )}
    </FramedCard>
  )
}

export function Cards({ children }: { children: ReactNode }) {
  return <ul className="cards">{children}</ul>
}

export function PageTitle({ title, sub }: { title: string; sub?: string | null }) {
  return (
    <header className="mb-8">
      <h1 className="page-title">{title}</h1>
      {sub && <p className="mt-1 text-soft">{sub}</p>}
    </header>
  )
}

export function MoodleButton({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
      <span>{label}</span>
      <ArrowUpRight aria-hidden="true" className="size-4" />
    </a>
  )
}

interface StaleBannerProps {
  stale: StaleInfo
  generatedAt: string
  offlineSavedAt: number | null
  nowMs: number
}

export function StaleBanner({ stale, generatedAt, offlineSavedAt, nowMs }: StaleBannerProps) {
  const t = useText()
  if (offlineSavedAt === null && !stale.stale) return null
  const genMs = parseIso(generatedAt)
  const messages: string[] = []
  if (offlineSavedAt !== null) messages.push(t.offlineBanner(formatDateTime(offlineSavedAt, t.locale)))
  if (stale.over24h) messages.push(genMs !== null ? t.staleOver24h(formatAgo(genMs, nowMs, t.locale)) : t.staleUnknownTime)
  if (stale.sourceProblem === 'partial') messages.push(t.stalePartial)
  else if (stale.sourceProblem === 'failed') messages.push(t.staleFailed)
  return (
    <div role="status" className="side-note mb-8 border-unsure">
      <p className="font-semibold text-unsure">{t.staleTitle}</p>
      {messages.map((m) => (
        <p key={m}>{m}</p>
      ))}
    </div>
  )
}

export function LoadingState() {
  const t = useText()
  return (
    <section aria-label={t.loadingLabel} aria-busy="true">
      <div className="skeleton mb-10 h-10 w-48" />
      <div className="skeleton mb-4 h-6 w-36" />
      {[1, 2, 3, 4].map((n) => (
        <div key={n} className="flex items-center gap-4 py-4">
          <div className="skeleton h-5 w-20" />
          <div className="skeleton h-5 flex-1" />
        </div>
      ))}
    </section>
  )
}

export function EmptyState() {
  const t = useText()
  return (
    <section className="max-w-[40ch]">
      <h1 className="page-title mb-3">{t.emptyTitle}</h1>
      <p className="mb-6 text-soft">{t.emptyBody}</p>
      <MoodleButton href="https://edu.dmst.aueb.gr/" label={t.openInMoodle} />
    </section>
  )
}

export function ErrorState({ onRetry }: { onRetry: () => void }) {
  const t = useText()
  return (
    <section role="alert" className="max-w-[40ch]">
      <h1 className="page-title mb-3">{t.errorTitle}</h1>
      <p className="mb-6 text-soft">{t.errorBody}</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={onRetry} className="btn btn-primary">
          <RotateCw aria-hidden="true" className="size-4" />
          {t.retry}
        </button>
        <MoodleButton href="https://edu.dmst.aueb.gr/" label={t.openInMoodle} />
      </div>
    </section>
  )
}
