import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StaleBanner } from './banners'
import { CourseView } from './course-view'
import { loadFeed } from './load'
import { buildViewModel, getStaleInfo } from './model'
import { Note } from './note'
import { OverviewView } from './overview-view'
import { readSavedFeed, saveFeed } from './saved'
import { type ActiveView, MobileHeader, Sidebar } from './sidebar'
import { EmptyState, ErrorState, LoadingState } from './states'
import { useStored } from './stored'
import { type Lang, TextContext, texts } from './text'
import { useDark } from './theme'
import type { Feed } from './types'

const REFRESH_MS = 5 * 60_000
const browserLang: Lang = navigator.language.startsWith('el') ? 'el' : 'en'

type Screen =
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'error' }
  | { kind: 'ready'; feed: Feed; offlineSavedAt: number | null }

export function App() {
  const [lang, setLang] = useStored<Lang>('cue.lang', browserLang)
  const [dark] = useDark()
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' })
  const [active, setActive] = useState<ActiveView>('overview')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const t = texts[lang]

  const started = useRef(0)
  const applied = useRef(0)
  const lastFeed = useRef<{ feed: Feed; at: number } | null>(null)

  const refresh = useCallback(async () => {
    const run = ++started.current
    try {
      const result = await loadFeed()
      if (run < applied.current) return
      applied.current = run
      if (result.status === 'empty' || result.feed.items.length === 0) {
        lastFeed.current = null
        setScreen({ kind: 'empty' })
      } else {
        lastFeed.current = { feed: result.feed, at: Date.now() }
        setScreen({ kind: 'ready', feed: result.feed, offlineSavedAt: null })
        void saveFeed(result.feed)
      }
    } catch {
      if (run < applied.current) return
      const fallback = lastFeed.current ?? (await readSavedFeed())
      if (run < applied.current) return
      applied.current = run
      if (fallback && fallback.feed.items.length > 0) {
        setScreen({ kind: 'ready', feed: fallback.feed, offlineSavedAt: fallback.at })
      } else {
        setScreen({ kind: 'error' })
      }
    }
    setNowMs(Date.now())
  }, [])

  useEffect(() => {
    const initial = setTimeout(() => void refresh(), 0)
    const poll = setInterval(() => void refresh(), REFRESH_MS)
    const tick = setInterval(() => setNowMs(Date.now()), 60_000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      clearTimeout(initial)
      clearInterval(poll)
      clearInterval(tick)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    }
  }, [refresh])

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#111215' : '#ffffff')
  }, [dark])

  const readyFeed = screen.kind === 'ready' ? screen.feed : null
  const vm = useMemo(() => (readyFeed ? buildViewModel(readyFeed, nowMs) : null), [readyFeed, nowMs])
  const stale = useMemo(() => (readyFeed ? getStaleInfo(readyFeed, nowMs) : null), [readyFeed, nowMs])

  const mainRef = useRef<HTMLElement | null>(null)
  const selectView = useCallback((next: ActiveView) => {
    setActive(next)
    window.scrollTo({ top: 0, behavior: 'instant' })
    requestAnimationFrame(() => mainRef.current?.focus({ preventScroll: true }))
  }, [])

  // Linear-style keyboard shortcuts: 0 = Overview, 1–9 = courses (instant, no animation).
  useEffect(() => {
    if (!vm) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
      if (e.key === '0') {
        selectView('overview')
      } else if (/^[1-9]$/.test(e.key)) {
        const course = vm.courses[Number(e.key) - 1]
        if (course) selectView(course.id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [vm, selectView])

  const selectedCourse = vm && typeof active === 'number' ? vm.courses.find((c) => c.id === active) ?? null : null
  const courses = vm?.courses ?? []

  return (
    <TextContext value={t}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-ink focus:px-4 focus:py-2 focus:text-ground"
      >
        {t.skipToContent}
      </a>

      <div className="flex min-h-dvh flex-col bg-ground text-ink lg:flex-row">
        <Sidebar
          courses={courses}
          active={selectedCourse ? selectedCourse.id : 'overview'}
          onSelect={selectView}
          deliverablesCount={vm?.deliverables.length ?? 0}
          academicYear={readyFeed?.academic_year ?? null}
          generatedAt={readyFeed?.generated_at ?? null}
          stale={stale?.stale ?? false}
          nowMs={nowMs}
          lang={lang}
          onLangChange={(next) => setLang(() => next)}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <MobileHeader
            courses={courses}
            active={selectedCourse ? selectedCourse.id : 'overview'}
            onSelect={selectView}
            academicYear={readyFeed?.academic_year ?? null}
            generatedAt={readyFeed?.generated_at ?? null}
            stale={stale?.stale ?? false}
            nowMs={nowMs}
            lang={lang}
            onLangChange={(next) => setLang(() => next)}
          />

          <main
            ref={mainRef}
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 focus:outline-none sm:px-8 sm:py-10 lg:px-12"
          >
            {screen.kind === 'ready' && stale && (
              <StaleBanner
                stale={stale}
                generatedAt={screen.feed.generated_at}
                offlineSavedAt={screen.offlineSavedAt}
                nowMs={nowMs}
              />
            )}

            {screen.kind === 'loading' && <LoadingState />}
            {screen.kind === 'empty' && <EmptyState />}
            {screen.kind === 'error' && <ErrorState onRetry={() => void refresh()} />}
            {screen.kind === 'ready' && vm && (
              selectedCourse ? (
                <CourseView key={selectedCourse.id} course={selectedCourse} />
              ) : (
                <OverviewView
                  deliverables={vm.deliverables}
                  latestAnnouncements={vm.latestAnnouncements}
                  onSelectCourse={selectView}
                />
              )
            )}
          </main>

          <footer className="mx-auto w-full max-w-4xl border-t border-line px-4 py-6 text-base text-soft sm:px-8 lg:px-12">
            <p className="max-w-[64ch]">{t.footerNote}</p>
          </footer>
        </div>
      </div>
      <Note />
    </TextContext>
  )
}
