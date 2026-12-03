import { type FormEvent, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { Logo } from './parts'
import { auebEmail, useEmail } from './session'
import { useText } from './text'

/** One question. Nobody needs it to look around, only to find a team. Then it takes you back there. */
export function Login() {
  const t = useText()
  const [, setEmail] = useEmail()
  const navigate = useNavigate()
  const { key, state } = useLocation() as { key: string; state: { from?: string; finding?: boolean } | null }
  const [wrong, setWrong] = useState(false)

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const email = auebEmail(String(new FormData(e.currentTarget).get('email') ?? ''))
    if (email) {
      setEmail(() => email)
      void navigate(state?.from ?? '/', { replace: true, viewTransition: true, state: { finding: state?.finding } })
      return
    }
    setWrong(true)
    e.currentTarget.querySelector('input')?.focus()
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
      <form noValidate onSubmit={submit} className="my-auto w-full max-w-sm pt-6">
        <h1>
          <Link to="/" viewTransition className="inline-block">
            <Logo className="size-24" />
            <span className="sr-only">cue</span>
          </Link>
        </h1>
        <label htmlFor="email" className="mt-10 block text-xl font-semibold">
          {t.yourEmail}
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="p3000000@aueb.gr"
          aria-invalid={wrong}
          aria-describedby="email-hint"
          onChange={() => setWrong(false)}
          className="field mt-3 text-lg"
        />
        <p id="email-hint" aria-live="polite" className={`mt-2 ${wrong ? 'font-semibold' : 'text-soft'}`}>
          {wrong ? t.wrongEmail : t.emailPreview}
        </p>
        <button type="submit" className="button mt-6 w-full">
          {t.enter}
        </button>
      </form>
    </main>
  )
}
