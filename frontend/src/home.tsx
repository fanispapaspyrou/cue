import { useState } from 'react'
import { Link } from 'react-router'
import { useApp } from './state'
import { type Section, sections } from './feed'
import { Context, Incomplete, Logo, NewMark, Nothing, NotReady, Row, ThemeButton, When } from './parts'
import { useEmail } from './session'
import { useText } from './text'
import { canNotify } from './notify'
import { exact, formatWall } from './time'

/** Three parts, and the next thing in each. Nothing else to look at. */
export function Home() {
  const t = useText()
  const { feed, now } = useApp()
  return (
    <main tabIndex={-1} className="flex min-h-dvh flex-col outline-none">
      <title>cue</title>
      <header className="flex items-center justify-between px-(--gutter) pt-4">
        <h1>
          <Logo className="size-9" />
          <span className="sr-only">cue</span>
        </h1>
        <div className="flex items-center gap-x-5 max-[23rem]:gap-x-3">
          <span className="text-soft max-sm:hidden">
            {formatWall(now, t.locale, { weekday: 'long', day: 'numeric', month: 'long' })}
          </span>
          <span className="text-soft sm:hidden">
            {formatWall(now, t.locale, { weekday: 'short', day: 'numeric', month: 'short' })}
          </span>
          <Link to="/calendar" viewTransition className="link font-semibold">
            {t.calendar}
          </Link>
          <ThemeButton />
        </div>
      </header>
      {feed ? (
        sections.map((s) => <Band key={s} section={s} />)
      ) : (
        <div className="flex-1 px-(--gutter) pt-10">
          <NotReady />
        </div>
      )}
      <Footer />
    </main>
  )
}

function Band({ section }: { section: Section }) {
  const t = useText()
  const { feed, isNew } = useApp()
  const ahead = feed!.items.filter((i) => i.section === section && !i.over)
  const [lead, ...rest] = ahead
  const news = rest.filter(isNew)
  return (
    <section
      className={`band relative flex flex-col justify-center px-(--gutter) py-6 ${section === 'projects' ? 'flex-[5]' : 'flex-[4] border-t border-line'}`}
    >
      <h2 className="mb-3">
        <Link to={`/${section}`} viewTransition className="group relative z-10 inline-block">
          <span className="link font-semibold">{t[section]}</span>
          {rest.length > 0 && <span className="text-soft group-hover:underline"> {t.more(rest.length)}</span>}
        </Link>
      </h2>
      {lead ? (
        <Row left={<When item={lead} big />}>
          <h3 className="display font-semibold">
            <Link to={`/${section}/${lead.id}`} viewTransition className="cover">
              {lead.title}
            </Link>
          </h3>
          <Context item={lead} fresh={isNew(lead)} />
          {news.length > 0 && (
            <ul className="mt-4 space-y-2">
              {news.map((i) => (
                <li key={i.id}>
                  <Link to={`/${section}/${i.id}`} viewTransition className="link relative z-10">
                    <NewMark />
                    {i.title}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Row>
      ) : (
        <Nothing section={section} />
      )}
      <Incomplete section={section} />
    </section>
  )
}

function Footer() {
  const t = useText()
  const { feed, failed, toggleLang } = useApp()
  const [email, setEmail] = useEmail()
  const [permission, setPermission] = useState(() => (canNotify() ? Notification.permission : 'denied'))
  return (
    <footer
      className="flex flex-wrap gap-x-8 gap-y-2 px-(--gutter) pb-5 text-[0.9375rem] text-soft"
    >
      {permission === 'default' && (
        <button type="button" className="link" onClick={() => void Notification.requestPermission().then(setPermission)}>
          {t.notify}
        </button>
      )}
      {permission === 'granted' && <p>{t.notifyOn}</p>}
      {feed?.readAt && <p>{t.readAt(exact({ ms: feed.readAt, hasTime: true }, t.locale))}</p>}
      {feed && failed && <p role="status">{t.stale}</p>}
      <button type="button" className="link sm:ml-auto" onClick={toggleLang}>
        {t.otherLanguage}
      </button>
      {email ? (
        <button type="button" className="link" onClick={() => setEmail(() => '')}>
          {t.signOut}
        </button>
      ) : (
        <Link to="/login" className="link">
          {t.signIn}
        </Link>
      )}
    </footer>
  )
}
