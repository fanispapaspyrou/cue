import { askToInstall, installWay, useInstalled } from './install'
import { say } from './note'
import { type Lang, useText } from './text'
import { useDark } from './theme'

export function Logo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" className={`logo ${className}`}>
      <path pathLength={1} d="M98.3 27.9A50 50 0 1 0 98.3 92.1" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" />
      <circle cx="60" cy="60" r="16" fill="var(--accent)" />
    </svg>
  )
}

interface HeaderProps {
  lang: Lang
  onLangChange: (lang: Lang) => void
  academicYear: string | null
}

export function Header({ lang, onLangChange, academicYear }: HeaderProps) {
  const t = useText()
  const [dark, toggleDark] = useDark()
  const installed = useInstalled()

  const handleInstall = () => {
    if (!askToInstall()) say(t.installHow[installWay()])
  }

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-ink focus:px-4 focus:py-2 focus:text-ground"
      >
        {t.skipToContent}
      </a>
      <header className="sticky top-0 z-30 border-b border-line bg-ground/95 backdrop-blur-sm">
        <div className="page-gutter flex min-h-16 items-center justify-between gap-3 py-2">
          <div className="flex min-w-0 items-center gap-3">
            <Logo className="size-8 shrink-0" />
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <span className="text-xl font-semibold tracking-tight text-ink">cue</span>
              {academicYear && (
                <span className="tabular text-[0.9375rem] text-soft">{t.academicYear(academicYear)}</span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div role="group" aria-label={t.languageToggle} className="lang-switch">
              <button
                type="button"
                className="lang-opt"
                aria-pressed={lang === 'el'}
                onClick={() => onLangChange('el')}
              >
                EL
              </button>
              <button
                type="button"
                className="lang-opt"
                aria-pressed={lang === 'en'}
                onClick={() => onLangChange('en')}
              >
                EN
              </button>
            </div>

            {!installed && (
              <button type="button" onClick={handleInstall} className="tap hidden px-3 text-[0.9375rem] font-medium sm:inline-flex">
                {t.install}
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
        </div>
      </header>
    </>
  )
}
