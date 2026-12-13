import { useSyncExternalStore } from 'react'

/** Pages live in the URL hash so links, Back and reload all work:
 *  #/ deadlines · #/announcements · #/course/<id>[/announcements] · #/item/<feed item id> */
export type Tab = 'deadlines' | 'announcements'
export type Route =
  | { page: 'all'; tab: Tab }
  | { page: 'course'; courseId: number; tab: Tab }
  | { page: 'item'; itemId: string }

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/')
  if (parts[0] === 'course' && /^\d+$/.test(parts[1] ?? '')) {
    return { page: 'course', courseId: Number(parts[1]), tab: parts[2] === 'announcements' ? 'announcements' : 'deadlines' }
  }
  if (parts[0] === 'item' && parts[1]) {
    try {
      return { page: 'item', itemId: decodeURIComponent(parts.slice(1).join('/')) }
    } catch {
      // A broken escape: fall through to deadlines.
    }
  }
  return { page: 'all', tab: parts[0] === 'announcements' ? 'announcements' : 'deadlines' }
}

export const hrefAll = (tab: Tab = 'deadlines') => (tab === 'deadlines' ? '#/' : '#/announcements')
export const hrefCourse = (courseId: number, tab: Tab = 'deadlines') =>
  tab === 'deadlines' ? `#/course/${courseId}` : `#/course/${courseId}/announcements`
export const hrefItem = (itemId: string) => `#/item/${encodeURIComponent(itemId)}`

const subscribe = (listener: () => void) => {
  window.addEventListener('hashchange', listener)
  return () => window.removeEventListener('hashchange', listener)
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return parseRoute(hash)
}
