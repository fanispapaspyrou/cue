import { CheckedAt, Freshness } from './changes'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { useApp } from './state'
import { courseName, type Section } from './feed'
import { askToInstall, installWay, useInstalled } from './install'
import { say } from './note'
import { useNotify } from './notify'
import { useEmail } from './session'
import { useDark } from './theme'
import { useText } from './text'
import { athensWall, exact } from './time'

/** The C is drawn in the text colour, so it shows on both backgrounds. */
export function Logo({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" className={`logo ${className}`}>
      <path pathLength={1} d="M98.3 27.9A50 50 0 1 0 98.3 92.1" fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round" />
      <circle cx="60" cy="60" r="16" fill="var(--accent)" />
    </svg>
  )
}

/** Drawn for the bar at the bottom of a phone. Wider screens only have the words. */
const tabIcons = {
  home: <path d="M4 11.5 12 4.5l8 7V20h-5.5v-5h-5v5H4Z" />,
  projects: <path d="M6 3.5h8.5L19 8v12.5H6ZM14 3.5V8.5h5M9.5 13h6M9.5 16.5h4" />,
  // A ticket.
  opportunities: <path d="M3.5 7h17v3.2a2 2 0 0 0 0 3.6V17h-17v-3.2a2 2 0 0 0 0-3.6ZM14.5 7v2M14.5 11v2M14.5 15v2" />,
  calendar: <path d="M4 6h16v14.5H4ZM4 10.5h16M8.5 3.5V8M15.5 3.5V8" />,
}

function TabIcon({ of }: { of: keyof typeof tabIcons }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="tab-icon" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      {tabIcons[of]}
    </svg>
  )
}

export function ThemeButton({ className = '' }: { className?: string }) {
  const t = useText()
  const [dark, toggle] = useDark()
  return (
    <button type="button" aria-label={t.darkMode} aria-pressed={dark} title={t.darkMode} onClick={(e) => toggle(e.currentTarget)} className={`tap ${className}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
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
  )
}

/** Filled when on. */
export function BellButton({ className = '' }: { className?: string }) {
  const t = useText()
  const { on, toggle } = useNotify()
  const press = async () => {
    const result = await toggle()
    if (result === 'unsupported') say(installWay() === 'iphone' ? t.bell.iphone : t.bell.unsupported)
    else say(result === 'unanswered' ? '' : t.bell[result])
  }
  return (
    <button type="button" aria-label={t.notify} aria-pressed={on} title={t.notify} onClick={() => void press()} className={`tap ${className}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15Z" fill={on ? 'var(--accent)' : 'none'} />
        <path d="M10 21h4" />
      </svg>
    </button>
  )
}

/** Installs cue, or says how where the browser will not let a page do it. Gone once installed. */
export function Download({ className = '' }: { className?: string }) {
  const t = useText()
  const installed = useInstalled()
  if (installed) return null
  return (
    <button type="button" className={`button plain small tap ${className}`} onClick={() => say(askToInstall() ? '' : t.installBy[installWay()])}>
      {t.install}
    </button>
  )
}

/** Shown while what is on screen may be old. */
export function Stale({ className }: { className: string }) {
  const t = useText()
  const { feed, failed, savedAt } = useApp()
  if (!feed || !failed) return null
  return (
    <p role="status" className={`notice ${className}`}>
      {savedAt ? t.saved(exact({ ms: athensWall(new Date(savedAt)), hasTime: true }, t.locale)) : t.stale}
    </p>
  )
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6 sm:hidden" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5" />
    </svg>
  )
}

/** Sign in, or your account. Signing in comes back to the page you were on. */
export function Account({ className = '' }: { className?: string }) {
  const t = useText()
  const { pathname } = useLocation()
  const [email] = useEmail()
  return email ? (
    <Link to="/account" viewTransition className={`tap ${className}`}>
      <PersonIcon />
      <span className="link max-sm:sr-only">{t.account}</span>
    </Link>
  ) : (
    <Link to="/login" viewTransition state={{ from: pathname }} className={`tap ${className}`}>
      <PersonIcon />
      <span className="link max-sm:sr-only">{t.signIn}</span>
    </Link>
  )
}

const tabs = [
  { key: 'home', to: '/', on: /^\/$/ },
  { key: 'projects', to: '/projects', on: /^\/projects(\/|$)/ },
  // Events and hackathons keep their own addresses, and both live under this tab.
  { key: 'opportunities', to: '/opportunities', on: /^\/(opportunities|events|hackathons)(\/|$)/ },
  { key: 'calendar', to: '/calendar', on: /^\/calendar$/ },
] as const

