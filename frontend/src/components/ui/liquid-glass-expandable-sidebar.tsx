import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { ArrowLeftToLine, ArrowRightFromLine, PanelsTopLeft, X } from 'lucide-react'
import { gsap } from 'gsap'
import { Flip } from 'gsap/Flip'
import { useGSAP } from '@gsap/react'

/**
 * Liquid Glass Expandable Sidebar. MIT. Troy Lorents / Automate Flows.
 * Trimmed for cue: no search, no account row, no selected dot, no badges, no dock variants.
 * A glass panel that collapses to an icon rail; the selection light slides to the current link.
 * Colours come from the host's --color-* tokens (styles.css). SVG refraction runs in Chromium only;
 * elsewhere the CSS glass stays.
 */
const navigationStyles = `
.gn-scope {
  --gn-card: var(--color-card, Canvas);
  --gn-ink: var(--color-card-foreground, var(--color-foreground, CanvasText));
  --gn-muted: color-mix(in srgb, var(--gn-ink) 78%, var(--gn-card));
  --gn-accent: var(--color-primary, Highlight);
  --gn-ring: var(--color-ring, Highlight);
  --gn-line: var(--color-border, color-mix(in srgb, var(--gn-ink) 25%, var(--gn-card)));
  --gn-tint: var(--gn-card);
  --gn-edge-light: var(--color-glass-highlight, Canvas);
  --gn-shadow: var(--color-glass-shadow, CanvasText);
  --gn-selection: color-mix(in srgb, var(--gn-accent) 12%, var(--gn-card));
  color: var(--gn-ink);
  font: inherit;
  min-inline-size: 0;
  max-inline-size: 100%;
}
.gn-scope *, .gn-scope *::before, .gn-scope *::after { box-sizing: border-box; }
.gn-scope [hidden] { display: none !important; }
.gn-scope a { color: inherit; text-decoration: none; }
.gn-scope button { font: inherit; color: inherit; cursor: pointer; }
.gn-scope :focus-visible { outline: 2px solid var(--gn-ring); outline-offset: -2px; }

.gn-material {
  --gn-scrim: 54%;
  --gn-face-light: 7%;
  background:
    linear-gradient(150deg, color-mix(in srgb, var(--gn-edge-light) var(--gn-face-light), transparent), transparent 44%),
    linear-gradient(color-mix(in srgb, var(--gn-card) var(--gn-scrim), transparent), color-mix(in srgb, var(--gn-card) var(--gn-scrim), transparent)),
    color-mix(in srgb, var(--gn-tint) calc(var(--gn-opacity) * 100%), transparent);
  -webkit-backdrop-filter: blur(var(--gn-blur)) saturate(var(--gn-saturation));
  backdrop-filter: blur(var(--gn-blur)) saturate(var(--gn-saturation)) var(--gn-displacement, blur(0px));
  mask-image: var(--gn-lens-mask, none);
  box-shadow:
    inset 0 0 0 .75px color-mix(in srgb, var(--gn-edge-light) calc(var(--gn-edge) * 48%), transparent),
    inset 0 1px 1px color-mix(in srgb, var(--gn-edge-light) calc(var(--gn-edge) * 92%), transparent),
    inset 0 -1px 1px color-mix(in srgb, var(--gn-edge-light) calc(var(--gn-edge) * 60%), transparent),
    inset 0 7px 10px -7px color-mix(in srgb, var(--gn-edge-light) calc(var(--gn-bend) * 60%), transparent),
    inset 0 -7px 10px -7px color-mix(in srgb, var(--gn-shadow) calc(var(--gn-bend) * 24%), transparent),
    0 12px 24px -15px color-mix(in srgb, var(--gn-shadow) 50%, transparent);
}
.gn-filter-defs { position: absolute; pointer-events: none; }

@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .gn-material { background: var(--gn-card); }
}
@media (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active) {
  .gn-material { background: var(--gn-card); backdrop-filter: none; -webkit-backdrop-filter: none; }
}
@media (forced-colors: active) {
  .gn-material { border: 1px solid CanvasText; box-shadow: none; }
}

.gn-sidebar {
  --gn-sidebar-limit: max(212px, calc(100svh - var(--gn-sidebar-inset, 32px)));
  position: relative;
  inline-size: 260px;
  max-inline-size: 100%;
  block-size: var(--gn-sidebar-limit);
  padding: 12px;
  border-radius: 24px;
  display: flex;
  flex-direction: column;
}
.gn-sidebar-surface {
  --gn-scrim: 66%;
  --gn-face-light: 4%;
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
}
.gn-sidebar > :not(.gn-sidebar-surface) { position: relative; }
.gn-sidebar[data-expanded="false"] { inline-size: 68px; padding-inline: 8px; }
.gn-sidebar :is(button, a) { min-block-size: 44px; min-inline-size: 44px; touch-action: manipulation; }
.gn-sidebar button {
  display: grid;
  place-items: center;
  background: transparent;
  border: 0;
  border-radius: 12px;
  inline-size: 44px;
  padding: 0;
  flex: 0 0 44px;
}
.gn-sidebar :is(button, a):hover { background: color-mix(in srgb, var(--gn-card) 45%, transparent); }
.gn-sidebar svg { inline-size: 18px; block-size: 18px; stroke-width: 1.8; flex: none; }

.gn-sidebar-brand { display: flex; align-items: center; gap: 10px; padding: 2px 0 14px 4px; flex-shrink: 0; }
.gn-sidebar-brand button { margin-inline-start: auto; }
.gn-sidebar[data-expanded="false"] .gn-sidebar-brand { flex-direction: column; gap: 6px; padding-inline-start: 0; }
.gn-sidebar[data-expanded="false"] .gn-sidebar-brand button { margin: 0; }
.gn-sidebar-mark { display: grid; place-items: center; flex: none; inline-size: 36px; block-size: 36px; }
.gn-sidebar-mark svg { inline-size: 28px; block-size: 28px; }
.gn-sidebar-brand-copy { min-inline-size: 0; }
.gn-sidebar-brand-copy strong { display: block; font-size: 1.25rem; font-weight: 700; letter-spacing: -0.02em; line-height: 1.1; }
.gn-sidebar-brand-copy small { display: block; margin-block-start: 2px; color: var(--gn-muted); font-size: .875rem; white-space: nowrap; }

.gn-sidebar-body {
  position: relative;
  flex: 1 1 auto;
  min-block-size: 0;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--gn-ink) 28%, transparent) transparent;
}
.gn-sidebar[data-expanded="false"] .gn-sidebar-body { overflow: visible; }
.gn-sidebar-selection {
  position: absolute;
  inset: 0 0 auto;
  height: 44px;
  opacity: 0;
  border-radius: 14px;
  pointer-events: none;
  background: color-mix(in srgb, var(--gn-card) calc(var(--gn-strength) * 92%), transparent);
  box-shadow:
    inset 0 1px 1px color-mix(in srgb, var(--gn-edge-light) calc(var(--gn-strength) * 60%), transparent),
    0 1px 3px color-mix(in srgb, var(--gn-shadow) 10%, transparent);
}
.gn-sidebar-group + .gn-sidebar-group { margin-block-start: 14px; }
.gn-sidebar-group p { margin: 0 10px 4px; color: var(--gn-muted); font-size: 1rem; font-weight: 500; }
.gn-sidebar[data-expanded="false"] .gn-sidebar-group + .gn-sidebar-group { padding-block-start: 10px; border-block-start: 1px solid var(--gn-line); }
.gn-sidebar-group ul { list-style: none; margin: 0; padding: 0; }
.gn-sidebar-row a { display: flex; align-items: center; position: relative; gap: 10px; padding-inline: 10px; border-radius: 14px; min-inline-size: 0; }
.gn-sidebar-icon { display: grid; place-items: center; flex: 0 0 22px; font-size: .8125rem; font-weight: 650; letter-spacing: -0.02em; color: var(--gn-muted); }
.gn-sidebar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 1rem; }
.gn-sidebar a[data-selected="true"] { font-weight: 650; }
.gn-sidebar a[data-selected="true"] .gn-sidebar-icon { color: var(--gn-ink); }
.gn-sidebar-footer { flex-shrink: 0; margin-block-start: 12px; padding-block-start: 10px; border-block-start: 1px solid var(--gn-line); }
.gn-sidebar[data-expanded="false"] .gn-sidebar-footer { display: none; }
.gn-sidebar[data-expanded="false"] .gn-sidebar-row a { justify-content: center; padding-inline: 0; }
.gn-sidebar[data-expanded="false"] .gn-sidebar-label {
  display: none;
  position: absolute;
  inset-inline-start: calc(100% + 10px);
  z-index: 2;
  inline-size: max-content;
  max-inline-size: 220px;
  padding: 6px 10px;
  background: var(--gn-card);
  border-radius: 8px;
  box-shadow: 0 4px 12px color-mix(in srgb, var(--gn-shadow) 18%, transparent);
}
.gn-sidebar[data-expanded="false"] a:is(:hover, :focus-visible) .gn-sidebar-label { display: block; }

@media (forced-colors: active) {
  .gn-sidebar a { color: LinkText; }
  .gn-sidebar a[data-selected="true"] { border: 1px solid Highlight; }
}
`

