import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GradientBackground } from '@/components/ui/gradient-background'
import { loadFeed } from './load'
import { buildViewModel, getStaleInfo } from './model'
import { Note } from './note'
import { AllPage, CoursePage, ItemPage, NotFound } from './pages'
import { useRoute } from './route'
import { readSavedFeed, saveFeed } from './saved'
import { Shell } from './shell'
import { text as t } from './text'
import type { Feed } from './types'
import { EmptyState, ErrorState, LoadingState, StaleBanner } from './ui'

const REFRESH_MS = 5 * 60_000

type Screen =
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'error' }
  | { kind: 'ready'; feed: Feed; offlineSavedAt: number | null }

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' })
  const [nowMs, setNowMs] = useState(() => Date.now())
  const route = useRoute()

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

  const readyFeed = screen.kind === 'ready' ? screen.feed : null
  const vm = useMemo(() => (readyFeed ? buildViewModel(readyFeed, nowMs) : null), [readyFeed, nowMs])
  const stale = useMemo(() => (readyFeed ? getStaleInfo(readyFeed, nowMs) : null), [readyFeed, nowMs])

  // A new page starts at the top, with focus on it for screen readers and keyboards.
  const mainRef = useRef<HTMLElement | null>(null)
  const pageKey = route.page === 'all' ? `all:${route.tab}` : route.page === 'course' ? `course:${route.courseId}:${route.tab}` : `item:${route.itemId}`
  const shownPage = useRef(pageKey)
  useEffect(() => {
    if (shownPage.current === pageKey) return
    shownPage.current = pageKey
    window.scrollTo({ top: 0, behavior: 'instant' })
    mainRef.current?.focus({ preventScroll: true })
  }, [pageKey])

  const course = vm && route.page === 'course' ? vm.courses.find((c) => c.id === route.courseId) ?? null : null
  const itemCourse = vm && route.page === 'item' ? vm.find(route.itemId)?.course ?? null : null
  const activeId = course ? `course:${course.id}` : itemCourse ? `course:${itemCourse.id}` : route.page === 'all' ? `all:${route.tab}` : ''

  let page = null
  if (screen.kind === 'loading') page = <LoadingState />
  else if (screen.kind === 'empty') page = <EmptyState />
  else if (screen.kind === 'error') page = <ErrorState onRetry={() => void refresh()} />
  else if (vm) {
    if (route.page === 'item') page = <ItemPage vm={vm} itemId={route.itemId} nowMs={nowMs} />
    else if (course && route.page === 'course') page = <CoursePage key={course.id} course={course} tab={route.tab} nowMs={nowMs} />
    else if (route.page === 'course') page = <NotFound />
    else page = <AllPage vm={vm} tab={route.page === 'all' ? route.tab : 'deadlines'} nowMs={nowMs} />
  }

  return (
    <>
      <GradientBackground />
      {/* A button, not href="#main": the hash holds the page. */}
      <button type="button" className="skip" onClick={() => mainRef.current?.focus()}>
        {t.skipToContent}
      </button>
      <Shell
        courses={vm?.courses ?? []}
        activeId={activeId}
        activeIsPage={route.page !== 'item'}
        generatedAt={readyFeed?.generated_at ?? null}
        academicYear={readyFeed?.academic_year ?? null}
        nowMs={nowMs}
      >
        <main ref={mainRef} id="main" tabIndex={-1} className="content">
          {screen.kind === 'ready' && stale && (
            <StaleBanner stale={stale} generatedAt={screen.feed.generated_at} offlineSavedAt={screen.offlineSavedAt} nowMs={nowMs} />
          )}
          {page}
          {screen.kind !== 'loading' && <p className="mt-16 border-t border-line pt-6 text-soft">{t.footerNote}</p>}
        </main>
      </Shell>
      <Note />
    </>
  )
}
