/** A soft cool glow from the top of the page, fading into the page colour. Fixed, so it stays
 *  put while the content scrolls. Colours are the --glow and --page tokens in styles.css. */
export function GradientBackground() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 bg-page [background:radial-gradient(125%_125%_at_50%_-50%,var(--glow)_40%,var(--page)_100%)]"
    />
  )
}
