import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createBrowserRouter, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { announcement, buildFeed, type Data, type Feed, isNew, isNewChange } from './feed'
import { ChangesPage } from './changes'
import { AccountPage } from './account'
import { CalendarPage } from './calendar-page'
import { Home } from './home'
import { ItemPage } from './item'
import { loadData } from './load'
import { Login } from './login'
import { SectionPage } from './section'
import { Start } from './start'
import { Note } from './note'
import { notify, useNotify } from './notify'
import { readSaved, save } from './saved'
import { AppContext, type AppState } from './state'
import { useStored } from './stored'
import { useDark } from './theme'
import { type Lang, type Text, TextContext, texts } from './text'
import { athensWall } from './time'

const REFRESH = 5 * 60_000
const NONE: string[] = []
const browserLang: Lang = navigator.language.startsWith('el') ? 'el' : 'en'

/** Tells the student about things that were not there at the last refresh. */
function useAnnouncements(feed: Feed | null, now: number, t: Text, on: boolean) {
  const known = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!feed) return
    const before = known.current
    // Everything ever seen, so a project that drops out for one bad run is not news when it returns.
    known.current = new Set([...(before ?? []), ...feed.items.map((i) => i.id)])
    if (!before || !on) return
    for (const item of feed.items) {
      if (before.has(item.id) || item.over) continue
      void notify(item.title, announcement(item, now, t), `/${item.section}/${item.id}`)
    }
  }, [feed, now, t, on])
}

export function App() {
  const [lang, setLang] = useStored<Lang>('cue.lang', browserLang)
  const [opened, setOpened] = useStored('cue.opened', NONE)
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [date, setDate] = useState(() => new Date())
  const [dark] = useDark()
  const t = texts[lang]

  const last = useRef<Data | null>(null)
  // Loads can overlap, for example when a laptop wakes up. An older one never undoes a newer one.
  const started = useRef(0)
  const applied = useRef(0)
  const load = useCallback(async () => {
    const run = ++started.current
    try {
      // The saved copy fills in for a list that fails, so one bad answer never empties it.
      const fresh = await loadData(last.current ?? (await readSaved())?.data ?? null)
      if (run < applied.current) return
      applied.current = run
      last.current = fresh
      setData(fresh)
      setFailed(false)
      setSavedAt(null)
      void save(fresh)
    } catch {
      // Nothing on screen yet: show the copy from last time, and say so.
      const saved = last.current ? null : await readSaved()
      if (run < applied.current) return
      if (saved && !last.current) {
        last.current = saved.data
        setData(saved.data)
        setSavedAt(saved.at)
      }
      setFailed(true)
    }
    setDate(new Date())
  }, [])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- load() only sets state after the response
    void load()
    const refresh = setInterval(() => void load(), REFRESH)
    const tick = setInterval(() => setDate(new Date()), 60_000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      clearInterval(refresh)
      clearInterval(tick)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    }
  }, [load])

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#17181c' : '#ffffff')
  }, [dark])

  const feed = useMemo(() => data && buildFeed(data, date), [data, date])
  const now = athensWall(date)
  useAnnouncements(feed, now, t, useNotify().on)

  const markOpened = useCallback(
    (id: string) => setOpened((ids) => (ids.includes(id) ? ids : [...ids, id])),
    [setOpened],
  )

  const state = useMemo<AppState>(
    () => ({
      feed,
      failed,
      savedAt,
      retry: () => void load(),
      now,
      date,
      isNew: (item) => isNew(item, opened, date),
      isNewChange: (change) => isNewChange(change, opened, date),
      markOpened,
      toggleLang: () => setLang((l) => (l === 'el' ? 'en' : 'el')),
    }),
    [feed, failed, savedAt, load, now, opened, date, markOpened, setLang],
  )

  return (
    <TextContext value={t}>
      <AppContext value={state}>
        <RouterProvider router={router} />
      </AppContext>
    </TextContext>
  )
}

/** After moving to another page, start reading it from the top. */
function Root() {
  const { pathname } = useLocation()
  const last = useRef(pathname)
  useEffect(() => {
    if (last.current === pathname) return
    last.current = pathname
    document.querySelector('main')?.focus({ preventScroll: true })
  }, [pathname])
  return (
    <>
      <Outlet />
      <Note />
      <ScrollRestoration />
    </>
  )
}

const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      { path: '/projects', element: <SectionPage section="projects" /> },
      { path: '/projects/:id', element: <ItemPage section="projects" /> },
      { path: '/events', element: <SectionPage section="events" /> },
      { path: '/events/:id', element: <ItemPage section="events" /> },
      { path: '/hackathons', element: <SectionPage section="hackathons" /> },
      { path: '/hackathons/:id', element: <ItemPage section="hackathons" /> },
      { path: '/calendar', element: <CalendarPage /> },
      { path: '/changes', element: <ChangesPage /> },
      { path: '/account', element: <AccountPage /> },
      { path: '/login', element: <Login /> },
      { path: '/', element: <Start /> },
      { path: '*', element: <Home /> },
    ],
  },
])
