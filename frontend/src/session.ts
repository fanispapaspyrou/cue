import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useSyncExternalStore } from 'react'
import { clearSaved } from './saved'
import { forget, useStored } from './stored'

export const SUPABASE_STORAGE_KEY = 'cue.supabase.auth'

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
const supabaseKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim()

/** True when Supabase env vars are configured (hosted Vercel build). False for local `cue serve`. */
export const authEnabled = supabaseUrl !== '' && supabaseKey !== ''

export const supabase: SupabaseClient | null = authEnabled
  ? createClient(supabaseUrl, supabaseKey, {
      auth: {
        storageKey: SUPABASE_STORAGE_KEY,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null

export interface AuthState {
  /** False until the initial Supabase session lookup completes (always true in local mode). */
  ready: boolean
  email: string
  token: string | null
}

let state: AuthState = authEnabled ? { ready: false, email: '', token: null } : { ready: true, email: '', token: null }
const listeners = new Set<() => void>()

function publishState(next: AuthState) {
  if (state.ready === next.ready && state.email === next.email && state.token === next.token) return
  state = next
  for (const fn of listeners) fn()
}

function applySession(session: Session | null) {
  publishState({
    ready: true,
    email: (session?.user?.email ?? '').toLowerCase(),
    token: session?.access_token ?? null,
  })
}

if (supabase) {
  supabase.auth.onAuthStateChange((_event, session) => applySession(session))
  void supabase.auth.getSession().then(
    ({ data }) => applySession(data.session),
    () => applySession(null),
  )
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Reactive Supabase auth state (ready, email, access token). */
export function useSession(): AuthState {
  return useSyncExternalStore(subscribe, () => state)
}

/** The university address you are signed in with, or '' when signed out.
 *  In hosted mode this comes from the verified Supabase session; in local mode from localStorage. */
export function useEmail(): readonly [string, (update: (before: string) => string) => void] {
  const [local, setLocal] = useStored('cue.email', '')
  const session = useSession()
  const noop = useCallback((_update: (before: string) => string) => {}, [])
  return authEnabled ? ([session.email, noop] as const) : ([local, setLocal] as const)
}

/** Where what you do as this address is kept locally (groups.ts). */
export const personalKeys = (email: string) => ({ me: `cue.me ${email}`, groups: `cue.groups ${email}` })

/** Send a Supabase magic link to an @aueb.gr address. */
export async function sendMagicLink(email: string, redirectTo: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'sign-in is not configured' }
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: redirectTo },
  })
  return { error: error ? error.message : null }
}

/** Sign out and remove any cached course data from this browser. */
export async function signOut(): Promise<void> {
  await clearSaved()
  if (supabase) {
    const { error } = await supabase.auth.signOut().catch((err: unknown) => ({ error: err }))
    if (error) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    }
    try {
      localStorage.removeItem(SUPABASE_STORAGE_KEY)
    } catch {
      // Storage blocked.
    }
    applySession(null)
  } else {
    forget('cue.email')
  }
}

/** Delete the user's account. In hosted mode calls `DELETE /api/me` first so the Supabase user is
 *  removed before clearing local data; fails without clearing if the server rejects it. */
export async function deleteAccount(email: string, token: string | null = state.token): Promise<{ ok: boolean }> {
  if (authEnabled) {
    if (!token) return { ok: false }
    try {
      const res = await fetch('/api/me', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) return { ok: false }
    } catch {
      return { ok: false }
    }
  }
  const { me, groups } = personalKeys(email)
  forget(me, groups, 'cue.email', 'cue.hiddenCourses')
  await clearSaved()
  if (supabase) {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    try {
      localStorage.removeItem(SUPABASE_STORAGE_KEY)
    } catch {
      // Storage blocked.
    }
    applySession(null)
  }
  return { ok: true }
}

/** The address in its normal form, or null if it does not end in @aueb.gr. */
export function auebEmail(text: string): string | null {
  const email = text.trim().toLowerCase()
  return /^[^\s@]+@aueb\.gr$/.test(email) ? email : null
}

/** Only allow relative same-origin paths as post-login redirects. */
export function safeRedirectPath(from?: string): string {
  return from && from.startsWith('/') && !from.startsWith('//') ? from : '/'
}
