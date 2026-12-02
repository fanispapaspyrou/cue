# cue frontend

Not started yet (Phase 4 in [../docs/SPEC.md](../docs/SPEC.md)). Planned stack: TypeScript,
React, Vite, Tailwind. The UI should be minimal, calm and scannable: built for students with
ADHD and anyone overwhelmed by scattered course information.

## What to show

- A list of this year's projects across courses, soonest deadline first.
- One page per project: summary, instructions, deliverables, rules, grading, deadlines
  (with status), conflicts and open questions. Every item shows its source and links to the
  original on Moodle (`url`). Never host course files ourselves.
- Mark `verified: false` sources clearly ("quote not found in the source").
- Later: what changed since the last check (Phase 3), and a "Download .md" button.

## Data the backend produces today

Until the API exists (FastAPI, Phase 4; endpoints still to agree), the backend writes one JSON file
per course: `backend/data/courses/<id>-<short>/extraction.json`. That folder holds real course
content and must never be committed; build against a small made-up file in the same shape.

```jsonc
{
  "course": { "id": 47, "shortname": "InfIntro", "fullname": "Εισαγωγή στην Πληροφορική ..." },
  "generated": "2026-12-03T10:00:00+00:00",
  "academic_year": "2026-2027",
  "errors": [],                       // non-empty: projects/open_questions are [] or incomplete
  "models": { "screen": "claude-haiku-5-5", "assemble": "claude-opus-5-5" },
  "prompt_version": 1,
  "quotes": { "checked": 27, "unverified": 2 },
  "open_questions": ["Πότε είναι η τελική εξέταση;"],
  "projects": [
    {
      "title": "Εργασία Εξαμήνου (ομαδική)",
      "kind": "group_project",        // individual_assignment | exercise_set | presentation | exam | other
      "summary": "…",
      "instructions": [Item], "deliverables": [Item], "rules": [Item], "grading": [Item],
      "deadlines": [
        {
          "what": "Σχηματισμός ομάδων",
          "due": "2026-10-21T23:59",  // ISO, Athens time; null when not fixed yet
          "due_text": "Ομάδες μέχρι 21.10.2026 @ 23:59",
          "status": "confirmed",      // tentative | changed | unknown
          "sources": [Source]
        }
      ],
      "conflicts": ["…"]
    }
  ],
  "sources": [ /* every source with status, year and per-source facts (for debugging views) */ ]
}
```

`Item` is `{ "text": "…", "sources": [Source] }`. `Source` is:

```jsonc
{
  "source_id": "file:00 Activities/brief.pdf",
  "page": 3,          // where the quote is (page or slide; 1 for announcements)
  "quote": "…",       // exact words from the source
  "verified": true,   // the quote was found in the source text
  // Only when the source_id is known (absent if Claude cited something that does not exist):
  "title": "brief.pdf",
  "url": "https://edu.dmst.aueb.gr/…",  // original on Moodle; may be "": then show no link
  "date": 1791291900,                    // unix time (post date or file upload); 0 = unknown
  // Only when Claude cited a different page than where the quote really is:
  "cited_page": 1
}
```

`source_id` prefixes: `file:<path>` (a file), `post:<id>` (an announcement), `assign:<id>`
(a Moodle assignment), `page:<cmid>` (a Moodle page), `course:page` (the course page text).
Entries of the top-level `sources[]` list use the key `id` for the same value.

Text is mostly Greek: pick fonts with full Greek support.
