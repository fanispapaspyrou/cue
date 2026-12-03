import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useGroups } from './groups'
import { useText } from './text'
import type { Person } from './types'

type Step = { at: 'closed' } | { at: 'list' } | { at: 'join'; groupId: string } | { at: 'start' }

/** Find a team, or people to go with. One button until you ask for more. */
export function Together({ itemId, aliases = [], event }: { itemId: string; aliases?: string[]; event: boolean }) {
  const t = useText()
  const { signedIn, me, setMe, groups, joined, started, join, start, leave } = useGroups(itemId, aliases)
  const navigate = useNavigate()
  const location = useLocation() as { pathname: string; state: { finding?: boolean } | null }
  // Back from signing in: carry on where you were.
  const [step, setStep] = useState<Step>({ at: location.state?.finding ? 'list' : 'closed' })
  /** Looking is open to everyone. Being in a team needs a name behind it. */
  const signedInOnly = (action: () => void) =>
    signedIn ? action() : void navigate('/login', { viewTransition: true, state: { from: location.pathname, finding: true } })
  const names = (people: Person[]) =>
    new Intl.ListFormat(t.locale, { type: 'conjunction' }).format(people.map((p) => p.name))

  if (joined || started) {
    return (
      <div key="in" className="appear mt-8" role="status">
        <p className="text-xl font-semibold">{joined ? t.joined : t.started}</p>
        {joined && (
          <ul className="mt-2 text-lg">
            {joined.people.map((p) => (
              <li key={p.name}>
                {p.name} <Contact text={p.contact} />
              </li>
            ))}
          </ul>
        )}
        {started?.note && <p className="mt-2 text-lg">{started.note}</p>}
        <p className="mt-3 text-soft">{t.onlyHere}</p>
        <button
          type="button"
          className="link mt-3"
          onClick={() => {
            leave()
            setStep({ at: 'list' })
          }}
        >
          {joined ? t.leave : t.takeDown}
        </button>
      </div>
    )
  }

  if (step.at === 'closed') {
    return (
      <div key="closed" className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button type="button" className="button" onClick={() => setStep({ at: 'list' })}>
          {event ? t.findPeople : t.findTeam}
        </button>
        {groups.length > 0 && (
          <span className="text-soft">{event ? t.groupsLooking(groups.length) : t.teamsLooking(groups.length)}</span>
        )}
      </div>
    )
  }

  if (step.at === 'list') {
    const knowsMe = me.name !== '' && me.contact !== ''
    return (
      <div key="list" className="appear mt-8">
        {groups.length === 0 && <p className="text-lg">{t.nobodyYet}</p>}
        <ul className="space-y-6">
          {groups.map((g) => (
            <li key={g.id} className="flex items-start justify-between gap-6">
              <div className="text-lg">
                <p className="font-semibold">{names(g.people)}</p>
                <p>{g.note}</p>
              </div>
              <button
                type="button"
                className="button"
                aria-label={`${t.join}: ${names(g.people)}`}
                onClick={() => signedInOnly(() => (knowsMe ? join(g.id) : setStep({ at: 'join', groupId: g.id })))}
              >
                {t.join}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="link mt-6" onClick={() => signedInOnly(() => setStep({ at: 'start' }))}>
          {event ? t.startGroup : t.startTeam}
        </button>
      </div>
    )
  }

  return (
    <AboutMe
      me={me}
      withNote={step.at === 'start'}
      action={step.at === 'join' ? t.join : event ? t.startGroup : t.startTeam}
      onCancel={() => setStep({ at: 'list' })}
      onDone={(person, note) => {
        setMe(person)
        if (step.at === 'join') join(step.groupId)
        else start(note)
      }}
    />
  )
}

function Contact({ text }: { text: string }) {
  return /^\S+@\S+\.\S+$/.test(text) ? (
    <a className="link" href={`mailto:${text}`}>
      {text}
    </a>
  ) : (
    <span>{text}</span>
  )
}

function AboutMe(props: {
  me: Person
  withNote: boolean
  action: string
  onCancel: () => void
  onDone: (me: Person, note: string) => void
}) {
  const t = useText()
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => form.current?.querySelector('input')?.focus(), [])

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const get = (k: string) => String(data.get(k) ?? '').trim()
    props.onDone({ name: get('name'), contact: get('contact') }, get('note'))
  }

  return (
    <form ref={form} onSubmit={submit} className="appear mt-8 max-w-md space-y-5">
      {props.withNote && <Field name="note" label={t.yourNote} hint={t.noteHint} required={false} />}
      <Field name="name" label={t.yourName} value={props.me.name} autoComplete="given-name" />
      <Field name="contact" label={t.yourContact} hint={t.contactHint} value={props.me.contact} />
      <p className="text-soft">{t.onlyHere}</p>
      <div className="flex items-center gap-6">
        <button type="submit" className="button">
          {props.action}
        </button>
        <button type="button" className="link" onClick={props.onCancel}>
          {t.cancel}
        </button>
      </div>
    </form>
  )
}

function Field(props: {
  name: string
  label: string
  hint?: string
  value?: string
  autoComplete?: string
  required?: boolean
}) {
  const hintId = `${props.name}-hint`
  return (
    <div>
      <label htmlFor={props.name} className="font-semibold">
        {props.label}
      </label>
      <input
        id={props.name}
        name={props.name}
        defaultValue={props.value}
        autoComplete={props.autoComplete ?? 'off'}
        required={props.required ?? true}
        pattern={props.required === false ? undefined : '.*\\S.*'}
        maxLength={200}
        aria-describedby={props.hint ? hintId : undefined}
        className="field mt-1.5"
      />
      {props.hint && (
        <p id={hintId} className="mt-1 text-[0.9375rem] text-soft">
          {props.hint}
        </p>
      )}
    </div>
  )
}
