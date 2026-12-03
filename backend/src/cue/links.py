"""Follow links in course text to pages on university hosts.

Teachers sometimes put the actual task outside Moodle: a section links to "Περιεχόμενα οπτικού
υλικού" on prometheus.dmst.aueb.gr, and that .txt or HTML page says what to do. Extraction can only
judge what it can read, so fetch keeps a copy of those pages.

Limits, on purpose: only *.aueb.gr hosts other than Moodle itself (no token ever leaves Moodle),
one level deep, text/HTML/PDF only, at most MAX_BYTES each and MAX_LINKS per course, sequential
with the client's delay, and conditional requests so an unchanged page is not downloaded again.
"""

from __future__ import annotations

import hashlib
import html
import re
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import urldefrag, urlsplit

import httpx

from cue.fetch import read_json, sanitize, write_json

ALLOWED_HOST_SUFFIX = ".aueb.gr"
MAX_BYTES = 5_000_000
MAX_LINKS = 60
# Media, archives and code: never instructions we can read, and often large.
SKIP_EXTENSIONS = frozenset(
    {
        ".mkv", ".mp4", ".avi", ".mov", ".webm", ".mp3", ".wav", ".m4a",
        ".zip", ".rar", ".7z", ".tar", ".gz", ".tgz", ".iso", ".exe", ".dmg",
        ".jpg", ".jpeg", ".png", ".gif", ".svg", ".webp", ".bmp", ".ico",
        ".xls", ".xlsx", ".ppt", ".doc", ".java", ".m", ".py", ".c", ".cpp",
    }
)  # fmt: skip
TYPE_SUFFIX = {"text/html": ".html", "text/plain": ".txt", "application/pdf": ".pdf"}
_PLAIN_URL = re.compile(r"https?://[^\s<>\"')\]]+")
_TRAILING = ".,;:!?»"  # sentence punctuation after a bare URL is not part of it
MAX_REDIRECTS = 5


@dataclass(frozen=True)
class LinkRef:
    url: str
    label: str  # the link text, or the URL's last part
    found_in: str  # where the link was seen, e.g. "section: Τεχνική Υποστήριξη"


