import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createBrowserRouter, Navigate, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { announcement, buildFeed, type Data, type Feed, isNew, isNewChange, type Removed, withoutProject, withProject } from './feed'
import { ChangesPage } from './changes'
import { AccountPage } from './account'
import { CalendarPage } from './calendar-page'
import { Home } from './home'
import { ItemPage } from './item'
import { OpportunitiesPage } from './opportunities-page'
import { ProjectsPage } from './projects-page'
import { loadData, setProjectHidden, UnauthorizedError } from './load'
import { Login } from './login'
import { Start } from './start'
import { Note, say } from './note'
import { notify, useNotify } from './notify'
import { clearSaved, readSaved, save } from './saved'
import { authEnabled, signOut, useSession } from './session'
import { AppContext, type AppState } from './state'
import { useStored } from './stored'
import { useDark } from './theme'
import { type Lang, type Text, TextContext, texts, useText } from './text'
import { athensWall } from './time'

const REFRESH = 5 * 60_000
const NONE: string[] = []
const NONE_IDS: number[] = []
const browserLang: Lang = navigator.language.startsWith('el') ? 'el' : 'en'

/** Tells the student about things that were not there at the last refresh. */
function useAnnouncements(feed: Feed | null, now: number, t: Text, on: boolean, hiddenCourses: number[]) {
  const known = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!feed) return
    const before = known.current
    // Everything ever seen, so a project that drops out for one bad run is not news when it returns.
    known.current = new Set([...(before ?? []), ...feed.items.map((i) => i.id)])
    if (!before || !on) return
    for (const item of feed.items) {
      if (before.has(item.id) || item.over) continue
      if (item.section === 'projects' && hiddenCourses.includes(item.course.course.id)) continue
      void notify(item.title, announcement(item, now, t), `/${item.section}/${item.id}`)
    }
  }, [feed, now, t, on, hiddenCourses])
}

/** In hosted mode, keep course pages behind @aueb.gr sign-in. Local `cue serve` needs no login. */
function RequireAuth({ children }: { children: ReactNode }) {
  const t = useText()
  const session = useSession()
  const { pathname, search } = useLocation()
  if (!authEnabled) return <>{children}</>
  if (!session.ready) {
    return (
      <main tabIndex={-1} className="min-h-dvh outline-none">
        <title>cue</title>
        <p className="sr-only">{t.loading}</p>
      </main>
    )
  }
  if (!session.token) {
    return <Navigate to="/login" replace state={{ from: `${pathname}${search}` }} />
  }
  return <>{children}</>
}

