# cue — Product & Design Direction

## Product identity
**cue** is a **Semester Radar + AI Brief Pack** for AUEB DMST students.
It does not try to replace a professor's Moodle PDF — it solves three recurring weekly problems reliably:
1. **Course & Project Map:** Which of my courses have a project, is it required or optional, when/how do I hand it in, and where is the official brief on Moodle?
2. **AI Starter Pack:** One-click **Copy for AI** and **Download `.md`** packaging verified facts, deadlines, submission rules, and official Moodle links into a ready-to-paste brief for ChatGPT or Claude.
3. **Moodle Change Radar:** Deterministic tracking of every new file, replaced brief, edited announcement, and moved deadline — plus a unified **Opportunities** feed for Athens events and hackathons.

## Visual direction
Calm, editorial, scannable clarity built for students with ADHD and anyone overwhelmed by scattered Moodle pages.

### Palette & tokens (`frontend/src/styles.css`)
- **Ground:** `#ffffff` (light) / `#17181c` (dark)
- **Ink:** `#17181c` (light) / `#f1f1f3` (dark)
- **Soft (secondary text):** `#4a5560` (light) / `#b4b7c0` (dark)
- **Accent (Ciel):** `#7ecdf2` (`--on-accent: #17181c`) — reserved for high-signal focus: required status, imminent deadlines (<= 3 days), primary actions, active tab line, today, and "New" dots.
- **Line (hairlines):** `#cfe5f0` (light) / `#33353d` (dark)
- **Raised (quiet surface):** `#eaf6fd` (light) / `#24262c` (dark)
- **Derived status tokens:**
  - Required pill: `--accent` ground with `--on-accent` ink
  - Optional pill: `--raised` ground with `--ink` and `1px solid var(--line)`
  - Unclear pill: transparent ground with `--soft` ink and `1px dashed var(--soft)`

### Typography
- **Font family:** `Commissioner Variable` (full Greek + Latin, geometric humanist)
- **Display headings:** `clamp(1.625rem, 1.35rem + 1.1vw, 2.25rem)`, weight `600`, `'FLAR' 100`, line-height `1.18`, tracking `-0.012em`
- **Body copy:** `1.0625rem` (`17px`), line-height `1.5`, max reading measure `60ch`
- **Meta / secondary:** `0.9375rem` (`15px`) minimum for readable labels; `0.8125rem` (`13px`) only for uppercase/tabular micro-badges and tile months
- **Numerals:** `tabular-nums` for dates, counts, and timestamps

### Radii, spacing & density
- **Base radius:** `0.5rem` (`--radius`); pill radius `999px` for status tags & course filter chips
- **Page measure:** max `72rem`, responsive `--gutter` (`1.25rem` to `3rem`)
- **Touch targets:** minimum `2.75rem` (`44px`) on interactive buttons, pills, and links

### Motion (`emil-design-eng`)
- **Curves:** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for UI transitions, `--glide: cubic-bezier(0.2, 0.8, 0.2, 1)` for view transitions and disclosures
- **Feedback:** `transform: scale(0.97)` on `:active` (`140ms var(--ease-out)`) for all buttons and toggle chips
- **Hover gating:** hover elevation/tint gated where needed with `@media (hover: hover) and (pointer: fine)`
- **Reduced motion:** all movement and transitions disabled under `(prefers-reduced-motion: reduce)`
