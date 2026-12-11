import { useText } from './text'

export function LoadingState() {
  const t = useText()
  return (
    <section aria-label={t.loadingLabel} className="space-y-6 py-4">
      <div className="h-8 w-48 rounded bg-raised" />
      <div className="h-5 w-96 max-w-full rounded bg-raised" />
      <div className="divide-y divide-line border-y border-line">
        {[1, 2, 3].map((n) => (
          <div key={n} className="flex items-start gap-4 py-4">
            <div className="size-14 shrink-0 rounded-md bg-raised" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-36 rounded bg-raised" />
              <div className="h-5 w-3/4 rounded bg-raised" />
              <div className="h-4 w-full max-w-[52ch] rounded bg-raised" />
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export function EmptyState() {
  const t = useText()
  return (
    <section className="py-12 sm:py-20">
      <div className="max-w-[48ch] space-y-4">
        <h1 className="view-heading text-ink">{t.emptyTitle}</h1>
        <p className="text-base text-soft">{t.emptyBody}</p>
        <div className="pt-2">
          <a href="https://edu.dmst.aueb.gr/" target="_blank" rel="noopener noreferrer" className="moodle-link">
            <span>edu.dmst.aueb.gr</span>
            <span aria-hidden="true" className="moodle-arrow">↗</span>
          </a>
        </div>
      </div>
    </section>
  )
}

export function ErrorState({ onRetry }: { onRetry: () => void }) {
  const t = useText()
  return (
    <section role="alert" className="py-12 sm:py-20">
      <div className="max-w-[48ch] space-y-4">
        <h1 className="view-heading text-ink">{t.errorTitle}</h1>
        <p className="text-base text-soft">{t.errorBody}</p>
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button type="button" onClick={onRetry} className="btn-primary">
            {t.retry}
          </button>
          <a href="https://edu.dmst.aueb.gr/" target="_blank" rel="noopener noreferrer" className="moodle-link">
            <span>edu.dmst.aueb.gr</span>
            <span aria-hidden="true" className="moodle-arrow">↗</span>
          </a>
        </div>
      </div>
    </section>
  )
}
