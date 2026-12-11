import { askToInstall, installWay, useInstalled } from './install'
import type { CourseGroup } from './model'
import { say } from './note'
import { type Lang, useText } from './text'
import { useDark } from './theme'
import { formatAgo, formatDateTime, parseIso } from './time'

export type ActiveView = 'overview' | number

export function Logo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" className={`logo ${className}`}>
      <path pathLength={1} d="M98.3 27.9A50 50 0 1 0 98.3 92.1" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" />
      <circle cx="60" cy="60" r="16" fill="var(--accent)" />
    </svg>
  )
}

interface UtilityControlsProps {
  lang: Lang
  onLangChange: (lang: Lang) => void
}

export function UtilityControls({ lang, onLangChange }: UtilityControlsProps) {
  const t = useText()
  const [dark, toggleDark] = useDark()
  const installed = useInstalled()

  const handleInstall = () => {
    if (!askToInstall()) say(t.installHow[installWay()])
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <div role="group" aria-label={t.languageToggle} className="lang-switch">
        <button type="button" className="lang-opt" aria-pressed={lang === 'el'} onClick={() => onLangChange('el')}>
          EL
        </button>
        <button type="button" className="lang-opt" aria-pressed={lang === 'en'} onClick={() => onLangChange('en')}>
          EN
        </button>
      </div>

      {!installed && (
        <button
          type="button"
          aria-label={t.install}
          title={t.install}
          onClick={handleInstall}
          className="tap gap-1.5 px-2 text-[0.9375rem] font-medium"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
          <span className="hidden sm:inline lg:hidden">{t.install}</span>
        </button>
      )}

      <button
        type="button"
        aria-label={t.darkMode}
        aria-pressed={dark}
        title={t.darkMode}
        onClick={(e) => toggleDark(e.currentTarget)}
        className="tap"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {dark ? (
            <>
              <circle cx="12" cy="12" r="4" />
              <path d="M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1.1 1.1M17.3 17.3l1.1 1.1M5.6 18.4l1.1-1.1M17.3 6.7l1.1-1.1" />
            </>
          ) : (
            <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
          )}
        </svg>
      </button>
    </div>
  )
}

interface SidebarProps {
  courses: CourseGroup[]
  active: ActiveView
  onSelect: (view: ActiveView) => void
  deliverablesCount: number
  academicYear: string | null
  generatedAt: string | null
  stale: boolean
  nowMs: number
  lang: Lang
  onLangChange: (lang: Lang) => void
}

export function Sidebar({
  courses,
  active,
  onSelect,
  deliverablesCount,
  academicYear,
  generatedAt,
  stale,
  nowMs,
  lang,
  onLangChange,
}: SidebarProps) {
  const t = useText()
  const genMs = parseIso(generatedAt)

  return (
    <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-72 lg:shrink-0 lg:flex-col lg:border-r lg:border-line lg:bg-sidebar">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Logo className="size-7 shrink-0" />
          <span className="text-lg font-semibold tracking-tight text-ink">cue</span>
          {academicYear && <span className="tabular text-sm text-soft">{t.academicYear(academicYear)}</span>}
        </div>
      </div>

      <nav aria-label={t.navWorkspace} className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
        <div>
          <button
            type="button"
            className="nav-item"
            aria-current={active === 'overview' ? 'page' : undefined}
            onClick={() => onSelect('overview')}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
                <rect x="14" y="14" width="7" height="7" rx="1" />
              </svg>
              <span className="truncate">{t.overviewLabel}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {deliverablesCount > 0 && <span className="tabular text-xs font-semibold text-soft">{deliverablesCount}</span>}
              <kbd className="kbd" aria-hidden="true">0</kbd>
            </span>
          </button>
        </div>

        {courses.length > 0 && (
          <div className="space-y-1">
            <div className="eyebrow px-3 pb-1.5">{t.navCoursesLabel}</div>
            {courses.map((course, idx) => (
              <button
                key={course.id}
                type="button"
                className="nav-item"
                aria-current={active === course.id ? 'page' : undefined}
                onClick={() => onSelect(course.id)}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${course.deliverables.length > 0 ? 'bg-accent' : 'bg-line'}`}
                  />
                  <span className="truncate">{course.primaryName}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="tabular text-xs text-soft">{course.items.length}</span>
                  {idx < 9 && (
                    <kbd className="kbd" aria-hidden="true">
                      {idx + 1}
                    </kbd>
                  )}
                </span>
              </button>
            ))}
          </div>
        )}
      </nav>

      <div className="space-y-3 border-t border-line px-4 py-3.5">
        {genMs !== null && (
          <div
            title={t.updatedExact(formatDateTime(genMs, t.locale))}
            className="tabular flex items-center gap-2 text-sm text-soft"
          >
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${stale ? 'bg-warn-border' : 'bg-accent'}`} />
            <span className="truncate">{t.updatedAgo(formatAgo(genMs, nowMs, t.locale))}</span>
          </div>
        )}
        <UtilityControls lang={lang} onLangChange={onLangChange} />
      </div>
    </aside>
  )
}

interface MobileHeaderProps {
  courses: CourseGroup[]
  active: ActiveView
  onSelect: (view: ActiveView) => void
  academicYear: string | null
  generatedAt: string | null
  stale: boolean
  nowMs: number
  lang: Lang
  onLangChange: (lang: Lang) => void
}

export function MobileHeader({
  courses,
  active,
  onSelect,
  academicYear,
  generatedAt,
  stale,
  nowMs,
  lang,
  onLangChange,
}: MobileHeaderProps) {
  const t = useText()
  const genMs = parseIso(generatedAt)

  const scrollIntoView = (el: HTMLButtonElement | null) => {
    el?.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'center' })
  }

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-ground/95 backdrop-blur-sm lg:hidden">
      <div className="flex min-h-14 items-center justify-between gap-2 px-4 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <Logo className="size-7 shrink-0" />
            <span className="text-lg font-semibold tracking-tight text-ink">cue</span>
            {academicYear && <span className="tabular text-sm text-soft">{t.academicYear(academicYear)}</span>}
          </div>
          {genMs !== null && (
            <div
              title={t.updatedExact(formatDateTime(genMs, t.locale))}
              className="tabular mt-0.5 flex items-center gap-1.5 text-xs text-soft"
            >
              <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${stale ? 'bg-warn-border' : 'bg-accent'}`} />
              <span>{t.updatedAgo(formatAgo(genMs, nowMs, t.locale))}</span>
            </div>
          )}
        </div>
        <UtilityControls lang={lang} onLangChange={onLangChange} />
      </div>

      {courses.length > 0 && (
        <nav aria-label={t.navWorkspace} className="flex gap-1.5 overflow-x-auto border-t border-line px-4 py-2">
          <button
            ref={active === 'overview' ? scrollIntoView : undefined}
            type="button"
            className="chip"
            aria-current={active === 'overview' ? 'page' : undefined}
            onClick={() => onSelect('overview')}
          >
            {t.overviewLabel}
          </button>
          {courses.map((course) => (
            <button
              key={course.id}
              ref={active === course.id ? scrollIntoView : undefined}
              type="button"
              className="chip"
              aria-current={active === course.id ? 'page' : undefined}
              onClick={() => onSelect(course.id)}
            >
              <span>{course.primaryName}</span>
              <span className="tabular text-xs opacity-75">{course.items.length}</span>
            </button>
          ))}
        </nav>
      )}
    </header>
  )
}
