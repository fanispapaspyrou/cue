"""Score extraction.json files against hand-made labels: what must be kept, what must not.

Labels live in data/eval_labels.json (git-ignored with the rest of data/, since they name your
courses). Shape:

  {"courses": {"47": {"keep": [{"name": "Semester project", "match": ["εξαμηνου"],
                                 "obligation": "required"}],
                       "drop": [{"name": "Lab support", "match": ["γρηγορακακ"]}]}}}

A label matches a kept project when any `match` text (accents and case ignored) is in the
project's title or in the title of a source it cites. No API calls: it reads files only.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from cue.extract import course_dirs, fold
from cue.fetch import read_json


@dataclass
class CourseScore:
    name: str
    lines: list[str] = field(default_factory=list)
    failures: int = 0

    def ok(self, text: str) -> None:
        self.lines.append(f"  ok    {text}")

    def fail(self, text: str) -> None:
        self.failures += 1
        self.lines.append(f"  FAIL  {text}")


def _haystack(project: dict[str, Any], titles: dict[str, str]) -> str:
    parts = [str(project.get("title") or "")]
    # Version 4 proof fields, then the legacy ones (version 3 and before) for older files.
    for key in ("handin", "task_proof", "instructions", "deliverables"):
        for item in project.get(key) or []:
            for ref in item.get("sources") or []:
                parts.append(titles.get(str(ref.get("source_id")), str(ref.get("source_id"))))
    for ref in project.get("project_sources") or []:
        sid = str(ref.get("source_id"))
        parts.append(str(ref.get("title") or "") or titles.get(sid, sid))
    return fold(" | ".join(parts))


def _matches(label: dict[str, Any], hay: str) -> bool:
    return any(fold(str(m)) in hay for m in label.get("match") or [])


def score_course(extraction: dict[str, Any], label: dict[str, Any]) -> CourseScore:
    course = extraction.get("course") or {}
    score = CourseScore(f"{course.get('shortname', '?')} ({course.get('id', '?')})")
    if extraction.get("errors"):
        score.fail(f"extraction has errors: {extraction['errors']}")
        return score
    titles = {str(s.get("id")): str(s.get("title") or "") for s in extraction.get("sources") or []}
    projects = list(extraction.get("projects") or [])
    hays = [_haystack(p, titles) for p in projects]
    claimed: set[int] = set()

    for want in label.get("keep") or []:
        hits = [i for i, h in enumerate(hays) if _matches(want, h)]
        if not hits:
            score.fail(f"missing: {want['name']}")
            continue
        if len(hits) > 1:
            names = ", ".join(projects[i]["title"] for i in hits)
            score.fail(f"{want['name']} split into {len(hits)} projects: {names}")
        claimed.update(hits)
        got = projects[hits[0]]
        expected = want.get("obligation")
        if expected and got.get("obligation") != expected:
            score.fail(
                f"{want['name']}: obligation {got.get('obligation')!r}, expected {expected!r}"
            )
        else:
            extra = f", {got.get('obligation')}" if expected else ""
            score.ok(f"kept: {want['name']} -> {got['title']}{extra}")

    for drop in label.get("drop") or []:
        hits = [i for i, h in enumerate(hays) if _matches(drop, h)]
        if hits:
            claimed.update(hits)
            score.fail(f"should be left out: {drop['name']} -> {projects[hits[0]]['title']}")
        else:
            score.ok(f"left out: {drop['name']}")

    for i, p in enumerate(projects):
        if i not in claimed:
            score.fail(f"unexpected project (not in labels): {p['title']}")
    return score


def evaluate(data_dir: Path, labels_path: Path) -> list[CourseScore]:
    labels: dict[str, Any] = read_json(labels_path, {}).get("courses", {})
    scores: list[CourseScore] = []
    for cdir in course_dirs(data_dir):
        cid = cdir.name.split("-", 1)[0]
        if cid not in labels:
            continue
        extraction = read_json(cdir / "extraction.json", None)
        if extraction is None:
            s = CourseScore(cdir.name)
            s.fail("no extraction.json (run cue extract)")
            scores.append(s)
            continue
        scores.append(score_course(extraction, labels[cid]))
    return scores
