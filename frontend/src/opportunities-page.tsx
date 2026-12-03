import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router'
import { agenda } from './agenda'
import { type Extra, extras, type Filter, isOpportunity, type Kind, kinds, matches, readFilter, writeFilter } from './opportunities'
import { Heading, Incomplete, Nothing, NotReady, Page } from './parts'
import { Group, Rows } from './rows'
import { useApp } from './state'
import { useText } from './text'

/** Events and hackathons in one list, with a search and a few ways to make it shorter. */
export function OpportunitiesPage() {
  const t = useText()
  const { feed, now } = useApp()
  const [params, setParams] = useSearchParams()
  const filter = readFilter(params)
  // The address is ahead of this render when you press a filter and type at once, so change what it says.
  // At once (flushSync), or a checkbox would jump back for a moment.
  const change = (part: Partial<Filter>) =>
    setParams(writeFilter({ ...readFilter(new URLSearchParams(window.location.search)), ...part }), { replace: true, preventScrollReset: true, flushSync: true })

  const all = feed?.items.filter(isOpportunity) ?? []
  const ahead = all.filter((i) => !i.over)
  const anyKind = all.filter((i) => matches(i, { ...filter, kind: null }, now))
  const found = anyKind.filter((i) => !filter.kind || i.section === filter.kind)
  const shown = found.filter((i) => !i.over)
  const over = found.filter((i) => i.over)
  const count = (kind: Kind | null) => anyKind.filter((i) => !i.over && (!kind || i.section === kind)).length
  // A filter that can only empty the list is not offered, unless it is on and has to be turned off.
  const offered = extras.filter((e) => filter.extras.includes(e) || ahead.some((i) => matches(i, { words: '', kind: filter.kind, extras: [e] }, now)))
  const narrowed = filter.words.trim() !== '' || filter.extras.length > 0
  const toggle = (e: Extra) => change({ extras: filter.extras.includes(e) ? filter.extras.filter((x) => x !== e) : [...filter.extras, e] })

  return (
    <Page title={t.opportunities}>
      <Heading beside={feed && <Search words={filter.words} onChange={(words) => change({ words })} />}>{t.opportunities}</Heading>
      {!feed && <NotReady />}
      {feed && (
        <div className="filters">
          <div role="group" aria-label={t.kindFilter} className="segments">
            {[null, ...kinds].map((kind) => (
              <button key={kind ?? 'all'} type="button" aria-pressed={filter.kind === kind} className="segment" onClick={() => change({ kind })}>
                {kind ? t[kind] : t.all} <span className="segment-count">{count(kind)}</span>
              </button>
            ))}
          </div>
          {offered.map((e) => (
            <label key={e} className="check">
              <input type="checkbox" checked={filter.extras.includes(e)} onChange={() => toggle(e)} />
              {t.extras[e]}
            </label>
          ))}
          <p role="status" className="ml-auto text-soft max-sm:sr-only">
            {narrowed && t.found(shown.length)}
          </p>
        </div>
      )}
      {feed && shown.length === 0 && (narrowed && all.length > 0 ? <NoMatch onClear={() => change({ words: '', extras: [], kind: null })} /> : <Nothing section={filter.kind ?? 'opportunities'} />)}
      {agenda(shown, now, t).map((s) => (
        <Group key={s.key} name={s.name}>
          <Rows items={s.items} details />
        </Group>
      ))}
      {kinds.filter((k) => !filter.kind || k === filter.kind).map((k) => (
        <Incomplete key={k} section={k} />
      ))}
      {over.length > 0 && (
        <details className="mt-14">
          <summary className="link inline-block cursor-pointer text-soft">{t.past(over.length)}</summary>
          <div className="pt-4">
            <Rows items={over} details />
          </div>
        </details>
      )}
    </Page>
  )
}

/** The field keeps its own text, so typing never waits for the address bar. It only listens to the
 *  address when you are not typing: after going back, or pressing the tab again. */
function Search({ words, onChange }: { words: string; onChange: (words: string) => void }) {
  const t = useText()
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (field.current && field.current !== document.activeElement) field.current.value = words
  }, [words])
  return (
    <form role="search" className="search" onSubmit={(e) => { e.preventDefault(); field.current?.blur() }}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="11" cy="11" r="6.5" />
        <path d="m16 16 4.5 4.5" />
      </svg>
      <input
        ref={field}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        defaultValue={words}
        aria-label={t.search}
        placeholder={t.search}
        onChange={(e) => onChange(e.target.value)}
        className="field"
      />
    </form>
  )
}

function NoMatch({ onClear }: { onClear: () => void }) {
  const t = useText()
  return (
    <div className="py-10">
      <p className="text-xl font-semibold">{t.noMatch}</p>
      <button type="button" className="button plain mt-4" onClick={onClear}>
        {t.clearFilters}
      </button>
    </div>
  )
}
