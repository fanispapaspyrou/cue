import type { StaleInfo } from './model'
import { useText } from './text'
import { formatAgo, formatDateTime, parseIso } from './time'

interface StaleBannerProps {
  stale: StaleInfo
  generatedAt: string
  offlineSavedAt: number | null
  nowMs: number
}

export function StaleBanner({ stale, generatedAt, offlineSavedAt, nowMs }: StaleBannerProps) {
  const t = useText()
  if (!offlineSavedAt && !stale.stale) return null

  const genMs = parseIso(generatedAt)
  const messages: string[] = []
  if (offlineSavedAt !== null) {
    messages.push(t.offlineBanner(formatDateTime(offlineSavedAt, t.locale)))
  }
  if (stale.over24h) {
    messages.push(genMs !== null ? t.staleOver24h(formatAgo(genMs, nowMs, t.locale)) : t.staleUnknownTime)
  }
  if (stale.sourceProblem === 'partial') {
    messages.push(t.stalePartial)
  } else if (stale.sourceProblem === 'failed') {
    messages.push(t.staleFailed)
  }

  return (
    <div role="status" className="page-gutter pt-4">
      <div className="flex items-start gap-3 rounded-lg border border-warn-border bg-warn-bg px-4 py-3 text-warn-ink">
        <svg viewBox="0 0 24 24" aria-hidden="true" className="mt-0.5 size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 9v4M12 17h.01" />
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
        </svg>
        <div className="min-w-0 space-y-1 text-base">
          <p className="font-semibold">{t.staleTitle}</p>
          {messages.map((msg) => (
            <p key={msg}>{msg}</p>
          ))}
        </div>
      </div>
    </div>
  )
}
