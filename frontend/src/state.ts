import { createContext, use } from 'react'
import type { Feed, Item } from './feed'
import type { ChangeEvent } from './types'

export interface AppState {
  /** null while loading. */
  feed: Feed | null
  failed: boolean
  /** Set when there was no connection and this is the copy from last time: when it was loaded. */
  savedAt: number | null
  retry: () => void
  /** Now, on the Athens clock (see time.ts). */
  now: number
  /** The real time now, for "12 minutes ago". */
  date: Date
  isNew: (item: Item) => boolean
  isNewChange: (change: ChangeEvent) => boolean
  markOpened: (id: string) => void
  hiddenCourses: number[]
  isCourseVisible: (courseId: number) => boolean
  toggleCourse: (courseId: number) => void
  showAllCourses: () => void
  toggleLang: () => void
  /** "Not a project": gone from every list at once, with Undo. Needs `feed.capabilities.hide`. */
  hideProject: (projectId: string, title: string) => void
  /** Shows a hidden project again (Undo, or the hidden list on Projects). */
  unhideProject: (projectId: string) => Promise<void>
  /** Goes up on every hide and unhide, so the hidden list knows to read itself again. */
  hiddenRevision: number
}

export const AppContext = createContext<AppState | null>(null)

export function useApp(): AppState {
  const state = use(AppContext)
  if (!state) throw new Error('useApp outside App')
  return state
}