const clamp = (value = 1) => (Number.isFinite(value) ? Math.max(0, Math.min(1.5, value)) : 1)
const range = (value: number | undefined, fallback: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback

const clearGlass = { blur: 2, opacity: 0.08, saturation: 1.3, edge: 0.85, distortion: 20 }

export type GlassSettings = { blur: number; opacity: number; saturation: number; tint: string; edge: number; distortion: number }

export type GlassNavItem = {
  id: string
  label: string
  href: string
  icon: ReactNode
  /** Show the icon only in the collapsed rail (for text marks such as course initials). */
  railIcon?: boolean
}
export type GlassNavGroup = { label: string; items: GlassNavItem[]; hideLabel?: boolean }

function useReducedMotion(motion: boolean) {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return reduced || !motion
}

const svgNamespace = 'http://www.w3.org/2000/svg'

function roundedDistance(x: number, y: number, halfWidth: number, halfHeight: number, radius: number) {
  const dx = Math.abs(x) - halfWidth + radius
  const dy = Math.abs(y) - halfHeight + radius
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius
}

/** Builds an edge displacement map from the measured panel, rebuilt after a resize. */
function useRefraction(scope: RefObject<HTMLDivElement | null>, distortion: number) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  useEffect(() => {
    const root = scope.current
    const svgBackdrop = /Chrome|Chromium|Edg/.test(navigator.userAgent) && !/CriOS/.test(navigator.userAgent)
    if (!root || distortion === 0 || !svgBackdrop || !CSS.supports('backdrop-filter', 'url(#lens)')) return

    const preference = window.matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)')
    const svg = document.createElementNS(svgNamespace, 'svg')
    svg.setAttribute('class', 'gn-filter-defs')
    svg.setAttribute('width', '0')
    svg.setAttribute('height', '0')
    svg.setAttribute('aria-hidden', 'true')
    const definitions = document.createElementNS(svgNamespace, 'defs')
    svg.append(definitions)
    root.append(svg)

    let frame = 0
    const surfaces = Array.from(root.querySelectorAll<HTMLElement>('[data-gn-lens]'))
    const signatures = new Map<HTMLElement, string>()
    const clear = (surface: HTMLElement) => {
      surface.style.removeProperty('--gn-displacement')
      surface.style.removeProperty('--gn-lens-mask')
      signatures.delete(surface)
    }
    const attributes = (element: SVGElement, values: Record<string, string>) => {
      for (const [key, value] of Object.entries(values)) element.setAttribute(key, value)
    }

    function build() {
      frame = 0
      for (const [index, surface] of surfaces.entries()) {
        if (preference.matches || !surface.offsetWidth || !surface.offsetHeight) {
          clear(surface)
          continue
        }
        const width = surface.offsetWidth
        const height = surface.offsetHeight
        const radius = Math.min(parseFloat(getComputedStyle(surface).borderTopLeftRadius) || 24, width / 2, height / 2)
        const signature = [width, height, radius].join(':')
        if (signatures.get(surface) === signature) continue

        const map = document.createElement('canvas')
        map.width = Math.min(224, Math.ceil(width / 2))
        map.height = Math.min(256, Math.ceil(height / 2))
        const ctx = map.getContext('2d')
        if (!ctx) continue
        const image = ctx.createImageData(map.width, map.height)
        const bevel = Math.min(18, height / 4)
        const distance = (x: number, y: number) => roundedDistance(x - width / 2, y - height / 2, width / 2, height / 2, radius)
        for (let row = 0; row < map.height; row++) {
          for (let column = 0; column < map.width; column++) {
            const x = ((column + 0.5) * width) / map.width
            const y = ((row + 0.5) * height) / map.height
            const d = distance(x, y)
            const bend = d < 0 ? Math.sin(Math.min(1, -d / bevel) * Math.PI) : 0
            const dx = distance(x + 1, y) - distance(x - 1, y)
            const dy = distance(x, y + 1) - distance(x, y - 1)
            const length = Math.hypot(dx, dy) || 1
            const pixel = (row * map.width + column) * 4
            image.data[pixel] = 128 + (dx / length) * bend * 110
            image.data[pixel + 1] = 128 + (dy / length) * bend * 110
            image.data[pixel + 2] = 128
            image.data[pixel + 3] = 255
          }
        }
        ctx.putImageData(image, 0, 0)

        const filterId = `gn-optics-${id}-${index}`
        const maskId = `${filterId}-boundary`
        const filter = document.createElementNS(svgNamespace, 'filter')
        const lens = document.createElementNS(svgNamespace, 'feImage')
        const displacement = document.createElementNS(svgNamespace, 'feDisplacementMap')
        attributes(filter, { id: filterId, x: '0', y: '0', width: '100%', height: '100%', 'color-interpolation-filters': 'sRGB' })
        attributes(lens, { href: map.toDataURL(), width: '100%', height: '100%', preserveAspectRatio: 'none', result: 'lens' })
        attributes(displacement, { in: 'SourceGraphic', in2: 'lens', scale: String(distortion), xChannelSelector: 'R', yChannelSelector: 'G' })
        filter.append(lens, displacement)
        definitions.querySelector(`#${filterId}`)?.remove()
        definitions.append(filter)

        // Mask the result, including pixels displaced past a rounded corner.
        definitions.querySelector(`#${maskId}`)?.remove()
        const bounds = document.createElementNS(svgNamespace, 'mask')
        const shape = document.createElementNS(svgNamespace, 'rect')
        attributes(bounds, { id: maskId, maskUnits: 'userSpaceOnUse', maskContentUnits: 'userSpaceOnUse', x: '0', y: '0', width: String(width), height: String(height) })
        attributes(shape, { width: String(width), height: String(height), rx: String(radius), fill: 'white' })
        bounds.append(shape)
        definitions.append(bounds)
        surface.style.setProperty('--gn-lens-mask', `url(#${maskId})`)
        surface.style.setProperty('--gn-displacement', `url(#${filterId})`)
        signatures.set(surface, signature)
      }
    }

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(build)
    }
    const observer = new ResizeObserver(schedule)
    surfaces.forEach((surface) => observer.observe(surface))
    preference.addEventListener('change', schedule)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      preference.removeEventListener('change', schedule)
      surfaces.forEach(clear)
      svg.remove()
    }
  }, [scope, id, distortion])
}

