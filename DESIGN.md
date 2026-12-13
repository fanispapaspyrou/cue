---
name: cue
description: Plain and quiet. One list of what is due, a glass sidebar, a cool light page.
colors:
  page: "#f5f7fc"
  glow: "#c7d2fe"
  ink: "#0f172a"
  soft: "#4a5568"
  line: "#dde3ee"
  accent: "#4338ca"
  urgent: "#b42318"
  unsure: "#8f4300"
typography:
  page-title: { fontFamily: "IBM Plex Sans Variable, system-ui, sans-serif", fontSize: "1.875rem", fontWeight: 700, letterSpacing: "-0.025em" }
  section-title: { fontFamily: "IBM Plex Sans Variable", fontSize: "1.25rem", fontWeight: 650 }
  row-title: { fontFamily: "IBM Plex Sans Variable", fontSize: "1.0625rem", fontWeight: 600 }
  body: { fontFamily: "IBM Plex Sans Variable", fontSize: "1rem", fontWeight: 400, lineHeight: 1.55 }
rounded:
  control: "0.75rem"
  sidebar: "24px"
---

# Design System: cue

Tokens live in `frontend/src/styles.css` (`@theme`); the direction is in `PRODUCT.md` (Visual direction).

- **Cards.** White, 1px hairline frame with a travelling indigo light on hover/focus (`src/components/ui/animated-border.tsx`), in a grid that fills the width: course name (indigo), title, "Προθεσμία: …" in words (red when 3 days or less). Announcements show two lines of the summary and how long ago.
- **Meaning colours only.** Red = due in 3 days or less. Amber = date not confirmed, or the feed may be out of date (shown as a note with a coloured line on its left). Indigo = focus and selection. All text is Greek.
- **Buttons.** Primary: ink fill, white text ("Open in Moodle", "Try again"). Secondary: white with a hairline ("Copy for AI").
- **Sidebar.** `src/components/ui/liquid-glass-expandable-sidebar.tsx`; its colours come from the `--color-card`, `--color-primary`, `--color-border` and `--color-glass-*` tokens.
- Rejected: the dark "semester ruler" (charts, course hues, mono numbers, pills, dot grid) and the earlier Swiss/Linear workspace.
