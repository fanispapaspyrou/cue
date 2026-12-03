import type { Item } from './feed'
import { daysUntil } from './time'

/** Events and hackathons: what you may go to, as opposed to what you have to hand in. */
export type Opportunity = Exclude<Item, { section: 'projects' }>
export const isOpportunity = (item: Item): item is Opportunity => item.section !== 'projects'

export const kinds = ['events', 'hackathons'] as const
export type Kind = (typeof kinds)[number]

/** Narrowing filters, each read from what the listing itself says. */
export const extras = ['soon', 'free', 'online'] as const
export type Extra = (typeof extras)[number]

export interface Filter {
  words: string
  kind: Kind | null
  extras: Extra[]
}

/** Letters as you would type them in a hurry: no accents, no capitals, one kind of sigma. */
export const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ς', 'σ')

/** Both languages' words for it, so "hackathon" and "εκδήλωση" find things whatever the title says. */
const called: Record<Kind, string> = {
  events: 'event events εκδήλωση εκδηλώσεις',
  hackathons: 'hackathon hackathons χάκαθον διαγωνισμός',
}

function textOf(item: Opportunity): string {
  const more = item.section === 'events' ? [item.event.summary, item.event.price] : [item.hackathon.summary, item.hackathon.team, item.hackathon.prize]
  return fold([item.title, item.context, called[item.section], ...more].join(' '))
}

const isFree = (price: string) =>
  /δωρεαν|ελευθερη|\bfree\b|^\s*(0\s*€|€\s*0)\s*($|[^\d.,\s])/.test(price) && !/(μη|οχι|δεν ειναι) (δωρεαν|ελευθερη)|\bnot free\b/.test(price)

const passes: Record<Extra, (item: Opportunity, now: number) => boolean> = {
  soon: (item, now) => !item.over && (item.on || (item.next !== null && daysUntil(item.next.ms, now) < 7)),
  // Hackathons have no price in the data, so only events can say they are free.
  free: (item) => item.section === 'events' && isFree(fold(item.event.price)),
  online: (item) => /\bonline\b|διαδικτυ|\bzoom\b/.test(fold(item.context)),
}

/** Every word has to be somewhere in it, in any order and any field. */
export function matches(item: Opportunity, { words, kind, extras: on }: Filter, now: number): boolean {
  if (kind && item.section !== kind) return false
  if (!on.every((e) => passes[e](item, now))) return false
  const wanted = fold(words).split(/\s+/).filter(Boolean)
  if (wanted.length === 0) return true
  const text = textOf(item)
  return wanted.every((w) => text.includes(w))
}

/** The filter lives in the address, so going back from an event finds the same list. */
export function readFilter(params: URLSearchParams): Filter {
  return {
    words: params.get('q') ?? '',
    kind: kinds.find((k) => k === params.get('show')) ?? null,
    extras: extras.filter((e) => params.has(e)),
  }
}

export function writeFilter({ words, kind, extras: on }: Filter): URLSearchParams {
  const params = new URLSearchParams()
  if (words.trim()) params.set('q', words)
  if (kind) params.set('show', kind)
  for (const e of on) params.set(e, '1')
  return params
}