export function App() {
  const [lang, setLang] = useStored<Lang>('cue.lang', browserLang)
  const [opened, setOpened] = useStored('cue.opened', NONE)
  const [rawHiddenCourses, setHiddenCourses] = useStored<number[]>('cue.hiddenCourses', NONE_IDS)
  const hiddenCourses = useMemo(
    () => (Array.isArray(rawHiddenCourses) ? rawHiddenCourses.filter((id): id is number => typeof id === 'number') : NONE_IDS),
    [rawHiddenCourses],
  )
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [date, setDate] = useState(() => new Date())
  const [dark] = useDark()
  const session = useSession()
  const t = texts[lang]

  const canLoad = !authEnabled || (session.ready && session.token !== null)
  const token = session.token

  const last = useRef<Data | null>(null)
  // Loads can overlap, for example when a laptop wakes up. An older one never undoes a newer one.
  const started = useRef(0)
  const applied = useRef(0)
  /** Hides and unhides the backend may not know yet. A load that started before the backend
   *  saved one would undo it on screen, so until a later load comes back they are applied to
   *  every load. `since`: the last load started before the backend answered. */
  const pending = useRef(new Map<string, { hide: boolean; removed: Removed | null; since: number }>())
  const load = useCallback(async () => {
    if (!canLoad) return
    const run = ++started.current
    try {
      // The saved copy fills in for a list that fails, so one bad answer never empties it.
      let fresh = await loadData(last.current ?? (await readSaved())?.data ?? null, token)
      if (run < applied.current) return
      for (const [id, change] of pending.current) {
        if (run > change.since) pending.current.delete(id) // asked after the backend saved it
        else if (change.hide) fresh = withoutProject(fresh, id).data
        else if (change.removed) fresh = withProject(fresh, change.removed)
      }
      applied.current = run
      last.current = fresh
      setData(fresh)
      setFailed(false)
      setSavedAt(null)
      void save(fresh)
    } catch (err) {
      if (run < applied.current) return
      if (err instanceof UnauthorizedError && authEnabled) {
        applied.current = run
        last.current = null
        setData(null)
        setFailed(false)
        setSavedAt(null)
        void clearSaved()
        void signOut()
        return
      }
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
  }, [canLoad, token])

  useEffect(() => {
    if (!canLoad) {
      // Signed out (or still checking): invalidate any in-flight load and drop held data.
      applied.current = ++started.current
      last.current = null
      // oxlint-disable-next-line react/set-state-in-effect -- clearing state on sign-out
      setData(null)
      setFailed(false)
      setSavedAt(null)
      return
    }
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
  }, [canLoad, load])

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#17181c' : '#ffffff')
  }, [dark])

  const feed = useMemo(() => data && buildFeed(data, date), [data, date])
  const now = athensWall(date)
  useAnnouncements(feed, now, t, useNotify().on, hiddenCourses)

  const markOpened = useCallback(
    (id: string) => setOpened((ids) => (ids.includes(id) ? ids : [...ids, id])),
    [setOpened],
  )

  const toggleCourse = useCallback(
    (courseId: number) =>
      setHiddenCourses((ids) => {
        const list = Array.isArray(ids) ? ids : []
        return list.includes(courseId) ? list.filter((id) => id !== courseId) : [...list, courseId]
      }),
    [setHiddenCourses],
  )

  const showAllCourses = useCallback(() => setHiddenCourses(() => NONE_IDS), [setHiddenCourses])

  const [hiddenRevision, setHiddenRevision] = useState(0)
  /** Shows new data at once and keeps it for offline use. A load already on its way started before
   *  this change, so it may not undo it. */
  const replaceData = useCallback((next: Data) => {
    applied.current = ++started.current
    last.current = next
    setData(next)
    void save(next)
  }, [])

  const unhide = useCallback(
    async (projectId: string, removed: Removed | null) => {
      const before = last.current
      if (removed && before) replaceData(withProject(before, removed))
      pending.current.set(projectId, { hide: false, removed, since: Infinity })
      try {
        await setProjectHidden(projectId, false)
      } catch {
        pending.current.delete(projectId)
        if (before) replaceData(before)
        say(t.hideFailed)
        return
      }
      pending.current.set(projectId, { hide: false, removed, since: started.current })
      setHiddenRevision((n) => n + 1)
      // Hidden before this visit: only the backend still has it.
      if (!removed) void load()
    },
    [replaceData, load, t],
  )

  const hideProject = useCallback(
    (projectId: string, title: string) => {
      const before = last.current
      if (!before) return
      const { data: next, removed } = withoutProject(before, projectId)
      replaceData(next)
      pending.current.set(projectId, { hide: true, removed, since: Infinity })
      setProjectHidden(projectId, true).then(
        () => {
          pending.current.set(projectId, { hide: true, removed, since: started.current })
          setHiddenRevision((n) => n + 1)
          say(t.hidden(title), { label: t.undo, run: () => void unhide(projectId, removed) })
        },
        () => {
          pending.current.delete(projectId)
          if (removed && last.current) replaceData(withProject(last.current, removed))
          say(t.hideFailed)
        },
      )
    },
    [replaceData, unhide, t],
  )
  const unhideProject = useCallback((projectId: string) => unhide(projectId, null), [unhide])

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
      hiddenCourses,
      isCourseVisible: (courseId) => !hiddenCourses.includes(courseId),
      toggleCourse,
      showAllCourses,
      toggleLang: () => setLang((l) => (l === 'el' ? 'en' : 'el')),
      hideProject,
      unhideProject,
      hiddenRevision,
    }),
    [feed, failed, savedAt, load, now, opened, date, markOpened, hiddenCourses, toggleCourse, showAllCourses, setLang, hideProject, unhideProject, hiddenRevision],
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
      { path: '/projects', element: <RequireAuth><ProjectsPage /></RequireAuth> },
      { path: '/projects/:id', element: <RequireAuth><ItemPage section="projects" /></RequireAuth> },
      { path: '/opportunities', element: <RequireAuth><OpportunitiesPage /></RequireAuth> },
      // They had their own pages before.
      { path: '/events', element: <Navigate to="/opportunities?show=events" replace /> },
      { path: '/events/:id', element: <RequireAuth><ItemPage section="events" /></RequireAuth> },
      { path: '/hackathons', element: <Navigate to="/opportunities?show=hackathons" replace /> },
      { path: '/hackathons/:id', element: <RequireAuth><ItemPage section="hackathons" /></RequireAuth> },
      { path: '/calendar', element: <RequireAuth><CalendarPage /></RequireAuth> },
      { path: '/changes', element: <RequireAuth><ChangesPage /></RequireAuth> },
      { path: '/account', element: <AccountPage /> },
      { path: '/login', element: <Login /> },
      { path: '/', element: <Start /> },
      { path: '*', element: <RequireAuth><Home /></RequireAuth> },
    ],
  },
])
