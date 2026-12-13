import type { CSSProperties, ReactNode } from 'react'

/**
 * Animated Border. MIT. Kevin Girelli (corsair-ui), via 21st.dev.
 * A hairline border with a light that travels around it: one rotating conic layer behind a 1px gap,
 * transform only. Adapted for cue: the light is off at rest and runs only while the surrounding
 * `.ab-host` is hovered or focused, or when `lit` is set. It holds still with reduced motion
 * (styles in styles.css, `.ab-*`).
 */
export function AnimatedBorder({
  lit = false,
  duration = 6,
  className = '',
  children,
}: {
  /** Keep the light running without hover, e.g. for the newest item. */
  lit?: boolean
  /** Seconds for one lap. */
  duration?: number
  className?: string
  children: ReactNode
}) {
  return (
    <span className={`ab ${className}`} data-lit={lit || undefined} style={{ '--ab-lap': `${duration}s` } as CSSProperties}>
      <span aria-hidden="true" className="ab-light" />
      <span className="ab-content">{children}</span>
    </span>
  )
}