class _Anchors(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.links: list[tuple[str, str]] = []
        self._href: str | None = None
        self._text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "a":
            self._href = dict(attrs).get("href")
            self._text = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._href:
            self.links.append((self._href, " ".join("".join(self._text).split())))
        if tag == "a":
            self._href = None


def anchors(markup: str) -> list[tuple[str, str]]:
    """(href, text) of every link in HTML; bare URLs in plain text count too (empty text)."""
    parser = _Anchors()
    parser.feed(markup or "")
    parser.close()
    found = list(parser.links)
    hrefs = {h for h, _ in found}
    text = re.sub(r"<[^>]+>", " ", html.unescape(markup or ""))
    bare = [u.rstrip(_TRAILING) for u in _PLAIN_URL.findall(text)]
    found += [(u, "") for u in bare if u not in hrefs]
    return found


def allowed(url: str, moodle_host: str) -> bool:
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    if parts.scheme not in ("http", "https") or not host:
        return False
    if host == moodle_host.lower() or not (
        host.endswith(ALLOWED_HOST_SUFFIX) or host == ALLOWED_HOST_SUFFIX[1:]
    ):
        return False
    if "token=" in (parts.query or "").lower():
        return False
    if parts.path in ("", "/") and not parts.query:
        return False  # a site's home page (registration, webmail): never a task
    suffix = Path(parts.path).suffix.lower()
    return suffix not in SKIP_EXTENSIONS


def find_links(snap: Path, moodle_host: str) -> list[LinkRef]:
    """Links to follow from one snapshot: section summaries, module descriptions, page modules,
    URL modules and announcements. Order is stable; each URL appears once."""
    seen: dict[str, LinkRef] = {}

    def add(markup: str, where: str) -> None:
        for href, text in anchors(markup):
            url = urldefrag(href.strip())[0]
            if url in seen or not allowed(url, moodle_host):
                continue
            label = text or Path(urlsplit(url).path).name or urlsplit(url).hostname or url
            seen[url] = LinkRef(url, label[:200], where)

    for section in read_json(snap / "contents.json", []):
        name = str(section.get("name") or "")
        add(str(section.get("summary") or ""), f"section: {name}")
        for m in section.get("modules", []):
            where = f"{name} / {m.get('name') or ''}"
            add(str(m.get("description") or ""), where)
    for page in read_json(snap / "pages.json", []):
        where = f"page: {page.get('name') or ''}"
        add(f"{page.get('intro') or ''}\n{page.get('content') or ''}", where)
    for u in read_json(snap / "urls.json", []):
        ext = str(u.get("externalurl") or "")
        if ext:
            add(f'<a href="{html.escape(ext)}">{html.escape(str(u.get("name") or ""))}</a>', "url")
    for d in read_json(snap / "discussions.json", []):
        add(str(d.get("message") or ""), f"announcement: {d.get('subject') or d.get('name') or ''}")
    return list(seen.values())[:MAX_LINKS]


@dataclass
class LinkStats:
    fetched: int = 0
    unchanged: int = 0
    failed: int = 0


class LinkFetcher:
    """Plain HTTP client for university pages. It never sees the Moodle token."""

    def __init__(
        self,
        *,
        moodle_host: str = "",
        delay: float = 0.5,
        timeout: float = 30.0,
        http: httpx.Client | None = None,
    ) -> None:
        self.moodle_host = moodle_host
        self.delay = delay
        # Redirects are followed by hand so every hop is checked against allowed().
        self._http = http or httpx.Client(
            timeout=timeout, follow_redirects=False, headers={"User-Agent": "cue-fetch/0.1"}
        )
        self._last = 0.0
        self.request_count = 0

    def close(self) -> None:
        self._http.close()

    def _wait(self) -> None:
        elapsed = time.monotonic() - self._last
        if elapsed < self.delay:
            time.sleep(self.delay - elapsed)
        self._last = time.monotonic()

    def get(self, url: str, headers: dict[str, str]) -> tuple[int, bytes, dict[str, str]]:
        """(status, body, headers). 415 for anything not text/HTML/PDF, 413 when too big,
        421 when a redirect leaves the allowed university hosts."""
        for _hop in range(MAX_REDIRECTS + 1):
            self._wait()
            self.request_count += 1
            with self._http.stream("GET", url, headers=headers) as r:
                if r.status_code in (301, 302, 303, 307, 308) and "location" in r.headers:
                    nxt = str(r.url.join(r.headers.get("location", "")))
                    if not allowed(nxt, self.moodle_host):
                        return 421, b"", {}  # off aueb.gr, or to Moodle itself: never follow
                    url = nxt
                    continue
                return self._read(r)
        return 310, b"", {}  # too many redirects

    def _read(self, r: httpx.Response) -> tuple[int, bytes, dict[str, str]]:
        info = {k.lower(): v for k, v in r.headers.items()}
        ctype = info.get("content-type", "").split(";")[0].strip().lower()
        if r.status_code != 200:
            return r.status_code, b"", info
        if ctype not in TYPE_SUFFIX:
            return 415, b"", info  # video, archive, ...: nothing to read
        length = info.get("content-length") or "0"
        if not length.isdigit() or int(length) > MAX_BYTES:
            return 413, b"", info
        body = bytearray()
        for chunk in r.iter_bytes():
            body += chunk
            if len(body) > MAX_BYTES:
                return 413, b"", info
        return 200, bytes(body), info


def content_sha(body: bytes, content_type: str) -> str:
    """Hash of what extraction reads. For HTML that is the text, so pages that differ only in
    markup (session tokens, render times) count as unchanged and are not re-read by Claude."""
    if content_type.split(";")[0].strip().lower() == "text/html":
        from cue.sources import html_to_text  # cue.sources imports this module lazily

        body = html_to_text(body.decode("utf-8", errors="replace")).encode("utf-8")
    return hashlib.sha256(body).hexdigest()


def link_date(entry: dict[str, Any]) -> int:
    """Unix time from the server's Last-Modified, or 0 when it sent none."""
    raw = entry.get("last_modified")
    if not raw:
        return 0
    try:
        dt = parsedate_to_datetime(str(raw))
    except (TypeError, ValueError):
        return 0
    return int((dt if dt.tzinfo else dt.replace(tzinfo=UTC)).timestamp())


def sync_links(
    fetcher: LinkFetcher,
    cdir: Path,
    refs: list[LinkRef],
    run_ts: str,
    log: Any = print,
    token: str = "",
) -> LinkStats:
    """Download new or changed linked pages into links/, tracked in links.json by URL."""
    stats = LinkStats()
    manifest_path = cdir / "links.json"
    manifest: dict[str, Any] = read_json(manifest_path, {"links": {}})
    entries: dict[str, dict[str, Any]] = manifest.setdefault("links", {})
    root = cdir / "links"
    for ref in refs:
        entry = entries.get(ref.url)
        headers: dict[str, str] = {}
        if entry and (root / entry["path"]).is_file():
            if entry.get("etag"):
                headers["If-None-Match"] = entry["etag"]
            if entry.get("last_modified"):
                headers["If-Modified-Since"] = entry["last_modified"]
        try:
            status, body, info = fetcher.get(ref.url, headers)
        except (httpx.HTTPError, httpx.InvalidURL, ValueError) as exc:  # bad URL or headers too
            if entry:  # still linked: keep the last good copy in use
                entry["last_seen"] = run_ts
            stats.failed += 1
            log(f"    ! link {ref.url}: {type(exc).__name__}")
            continue
        if status == 304 and entry:
            entry.update(last_seen=run_ts, label=ref.label, found_in=ref.found_in)
            stats.unchanged += 1
            continue
        if status != 200:
            if entry and (status >= 500 or status in (408, 429)):  # temporary: keep last copy
                entry["last_seen"] = run_ts
            if status not in (413, 415):  # too big or not text: skipped on purpose, not a failure
                stats.failed += 1
            log(f"    - link {ref.url}: skipped (HTTP {status} or not a text page)")
            continue
        sha = content_sha(body, info.get("content-type", ""))
        if entry and entry.get("sha256") == sha and (root / entry["path"]).is_file():
            entry.update(last_seen=run_ts, label=ref.label, found_in=ref.found_in)
            stats.unchanged += 1
            continue
        ctype = info.get("content-type", "").split(";")[0].strip().lower()
        if entry and Path(entry["path"]).suffix == TYPE_SUFFIX[ctype]:
            rel = entry["path"]  # same kind of file: replace it in place
        else:  # new, or the page changed type (readers go by suffix)
            stem = sanitize(Path(urlsplit(ref.url).path).stem or "page", max_bytes=80)
            rel = f"{hashlib.sha1(ref.url.encode()).hexdigest()[:10]}-{stem}{TYPE_SUFFIX[ctype]}"
        dest = root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_name(dest.name + ".part")
        tmp.write_bytes(body)
        tmp.replace(dest)
        entries[ref.url] = {
            "path": rel,
            "label": ref.label,
            "found_in": ref.found_in,
            "content_type": ctype,
            "etag": info.get("etag"),
            "last_modified": info.get("last-modified"),
            "sha256": sha,
            "size": len(body),
            "fetched_at": run_ts,
            "last_seen": run_ts,
        }
        stats.fetched += 1
        log(f"    + link {ref.label} ({urlsplit(ref.url).hostname})")
    manifest["checked_at"] = datetime.now(UTC).isoformat(timespec="seconds")
    manifest["run"] = run_ts  # entries with this last_seen are the ones the course links to now
    write_json(manifest_path, manifest, token)
    return stats
