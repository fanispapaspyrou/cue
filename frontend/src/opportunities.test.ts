import { expect, it } from 'vitest'
import { testEvents, testHackathons } from '../e2e/fixtures'
import { eventItem, hackathonItem } from './feed'
import { type Filter, isOpportunity, matches, readFilter, writeFilter } from './opportunities'
import { athensWall } from './time'

const date = new Date('2026-12-03T10:00:00Z')
const now = athensWall(date)
const all = [...testEvents(date).map((e) => eventItem(e, now)), ...testHackathons(date).map((h) => hackathonItem(h, now))].filter(isOpportunity)
const find = (filter: Partial<Filter>) => all.filter((i) => matches(i, { words: '', kind: null, extras: [], ...filter }, now)).map((i) => i.id)

it('finds words without accents or capitals, in any order and any field', () => {
  expect(find({ words: 'ΜΟΥΣΕΙΩΝ νυχτα' })).toEqual(['night-museums'])
  expect(find({ words: 'κυψελη' })).toEqual(['rooftop-cinema']) // place
  expect(find({ words: 'φοιτητες' })).toEqual(['night-museums']) // summary, with the other sigma
  expect(find({ words: 'πρακτικη' })).toEqual(['green-data']) // prize
  expect(find({ words: 'hackathon' })).toEqual(['city-hack', 'green-data'])
  expect(find({ words: '  ' })).toHaveLength(all.length)
  expect(find({ words: 'μουσείων κυψέλη' })).toEqual([])
})

it('narrows by kind, price, place and time, all at once', () => {
  expect(find({ kind: 'hackathons' })).toEqual(['city-hack', 'green-data'])
  expect(find({ extras: ['free'] })).toEqual(['night-museums', 'winter-run'])
  expect(find({ extras: ['online'] })).toEqual(['green-data'])
  expect(find({ extras: ['soon'] })).toEqual(['night-museums'])
  expect(find({ kind: 'hackathons', extras: ['free'] })).toEqual([])
})

it('knows free from not free, however it is written', () => {
  const free = (price: string) => {
    const item = eventItem({ ...testEvents(date)[0]!, price }, now)
    return isOpportunity(item) && matches(item, { words: '', kind: null, extras: ['free'] }, now)
  }
  for (const price of ['Δωρεάν', 'Είσοδος ελεύθερη', 'Ελεύθερη', 'Free entry', '0 €', '€0']) expect(free(price), price).toBe(true)
  for (const price of ['', '5 €', '€0.50', '0,50 €', 'Μη δωρεάν', 'Not free']) expect(free(price), price).toBe(false)
})

it('never calls something that is over one of the next 7 days', () => {
  const past = eventItem({ ...testEvents(date)[0]!, starts: '2026-06-01', ends: null }, now)
  expect(isOpportunity(past) && matches(past, { words: '', kind: null, extras: ['soon'] }, now)).toBe(false)
})

it('survives the trip through the address, and ignores what it does not know', () => {
  const filter: Filter = { words: 'νύχτα & μέρα', kind: 'events', extras: ['soon', 'free'] }
  expect(readFilter(new URLSearchParams(writeFilter(filter).toString()))).toEqual(filter)
  expect(readFilter(new URLSearchParams('show=projects&x=1'))).toEqual({ words: '', kind: null, extras: [] })
})
