import { CalendarClock, Download, Megaphone, Menu } from 'lucide-react'
import { type CSSProperties, type ReactNode, useEffect, useRef } from 'react'
import { type GlassNavGroup, LiquidGlassExpandableSidebar } from '@/components/ui/liquid-glass-expandable-sidebar'
import { askToInstall, installWay, useInstalled } from './install'
import type { Course } from './model'
import { say } from './note'
import { hrefAll, hrefCourse } from './route'
import { useText } from './text'
import { formatAgo, formatDateTime, parseIso } from './time'
import { Logo } from './ui'

interface ShellProps {
  courses: Course[]
  /** 'all:deadlines', 'all:announcements' or 'course:<id>'. */
  activeId: string
  activeIsPage: boolean
  generatedAt: string | null
  academicYear: string | null
  nowMs: number
  children: ReactNode
}

function Footer({ generatedAt, nowMs }: Pick<ShellProps, 'generatedAt' | 'nowMs'>) {
  const t = useText()
  const installed = useInstalled()
  const genMs = parseIso(generatedAt)
  return (
    <div className="flex min-h-11 items-center justify-between gap-2 pl-1">
      {genMs !== null && (
        <p className="text-soft" title={t.updatedExact(formatDateTime(genMs, t.locale))}>
          {t.updatedAgo(formatAgo(genMs, nowMs, t.locale))}
        </p>
      )}
      {!installed && (
        <button type="button" aria-label={t.install} title={t.install} onClick={() => askToInstall() || say(t.installHow[installWay()])}>
          <Download aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

export function Shell({ courses, activeId, activeIsPage, generatedAt, academicYear, nowMs, children }: ShellProps) {
  const t = useText()
  const drawer = useRef<HTMLDialogElement>(null)
  const groups: GlassNavGroup[] = [
    {
      label: 'cue',
      hideLabel: true,
      items: [
        { id: 'all:deadlines', label: t.deadlines, href: hrefAll('deadlines'), icon: <CalendarClock /> },
        { id: 'all:announcements', label: t.announcements, href: hrefAll('announcements'), icon: <Megaphone /> },
      ],
    },
    {
      label: t.coursesGroup,
      items: courses.map((c) => ({ id: `course:${c.id}`, label: c.shortName, href: hrefCourse(c.id), icon: c.initials, railIcon: true })),
    },
  ]
  const common = {
    groups,
    activeId,
    activeIsPage,
    label: t.navLabel,
    brand: 'cue',
    brandDetail: academicYear ?? undefined,
    brandIcon: <Logo />,
    toggleLabels: { collapse: t.collapse, expand: t.expand, close: t.closeMenu },
    footer: <Footer generatedAt={generatedAt} nowMs={nowMs} />,
  }

  // The drawer is hidden at desktop width; a modal left open there would block the whole page.
  useEffect(() => {
    const wide = matchMedia('(min-width: 64rem)')
    const close = () => wide.matches && drawer.current?.close()
    wide.addEventListener('change', close)
    return () => wide.removeEventListener('change', close)
  }, [])

  return (
    <div className="lg:flex lg:items-start">
      <div className="sticky top-0 hidden shrink-0 p-4 lg:block">
        <LiquidGlassExpandableSidebar {...common} />
      </div>

      <header className="topbar lg:hidden">
        <button type="button" className="tap" aria-label={t.openMenu} onClick={() => drawer.current?.showModal()}>
          <Menu aria-hidden="true" className="size-6" />
        </button>
        <a href={hrefAll()} className="flex items-center gap-2 text-xl font-bold tracking-tight">
          <Logo className="size-7" />
          cue
        </a>
      </header>

      <dialog ref={drawer} className="drawer lg:hidden" aria-label={t.navLabel}>
        <LiquidGlassExpandableSidebar
          {...common}
          expanded
          onClose={() => drawer.current?.close()}
          onNavigate={() => drawer.current?.close()}
          // Frosted harder than on desktop: here the page text sits right behind the links.
          glass={{ blur: 24, opacity: 0.7 }}
          style={{ '--gn-sidebar-inset': '24px' } as CSSProperties}
        />
        {/* After the menu, so opening it focuses the menu, not this. It covers the page behind
            (z-index -1 inside the dialog): a tap there closes it. Esc and the X do the same. */}
        <button type="button" tabIndex={-1} aria-hidden="true" className="drawer-scrim" onClick={() => drawer.current?.close()} />
      </dialog>

      {children}
    </div>
  )
}
