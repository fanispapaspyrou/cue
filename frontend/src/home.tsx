import { useState } from 'react'
import { Link } from 'react-router'
import { useApp } from './state'
import { type Section, sections } from './feed'
import { Account, BellButton, Context, Incomplete, Logo, NewMark, Nothing, NotReady, Row, Stale, ThemeButton, Title, When } from './parts'
import { askToInstall, installWay, useInstalled } from './install'
import { useText } from './text'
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
          <Link to="/calendar" viewTransition className="link font-semibold">
            {t.calendar}
          </Link>
          <BellButton />
          <ThemeButton />
          <Account />
        </div>
      </header>
      <Stale className="px-(--gutter) pt-4" />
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
          <Title item={lead} big as="h3" />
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
  const { feed, toggleLang } = useApp()
  return (
    <footer
      className="flex flex-wrap items-center gap-x-8 gap-y-3 px-(--gutter) pb-5 text-[0.9375rem] text-soft"
    >
      <Download />
      {feed?.readAt && <p>{t.readAt(exact({ ms: feed.readAt, hasTime: true }, t.locale))}</p>}
      <button type="button" className="link sm:ml-auto" onClick={toggleLang}>
        {t.otherLanguage}
      </button>
    </footer>
  )
}

/** Installs cue, or says how where the browser will not let a page do it. Gone once installed. */
function Download() {
  const t = useText()
  const installed = useInstalled()
  const [byHand, setByHand] = useState(false)
  if (installed) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <button type="button" className="button" onClick={() => setByHand(!askToInstall())}>
        {t.install}
      </button>
      <p role="status">{byHand && <span className="appear block text-ink">{t.installBy[installWay()]}</span>}</p>
    </div>
  )
}
