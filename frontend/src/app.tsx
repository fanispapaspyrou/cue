import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createBrowserRouter, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { announcement, buildFeed, type Data, type Feed, isNew } from './feed'
import { CalendarPage } from './calendar-page'
import { Home } from './home'
import { ItemPage } from './item'
import { loadData } from './load'
import { Login } from './login'
import { SectionPage } from './section'
import { canNotify } from './notify'
import { AppContext, type AppState } from './state'
import { useStored } from './stored'
import { useDark } from './theme'
import { type Lang, type Text, TextContext, texts } from './text'
import { athensWall } from './time'

const REFRESH = 5 * 60_000
const NONE: string[] = []
const browserLang: Lang = navigator.language.startsWith('el') ? 'el' : 'en'

/** Tells the student about things that were not there at the last refresh. */
function useAnnouncements(feed: Feed | null, now: number, t: Text) {
  const known = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!feed) return
    const before = known.current
    // Everything ever seen, so a project that drops out for one bad run is not news when it returns.
    known.current = new Set([...(before ?? []), ...feed.items.map((i) => i.id)])
    if (!before || !canNotify() || Notification.permission !== 'granted') return
    for (const item of feed.items) {
      if (before.has(item.id) || item.over) continue
      void new Notification(item.title, { body: announcement(item, now, t), tag: item.id })
    }
  }, [feed, now, t])
}

export function App() {
  const [lang, setLang] = useStored<Lang>('cue.lang', browserLang)
  const [opened, setOpened] = useStored('cue.opened', NONE)
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [date, setDate] = useState(() => new Date())
  const [dark] = useDark()
  const t = texts[lang]

  const last = useRef<Data | null>(null)
  const load = useCallback(async () => {
    try {
      last.current = await loadData(last.current)
      setData(last.current)
      setFailed(false)
    } catch {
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
    return () => {
      clearInterval(refresh)
      clearInterval(tick)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])

  const feed = useMemo(() => data && buildFeed(data, date), [data, date])
  const now = athensWall(date)
  useAnnouncements(feed, now, t)

  const markOpened = useCallback(
    (id: string) => setOpened((ids) => (ids.includes(id) ? ids : [...ids, id])),
    [setOpened],
  )

  const state = useMemo<AppState>(
    () => ({
      feed,
      failed,
      retry: () => void load(),
      now,
      isNew: (item) => isNew(item, opened, date),
      markOpened,
      toggleLang: () => setLang((l) => (l === 'el' ? 'en' : 'el')),
    }),
    [feed, failed, load, now, opened, date, markOpened, setLang],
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
      { path: '/login', element: <Login /> },
      { path: '*', element: <Home /> },
    ],
  },
])