/** Every page: the logo goes home, the tabs go everywhere else, and what is yours is on the right.
 *  On a phone the tabs are at the bottom, under your thumb. */
export function Page({ title, children }: { title: string; children: ReactNode }) {
  const t = useText()
  const { pathname } = useLocation()
  return (
    <div className="flex min-h-dvh flex-col">
      <title>{title ? `${title} | cue` : 'cue'}</title>
      <header className="topbar sticky top-0 z-20 flex h-14 items-center border-b border-line bg-ground px-(--gutter)">
        <Link to="/" viewTransition className="mr-10 max-sm:mr-auto">
          <Logo className="size-8" />
          <span className="sr-only">cue</span>
        </Link>
        <nav aria-label={t.mainMenu} className="tabs">
          {tabs.map(({ key, to, on }) => {
            const here = on.test(pathname)
            return (
              <Link key={key} to={to} viewTransition aria-current={here ? 'page' : undefined} className={`tab ${key === 'home' ? 'sm:hidden' : ''}`}>
                <TabIcon of={key} />
                {t[key]}
                {here && <span className="tab-line" />}
              </Link>
            )
          })}
        </nav>
        <div className="flex items-center gap-x-5 sm:ml-auto">
          <Download className="sm:max-lg:hidden" />
          <BellButton />
          <ThemeButton />
          <Account />
        </div>
      </header>
      <main tabIndex={-1} className="flex-1 overflow-x-clip px-(--gutter) pt-8 pb-20 outline-none sm:pt-12">
        <Stale className="mb-8" />
        <Freshness className="mb-8" />
        {children}
      </main>
      <Footer />
    </div>
  )
}

function Footer() {
  const t = useText()
  const { feed, toggleLang } = useApp()
  return (
    <footer className="footer flex flex-wrap items-center justify-between gap-x-8 gap-y-2 border-t border-line px-(--gutter) py-5 text-[0.9375rem] text-soft">
      {feed?.freshness?.checkedAt ? <CheckedAt /> : feed?.readAt ? <p>{t.readAt(exact({ ms: feed.readAt, hasTime: true }, t.locale))}</p> : <span />}
      <button type="button" className="link" onClick={toggleLang}>
        {t.otherLanguage}
      </button>
    </footer>
  )
}

/** The name of a page, and what belongs next to it. */
export function Heading({ children, beside }: { children: ReactNode; beside?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-center justify-between gap-x-8 gap-y-4 sm:mb-10">
      <h1 className="display">{children}</h1>
      {beside}
    </div>
  )
}

export function NewMark() {
  return <span className="new-mark">{useText().isNew}</span>
}

/** What could not be read in a part, so a short list is never mistaken for the whole of it. */
export function Incomplete({ section }: { section: Section }) {
  const t = useText()
  const { feed, isCourseVisible } = useApp()
  const lines =
    section === 'projects'
      ? (feed?.courses ?? [])
          .filter((course) => course.incomplete && isCourseVisible(course.id))
          .map((course) => t.incomplete(courseName(course.fullname, t.locale)))
      : feed?.problems.includes(section)
        ? [t.partMissing[section]]
        : []
  return lines.map((line) => (
    <p key={line} role="status" className="notice mt-6">
      {line}
    </p>
  ))
}

/** Nothing ahead in a part. Only says so when everything in it was read. */
export function Nothing({ section }: { section: Section | 'opportunities' }) {
  const t = useText()
  const { feed, isCourseVisible } = useApp()
  if (!feed) return null
  const unread =
    section === 'projects'
      ? feed.courses.filter((c) => c.incomplete && isCourseVisible(c.id)).map((c) => c.fullname)
      : feed.problems.filter((p) => p === section || (section === 'opportunities' && (p === 'events' || p === 'hackathons')))
  if (unread.length > 0) return null
  return (
    <p className="mt-4 text-soft">
      {section === 'projects' && !feed.connected ? t.notConnected : t.nothing[section]}
    </p>
  )
}

/** Shown instead of content while loading or when loading failed. */
export function NotReady() {
  const t = useText()
  const { failed, retry } = useApp()
  if (!failed) return <p className="sr-only">{t.loading}</p>
  return (
    <div role="alert">
      <p className="text-xl">{t.loadFailed}</p>
      <button type="button" onClick={retry} className="button mt-5">
        {t.retry}
      </button>
    </div>
  )
}
