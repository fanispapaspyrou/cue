import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActionList } from './action-list'
import { StaleBanner } from './banners'
import { CourseList } from './course-list'
import { Header } from './header'
import { loadFeed } from './load'
import { buildViewModel, getStaleInfo } from './model'
import { Note } from './note'
import { readSavedFeed, saveFeed } from './saved'
import { EmptyState, ErrorState, LoadingState } from './states'
import { useStored } from './stored'
import { type Lang, TextContext, texts } from './text'
import { useDark } from './theme'

const REFRESH_MS = 5 * 60_000
const browserLang: Lang = navigator.language.startsWith('el') ? 'el' : 'en'

type Screen =
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'error' }
  | { kind: 'ready'; feed: import('./types').Feed; offlineSavedAt: number | null }

export function App() {
  const [lang, setLang] = useStored<Lang>('cue.lang', browserLang)
  const [dark] = useDark()
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' })
  const [nowMs, setNowMs] = useState(() => Date.now())
  const t = texts[lang]

  const started = useRef(0)
  const applied = useRef(0)
  const lastFeed = useRef<{ feed: import('./types').Feed; at: number } | null>(null)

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
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#17181c' : '#ffffff')
  }, [dark])

  const readyFeed = screen.kind === 'ready' ? screen.feed : null
  const vm = useMemo(() => (readyFeed ? buildViewModel(readyFeed, nowMs) : null), [readyFeed, nowMs])
  const stale = useMemo(() => (readyFeed ? getStaleInfo(readyFeed, nowMs) : null), [readyFeed, nowMs])

  return (
    <TextContext value={t}>
      <div className="flex min-h-dvh flex-col bg-ground text-ink">
        <Header lang={lang} onLangChange={(next) => setLang(() => next)} academicYear={readyFeed?.academic_year ?? null} />

        {screen.kind === 'ready' && stale && (
          <StaleBanner
            stale={stale}
            generatedAt={screen.feed.generated_at}
            offlineSavedAt={screen.offlineSavedAt}
            nowMs={nowMs}
          />
        )}

        <main id="main" className="flex-1">
          {screen.kind === 'loading' && <LoadingState />}
          {screen.kind === 'empty' && <EmptyState />}
          {screen.kind === 'error' && <ErrorState onRetry={() => void refresh()} />}
          {screen.kind === 'ready' && vm && stale && (
            <>
              <ActionList
                items={vm.needsAction}
                counts={vm.counts}
                generatedAt={screen.feed.generated_at}
                stale={stale.stale}
                nowMs={nowMs}
              />
              <CourseList courses={vm.courses} />
            </>
          )}
        </main>

        <footer className="page-gutter border-t border-line py-6 text-base text-soft">
          <p className="max-w-[65ch]">{t.footerNote}</p>
        </footer>
        <Note />
      </div>
    </TextContext>
  )
}
