# cue — Product & Design Direction

## Product identity
**cue** is a calm, plain list of what DMST students of one year have to do. It answers three questions without scrolling through scattered Moodle pages:
1. **What is due?** The Προθεσμίες page: one card per project, soonest first, each saying "Προθεσμία: …" in words.
2. **What is happening?** Ανακοινώσεις lists every announcement; one tap on a course shows only that course, with the same two tabs.
3. **What exactly do I have to do, and can I trust the date?** One tap on a row opens the item: due date, the summary, the details (what to hand in, rules, how to submit, grading, team), "Open in Moodle" and "Copy for AI". A date read from a PDF or post is marked "Date not confirmed" with the exact quote.

The data comes from Muse (an agent that reads Moodle) through a validated feed. cue never hosts course files or full texts.

## Visual direction
**Plain and quiet, for a tired or distracted reader.** Decided 2026-12-13; replaces the dark "semester ruler" (M3b), which had too many visuals. One thing per line, one question per page, nothing that is only decoration: no charts, no colour dots, no pills, no day counts.

### Layout
- Desktop: a glass sidebar on the left (adapted from Liquid Glass Expandable Sidebar, MIT, Troy Lorents / Automate Flows): logo and year, "Προθεσμίες", "Ανακοινώσεις", then the courses; "Updated …" and install at the bottom. It collapses to a rail of course initials.
- Phone: a thin top bar with a menu button; the same sidebar opens as a drawer.
- Content is centred beside the sidebar (max `76rem`) as a grid of cards that fills the width. A card is white with a 1px hairline frame (radius `1.25rem`, "Animated Border", MIT): an indigo light travels around the frame on hover or focus, and stays on for the newest announcement of the last day: course name in indigo, title, then "Προθεσμία: …" with a calendar icon. No day counts. An item page is a centred reading column (max `46rem`).

### Colour and type
- Page `#f5f7fc` under a soft radial glow of `#c7d2fe` from the top (`components/ui/gradient-background.tsx`). Ink `#0f172a`, soft `#4a5568`, hairline `#dde3ee`.
- Accent indigo `#4338ca` for focus and selection. Meaning colours only: urgent red `#b42318` for "due in 3 days or less", amber `#8f4300` for "Date not confirmed" and stale warnings.
- Greek only: every label, summary and detail (decided 2026-12-13).
- One font: IBM Plex Sans (variable, Greek + Latin; chosen 2026-12-13 as clean and sharp), tabular numbers. Page title `1.875rem` (`2.25rem` desktop), section `1.25rem`, row title `1.0625rem`, everything else `1rem`.

### Shape and motion
- Radius `0.75rem` on controls, `24px` on the sidebar. Touch targets at least 44px.
- Motion only explains a change: the sidebar's selection light slides to the current link, the sidebar collapses with a GSAP Flip, the phone drawer slides in. Everything is off under reduced motion.
