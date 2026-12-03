import { Freshness } from './changes'
import type { ReactNode } from 'react'
import { Link, NavLink, useLocation, useViewTransitionState } from 'react-router'
import { useApp } from './state'
import { type Item, nextLabel, type Section, sections, warning, whenExact, whenWords } from './feed'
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

/** Only for narrow screens, where the word does not fit. */
export function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6 sm:hidden" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="4" y="5.5" width="16" height="15" rx="3" />
      <path d="M8.5 3v4.5M15.5 3v4.5" />
      <circle cx="12" cy="14" r="2" fill="currentColor" stroke="none" />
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
    <button type="button" className={`button small tap ${className}`} onClick={() => say(askToInstall() ? '' : t.installBy[installWay()])}>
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
    <p role="status" className={`font-semibold ${className}`}>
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

/** Every inner page: the logo goes home, the tabs go everywhere else. */
export function Page({ title, children }: { title: string; children: ReactNode }) {
  const t = useText()
  return (
    <div className="flex min-h-dvh flex-col">
      <title>{`${title} | cue`}</title>
      <nav className="topbar sticky top-0 z-20 flex h-13 justify-between gap-x-2 border-b border-line bg-ground px-(--gutter) text-[0.9375rem] max-[23rem]:px-3 max-[23rem]:text-[0.8125rem] sm:justify-start sm:gap-x-8">
        <Link to="/" viewTransition className="flex items-center sm:pr-4">
          <Logo className="size-7" />
          <span className="sr-only">cue</span>
        </Link>
        {sections.map((s) => (
          <NavLink key={s} to={`/${s}`} viewTransition className="tab flex items-center px-1">
            {({ isActive }) => (
              <>
                {t[s]}
                {isActive && <span className="tab-line" />}
              </>
            )}
          </NavLink>
        ))}
        <NavLink to="/calendar" viewTransition className="tab flex items-center px-1">
          {({ isActive }) => (
            <>
              <CalendarIcon />
              <span className="max-sm:sr-only">{t.calendar}</span>
              {isActive && <span className="tab-line" />}
            </>
          )}
        </NavLink>
        {/* Narrow screens have no room for these here. They are on home. */}
        <div className="ml-auto flex items-center gap-x-5 max-sm:hidden">
          <Download className="max-lg:hidden" />
          <BellButton />
          <ThemeButton />
          <Account className="max-md:hidden" />
        </div>
      </nav>
      <main tabIndex={-1} className="flex-1 overflow-x-clip px-(--gutter) pt-10 pb-20 outline-none sm:pt-16">
        <Stale className="mb-6" />
        <Freshness className="mb-6" />
        {children}
      </main>
    </div>
  )
}

/** The one layout in cue: when (or what kind) on the left, the thing itself on the right. */
export function Row({ left, children, className = '' }: { left: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`grid gap-x-10 gap-y-3 sm:grid-cols-[minmax(9rem,16rem)_minmax(0,44rem)] ${className}`}>
      <div>{left}</div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** On the way to or from its own page, an item's title and date move instead of disappearing.
 *  Use it once per item on a page: two elements with one name cancel the whole transition. */
export function useMoving(item: Item): (part: 'title' | 'when') => { viewTransitionName: string } | undefined {
  const moving = useViewTransitionState(`/${item.section}/${item.id}`)
  return (part) => (moving ? { viewTransitionName: `item-${part}` } : undefined)
}

/** An item's title, large when it leads the page. */
export function Title({ item, big, as: Tag }: { item: Item; big: boolean; as: 'h1' | 'h2' | 'h3' }) {
  const moving = useMoving(item)
  return (
    <Tag className={big ? 'display font-semibold' : 'text-xl font-semibold'} style={moving('title')}>
      {Tag === 'h1' ? (
        item.title
      ) : (
        <Link to={`/${item.section}/${item.id}`} viewTransition className="cover">
          {item.title}
        </Link>
      )}
    </Tag>
  )
}

export function When({ item, big = false }: { item: Item; big?: boolean }) {
  const t = useText()
  const { now } = useApp()
  const what = item.over ? null : nextLabel(item, t)
  const d = item.over ? null : item.deadline
  const moving = useMoving(item)
  const flag = d && warning(d, t)
  return (
    <p style={moving('when')}>
      <span className={big ? 'display mb-1 block font-light' : 'block text-xl'}>{whenWords(item, now, t)}</span>
      {what && <span className="mr-2.5">{what}</span>}
      <span className="inline-block text-soft">{whenExact(item, now, t)}</span>
      {flag && <span className="flag">{flag}</span>}
    </p>
  )
}

export function NewMark() {
  return <span className="mr-2 new-mark rounded-sm px-1.5 py-0.5 text-sm font-semibold">{useText().isNew}</span>
}

/** Under a title: which course it is for, or where it is. */
export function Context({ item, fresh }: { item: Item; fresh: boolean }) {
  return (
    <p className="mt-2">
      {fresh && <NewMark />}
      <span className="text-soft">{item.context}</span>
    </p>
  )
}

/** What could not be read in a part, so a short list is never mistaken for the whole of it. */
export function Incomplete({ section }: { section: Section }) {
  const t = useText()
  const { feed } = useApp()
  const lines =
    section === 'projects'
      ? (feed?.incomplete ?? []).map((course) => t.incomplete(course))
      : feed?.problems.includes(section)
        ? [t.partMissing[section]]
        : []
  return lines.map((line) => (
    <p key={line} role="status" className="mt-6 font-semibold">
      {line}
    </p>
  ))
}

/** Nothing ahead in a part. Only says so when everything in it was read. */
export function Nothing({ section }: { section: Section }) {
  const t = useText()
  const { feed } = useApp()
  if (!feed || (section === 'projects' ? feed.incomplete.length > 0 : feed.problems.includes(section))) return null
  return (
    <p className="text-soft">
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
