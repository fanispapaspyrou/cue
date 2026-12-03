import { useState } from 'react'
import { useNavigate } from 'react-router'
import { askToInstall, installWay } from './install'
import { Logo } from './parts'
import { useApp } from './state'
import { useText } from './text'

/** The first visit: what cue is, and the two ways in. Seen once, and never in the installed app. */
export function Landing() {
  const t = useText()
  const { toggleLang } = useApp()
  const navigate = useNavigate()
  const [byHand, setByHand] = useState(false)
  return (
    <main tabIndex={-1} className="flex min-h-dvh flex-col px-(--gutter) pt-4 pb-6 outline-none sm:pb-10">
      <title>cue</title>
      <button type="button" className="link self-end py-2" onClick={toggleLang}>
        {t.otherLanguage}
      </button>
      <div className="my-auto flex flex-col gap-x-12 gap-y-8 py-6 [@media(height<32rem)]:gap-y-4 [@media(height<32rem)]:py-2 sm:flex-row-reverse sm:items-center sm:justify-between">
        <Logo className="size-28 shrink-0 max-sm:[@media(height<38rem)]:size-14 sm:size-[min(26vw,22rem,50vh)]" />
        <div className="max-w-2xl">
          <h1 className="landing-title font-semibold">
            <span className="sr-only">cue: </span>
            {t.landing.title}
          </h1>
          <p className="mt-5 max-w-md text-lg text-soft sm:text-xl [@media(height<32rem)]:mt-3 [@media(height<32rem)]:text-base">{t.landing.what}</p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6 [@media(height<32rem)]:mt-5 [@media(height<32rem)]:gap-y-1">
            <button type="button" className="button text-lg max-sm:min-h-13" onClick={() => setByHand(!askToInstall())}>
              {t.landing.download}
            </button>
            {/* A new visit to the same address, which is what shows home (start.tsx). */}
            <button
              type="button"
              className="link min-h-11 text-lg font-semibold whitespace-nowrap"
              onClick={() => void navigate('/', { replace: true, viewTransition: true })}
            >
              {t.landing.browser}
            </button>
          </div>
          <p role="status" className="mt-4 max-w-md">
            {byHand && <span className="appear block">{t.installBy[installWay()]}</span>}
          </p>
        </div>
      </div>
    </main>
  )
}