gsap.registerPlugin(Flip, useGSAP)

export type ExpandableGlassSidebarProps = {
  groups: GlassNavGroup[]
  /** The current route's item id. */
  activeId?: string
  /** False when the current page sits below `activeId` (an item inside a course): aria-current="location". */
  activeIsPage?: boolean
  /** Accessible name of the <nav>. */
  label: string
  brand: string
  brandDetail?: string
  brandIcon?: ReactNode
  /** Shown under the links while expanded. */
  footer?: ReactNode
  expanded?: boolean
  defaultExpanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  /** With this, the header button closes (a drawer) instead of collapsing to the rail. */
  onClose?: () => void
  toggleLabels: { collapse: string; expand: string; close: string }
  onNavigate?: (item: GlassNavItem, event: MouseEvent<HTMLAnchorElement>) => void
  glass?: Partial<GlassSettings>
  motion?: boolean
  selectionLight?: number
  style?: CSSProperties
}

export function LiquidGlassExpandableSidebar({
  groups,
  activeId,
  activeIsPage = true,
  label,
  brand,
  brandDetail,
  brandIcon,
  footer,
  expanded: controlled,
  defaultExpanded = true,
  onExpandedChange,
  onClose,
  toggleLabels,
  onNavigate,
  glass,
  motion = true,
  selectionLight = 1,
  style,
}: ExpandableGlassSidebarProps) {
  const [localExpanded, setLocalExpanded] = useState(defaultExpanded)
  const expanded = controlled ?? localExpanded
  const scope = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const marker = useRef<HTMLDivElement>(null)
  const bodyId = useId()
  const flip = useRef<ReturnType<typeof Flip.getState> | null>(null)
  const reduced = useReducedMotion(motion)

  const distortion = range(glass?.distortion, clearGlass.distortion, 0, 60)
  useRefraction(scope, distortion)

  const toggle = () => {
    if (onClose) return onClose()
    if (root.current && !reduced) flip.current = Flip.getState(root.current)
    if (controlled === undefined) setLocalExpanded(!expanded)
    onExpandedChange?.(!expanded)
  }

  useGSAP(
    () => {
      const snapshot = flip.current
      flip.current = null
      if (snapshot && root.current && !reduced) {
        Flip.from(snapshot, { targets: root.current, duration: 0.45, ease: 'power2.inOut', scale: false })
      } else if (reduced && root.current) {
        Flip.killFlipsOf(root.current, true)
      }
    },
    { scope: root, dependencies: [expanded, reduced] },
  )

  // The selection light slides to the current link.
  useGSAP(
    (context) => {
      const list = body.current
      const light = marker.current
      if (!list || !light) return
      let tween: gsap.core.Tween | undefined
      const update = () => {
        const selected = list.querySelector<HTMLElement>('[data-selected="true"]')
        tween?.kill()
        if (!selected) {
          light.style.opacity = '0'
          return
        }
        let top = 0
        for (let node: HTMLElement | null = selected; node && node !== list; node = node.offsetParent as HTMLElement | null) top += node.offsetTop
        const animate = !reduced && light.style.opacity === '1'
        context.ignore(() => {
          tween = gsap.to(light, { y: top, height: selected.offsetHeight, opacity: 1, duration: animate ? 0.35 : 0, ease: 'power2.out' })
        })
      }
      update()
      const resize = new ResizeObserver(update)
      resize.observe(list)
      return () => {
        resize.disconnect()
        tween?.kill()
      }
    },
    { scope: root, dependencies: [activeId, expanded, groups, reduced], revertOnUpdate: true },
  )

  const materialStyle = {
    '--gn-blur': `${range(glass?.blur, clearGlass.blur, 0, 40)}px`,
    '--gn-opacity': range(glass?.opacity, clearGlass.opacity, 0.04, 0.95),
    '--gn-saturation': range(glass?.saturation, clearGlass.saturation, 0.5, 2),
    '--gn-edge': range(glass?.edge, clearGlass.edge, 0, 1),
    '--gn-bend': distortion / 60,
    ...(glass?.tint ? { '--gn-tint': glass.tint } : {}),
    ...style,
  } as CSSProperties

  return (
    <div ref={scope} className="gn-scope" style={materialStyle}>
      <style>{navigationStyles}</style>
      <nav className="gn-sidebar" ref={root} data-expanded={expanded} aria-label={label} style={{ '--gn-strength': clamp(selectionLight) } as CSSProperties}>
        <div className="gn-sidebar-surface gn-material" data-gn-lens="sidebar" aria-hidden="true" />
        <div className="gn-sidebar-brand">
          <span className="gn-sidebar-mark" aria-hidden="true">
            {brandIcon ?? <PanelsTopLeft />}
          </span>
          {expanded && (
            <div className="gn-sidebar-brand-copy">
              <strong>{brand}</strong>
              {brandDetail && <small>{brandDetail}</small>}
            </div>
          )}
          <button
            type="button"
            aria-expanded={onClose ? undefined : expanded}
            aria-controls={onClose ? undefined : bodyId}
            aria-label={onClose ? toggleLabels.close : expanded ? toggleLabels.collapse : toggleLabels.expand}
            title={onClose ? toggleLabels.close : expanded ? toggleLabels.collapse : toggleLabels.expand}
            onClick={toggle}
          >
            {onClose ? <X aria-hidden="true" /> : expanded ? <ArrowLeftToLine aria-hidden="true" /> : <ArrowRightFromLine aria-hidden="true" />}
          </button>
        </div>
        <div className="gn-sidebar-body" ref={body} id={bodyId}>
          <div className="gn-sidebar-selection" ref={marker} aria-hidden="true" />
          {groups
            .filter((group) => group.items.length > 0)
            .map((group) => (
              <div className="gn-sidebar-group" key={group.label}>
                {expanded && !group.hideLabel && <p>{group.label}</p>}
                <ul aria-label={group.label}>
                  {group.items.map((item) => {
                    const current = item.id === activeId
                    return (
                      <li key={item.id} className="gn-sidebar-row">
                        <a
                          href={item.href}
                          data-selected={current}
                          aria-label={item.label}
                          aria-current={current ? (activeIsPage ? 'page' : 'location') : undefined}
                          onClick={(event) => onNavigate?.(item, event)}
                        >
                          {(!item.railIcon || !expanded) && (
                            <span className="gn-sidebar-icon" aria-hidden="true">
                              {item.icon}
                            </span>
                          )}
                          <span className="gn-sidebar-label" aria-hidden="true">
                            {item.label}
                          </span>
                        </a>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
        </div>
        {footer && <div className="gn-sidebar-footer">{footer}</div>}
      </nav>
    </div>
  )
}

export default LiquidGlassExpandableSidebar
