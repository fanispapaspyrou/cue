import { type FormEvent, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { Logo } from './parts'
import { auebEmail, authEnabled, safeRedirectPath, sendMagicLink, useEmail, useSession } from './session'
import { useText } from './text'

/** Sign in with an @aueb.gr email (Supabase magic link when hosted; local preview otherwise). */
export function Login() {
  const t = useText()
  const [, setEmail] = useEmail()
  const session = useSession()
  const navigate = useNavigate()
  const { key, state } = useLocation() as { key: string; state: { from?: string; finding?: boolean } | null }
  const [wrong, setWrong] = useState(false)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sentTo, setSentTo] = useState('')

  const target = safeRedirectPath(state?.from)
  if (authEnabled && session.ready && session.token) {
    return <Navigate to={target} replace state={{ finding: state?.finding }} />
  }

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (sending) return
    const form = e.currentTarget
    const email = auebEmail(String(new FormData(form).get('email') ?? ''))
    if (!email) {
      setWrong(true)
      setFailed(false)
      form.querySelector('input')?.focus()
      return
    }
    if (!authEnabled) {
      setEmail(() => email)
      void navigate(target, { replace: true, viewTransition: true, state: { finding: state?.finding } })
      return
    }
    setSending(true)
    setFailed(false)
    const redirectTo = new URL(target, window.location.origin).toString()
    const { error } = await sendMagicLink(email, redirectTo)
    setSending(false)
    if (error) {
      setFailed(true)
      return
    }
    setSentTo(email)
  }

  return (
    <main tabIndex={-1} className="flex min-h-dvh flex-col items-center px-(--gutter) pt-4 pb-10 outline-none">
      <title>cue</title>
      {/* "default" is the first page of the visit, and /account sends you here at once: there may be
          nothing of cue's to go back to. */}
      <button
        type="button"
        className="link self-start py-2"
        onClick={() => void (key === 'default' || state?.from === '/account' ? navigate('/', { replace: true, viewTransition: true }) : navigate(-1))}
      >
        {t.goBack}
      </button>
      <div className="my-auto w-full max-w-sm pt-6">
        <Link to="/" viewTransition className="inline-block">
          <Logo className="size-24" />
          <span className="sr-only">cue</span>
        </Link>
        {sentTo ? (
          <div className="appear">
            <h1 className="mt-10 text-2xl font-semibold">{t.checkEmail}</h1>
            <p role="status" className="mt-3 text-lg text-soft">
              {t.checkEmailBody(sentTo)}
            </p>
            <button
              type="button"
              className="link mt-6"
              onClick={() => {
                setSentTo('')
                setFailed(false)
              }}
            >
              {t.useAnotherEmail}
            </button>
          </div>
        ) : (
          <form noValidate onSubmit={(e) => void submit(e)}>
            <h1 className="mt-10 text-xl font-semibold">
              <label htmlFor="email">{t.yourEmail}</label>
            </h1>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="p3000000@aueb.gr"
              aria-invalid={wrong || failed}
              aria-describedby="email-hint"
              onChange={() => {
                setWrong(false)
                setFailed(false)
              }}
              className="field mt-3 text-lg"
            />
            <p id="email-hint" aria-live="polite" className={`mt-2 ${wrong || failed ? 'font-semibold' : 'text-soft'}`}>
              {wrong ? t.wrongEmail : failed ? t.magicLinkFailed : authEnabled ? t.emailHint : t.emailPreview}
            </p>
            <button type="submit" disabled={sending} className="button mt-6 w-full">
              {authEnabled ? (sending ? t.sendingLink : t.sendLink) : t.enter}
            </button>
          </form>
        )}
      </div>
    </main>
  )
}
