import { personalKeys, useEmail } from './session'
import { useApp } from './state'
import { useStored } from './stored'
import type { Person } from './types'

/** Which group I am in for each item: one I joined, or one I started. */
type Mine = Record<string, { joined: string } | { note: string }>

const without = (m: Mine, ids: string[]): Mine => Object.fromEntries(Object.entries(m).filter(([k]) => !ids.includes(k)))

const NOBODY: Person = { name: '', contact: '' }
const NONE: Mine = {}

/** Everything the UI knows about finding people. Groups come from the API, but there is nowhere to
 *  send yours yet, so what you do here stays in this browser. */
export function useGroups(itemId: string, aliases: string[] = []) {
  const { feed } = useApp()
  // Kept per address, so people sharing a computer do not mix up their teams. Not a lock: the address
  // is not checked yet (session.ts).
  const [email] = useEmail()
  const keys = personalKeys(email)
  const [me, setMe] = useStored(keys.me, NOBODY)
  const [mine, setMine] = useStored(keys.groups, NONE)

  const ids = [itemId, ...aliases]
  const groups = feed?.groups.filter((g) => ids.includes(g.item_id)) ?? []
  // A team joined before this project had a stable id is kept under its old one.
  const choice = mine[itemId] ?? aliases.map((a) => mine[a]).find(Boolean)
  const joined = choice && 'joined' in choice ? groups.find((g) => g.id === choice.joined) : undefined
  const started = choice && 'note' in choice ? choice : undefined

  return {
    signedIn: email !== '',
    me: me.contact ? me : { ...me, contact: email },
    setMe: (p: Person) => setMe(() => p),
    groups,
    joined,
    started,
    join: (groupId: string) => setMine((m) => ({ ...without(m, aliases), [itemId]: { joined: groupId } })),
    start: (note: string) => setMine((m) => ({ ...without(m, aliases), [itemId]: { note } })),
    leave: () => setMine((m) => without(m, ids)),
  }
}
