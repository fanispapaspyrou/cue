import { forget, useStored } from './stored'

/** The university address you came in with, or '' when signed out. This only remembers who is using
 *  this browser. It proves nothing until a server sends a link to the address (SPEC, Phase 5). */
export const useEmail = () => useStored('cue.email', '')

/** Where what you do as this address is kept (groups.ts). */
export const personalKeys = (email: string) => ({ me: `cue.me ${email}`, groups: `cue.groups ${email}` })

/** Everything cue has about you is in this browser, so this is all of it. Once the server has accounts,
 *  it must delete its copy first (README, "Proposed API"). */
export function deleteAccount(email: string) {
  const { me, groups } = personalKeys(email)
  forget(me, groups, 'cue.email')
}

/** The address in its normal form, or null if it is not from AUEB (aueb.gr or a part of it). */
export function auebEmail(text: string): string | null {
  const email = text.trim().toLowerCase()
  return /^[^\s@]+@([a-z0-9-]+\.)*aueb\.gr$/.test(email) ? email : null
}
