# cue — Product & Design Direction

## Product identity
**cue** is a calm, precision workspace for DMST students of one year. It answers three questions every week without scrolling through scattered Moodle pages:
1. **What needs attention right now?** Smart Overview: upcoming deadlines, active projects, and the 5 newest announcements across all courses.
2. **What is happening in each course?** One-click sidebar navigation to any individual course — showing only that course's project/deadlines and chronological announcements.
3. **Can I trust this date?** Any date inferred from a PDF or post (not a Moodle date field) is marked "unconfirmed" with the exact quote and page number, and the workspace always shows when the feed was last updated.

The data comes from Muse (an agent that reads Moodle) through a validated feed. cue never hosts course files or full texts.

## Visual direction
**Crisp Swiss / Linear precision.** Sharp 1px hairlines, cool monochrome surface hierarchy, surgical Ciel accent, always-visible concise summaries, and zero card-in-card clutter.

### Layout architecture
- **Desktop (`>= 64rem`):** Fixed-width left sidebar (`18rem`, `--sidebar` surface, `1px` right hairline) with `cue` brand + **Overview** + your **courses** (numbered `1`–`9` with live counts and keyboard shortcuts `0`–`9`). Right main workspace pane shows ONLY the selected view — zero duplication, crystal clear context.
- **Mobile / Tablet (`< 64rem`):** Clean sticky top bar with current view title + slide-down/horizontal workspace switcher so jumping between Overview and any course takes one tap.

### Palette & tokens (`frontend/src/styles.css`)
- **Ground (main canvas):** `#ffffff` (light) / `#111215` (dark)
- **Sidebar (quiet chrome):** `#f7f8fa` (light) / `#16181d` (dark)
- **Raised (hover / subtle surface):** `#eef2f6` (light) / `#1e2128` (dark)
- **Ink (primary text):** `#111318` (light) / `#f2f3f5` (dark)
- **Soft (secondary text):** `#4b5563` (light) / `#9ca3af` (dark)
- **Line (hairlines):** `#e2e6ec` (light) / `#272a33` (dark)
- **Accent (Ciel):** `#7ecdf2` (`--on-accent: #111318`) — surgical high-signal focus only: active sidebar indicator, required pill, imminent deadlines (<= 3 days), live status dot, active language pill.
- **Warning (inferred / stale):** `--warn-bg`, `--warn-border`, `--warn-ink` (warm amber, high contrast in both themes).

### Typography
- **Font family:** `Commissioner Variable` (full Greek + Latin, geometric humanist)
- **View title:** `clamp(1.5rem, 1.25rem + 0.9vw, 1.9375rem)`, weight `600`, `'FLAR' 100`, line-height `1.18`, tracking `-0.02em`
- **Section headers:** `0.8125rem` (`13px`) uppercase tracked micro-headers (`0.08em`) paired with `tabular-nums` counts
- **Body & summaries:** `1rem` (`16px`), line-height `1.52`, max measure `64ch`
- **Numerals:** `tabular-nums` for dates, counts, timestamps, and shortcut keys

### Radii, spacing & density
- **Base radius:** `0.375rem` (`6px`, `--radius`) for crisp Linear-grade geometry; `999px` for status pills
- **Touch targets:** minimum `2.75rem` (`44px`) on interactive buttons, nav items, and links

### Motion (`emil-design-eng`)
- **Curves:** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for UI transitions, `--glide: cubic-bezier(0.2, 0.8, 0.2, 1)` for logo draw and dark-mode reveal
- **Keyboard actions:** zero animation when switching views with `0`–`5`
- **Feedback:** `transform: scale(0.97)` on `:active` (`140ms var(--ease-out)`)
- **Hover gating:** `@media (hover: hover) and (pointer: fine)`
- **Reduced motion:** all movement disabled under `(prefers-reduced-motion: reduce)`
