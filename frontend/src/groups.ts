import { personalKeys, useEmail } from './session'
import { useApp } from './state'
import { useStored } from './stored'
import type { Person } from './types'

/** Which group I am in for each item: one I joined, or one I started. */
type Mine = Record<string, { joined: string } | { note: string }>

const NOBODY: Person = { name: '', contact: '' }
const NONE: Mine = {}

/** Everything the UI knows about finding people. Groups come from the API, but there is nowhere to
 *  send yours yet, so what you do here stays in this browser. */
export function useGroups(itemId: string) {
  const { feed } = useApp()
  // Kept per address, so people sharing a computer do not mix up their teams. Not a lock: the address
  // is not checked yet (session.ts).
  const [email] = useEmail()
  const keys = personalKeys(email)
  const [me, setMe] = useStored(keys.me, NOBODY)
  const [mine, setMine] = useStored(keys.groups, NONE)

  const groups = feed?.groups.filter((g) => g.item_id === itemId) ?? []
  const choice = mine[itemId]
  const joined = choice && 'joined' in choice ? groups.find((g) => g.id === choice.joined) : undefined
  const started = choice && 'note' in choice ? choice : undefined

  return {
    signedIn: email !== '',
    me: me.contact ? me : { ...me, contact: email },
    setMe: (p: Person) => setMe(() => p),
    groups,
    joined,
    started,
    join: (groupId: string) => setMine((m) => ({ ...m, [itemId]: { joined: groupId } })),
    start: (note: string) => setMine((m) => ({ ...m, [itemId]: { note } })),
    leave: () => setMine(({ [itemId]: _gone, ...rest }) => rest),
  }
}
