from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

import httpx
import respx
from helpers import ATHENS

from cue.links import LinkFetcher, LinkRef, allowed, anchors, find_links, sync_links
from cue.sources import collect

MOODLE_HOST = "edu.dmst.aueb.gr"
TXT = "https://prometheus.dmst.aueb.gr/~stavros/IntroCSVideos/IntroCS-001.txt"
NOW = datetime(2026, 12, 2, 12, tzinfo=ATHENS)


def test_allowed_only_university_text_pages() -> None:
    assert allowed(TXT, MOODLE_HOST)
    assert allowed("https://www.dmst.aueb.gr/el/project.html", MOODLE_HOST)
    assert not allowed("https://prometheus.dmst.aueb.gr/v.mkv", MOODLE_HOST)  # video
    assert not allowed("https://edu.dmst.aueb.gr/mod/page/view.php?id=1", MOODLE_HOST)  # Moodle
    assert not allowed("https://www.mathworks.com/", MOODLE_HOST)  # not a university host
    assert not allowed("https://evil-aueb.gr.example.com/x.txt", MOODLE_HOST)
    assert not allowed("https://x.aueb.gr/f.php?token=abc", MOODLE_HOST)
    assert not allowed("mailto:someone@aueb.gr", MOODLE_HOST)
    assert not allowed("https://uregister.aueb.gr/", MOODLE_HOST)  # a home page


def test_anchors_reads_link_text_and_bare_urls() -> None:
    found = anchors(f'<a href="{TXT}">Περιεχόμενα <b>υλικού</b></a> και https://www.aueb.gr/x.html')
    assert (TXT, "Περιεχόμενα υλικού") in found
    assert ("https://www.aueb.gr/x.html", "") in found


def _snapshot(tmp_path: Path) -> Path:
    snap = tmp_path / "course" / "snapshots" / "20261202T100000Z"
    snap.mkdir(parents=True)
    contents = [
        {
            "name": "Τεχνική Υποστήριξη (CLI)",
            "summary": "",
            "modules": [
                {
                    "modname": "resource",
                    "name": "Γραμμή εντολών",
                    "description": (
                        f'<a href="{TXT}">Περιεχόμενα Οπτικού Υλικού</a>'
                        '<a href="https://prometheus.dmst.aueb.gr/v.mkv">Οπτικό Υλικό</a>'
                        f'<a href="{TXT}#again">twice</a>'
                    ),
                }
            ],
        }
    ]
    (snap / "contents.json").write_text(json.dumps(contents), encoding="utf-8")
    (snap / "urls.json").write_text(
        json.dumps([{"name": "MathWorks", "externalurl": "https://www.mathworks.com"}]),
        encoding="utf-8",
    )
    return snap


def test_find_links_dedupes_and_filters(tmp_path: Path) -> None:
    refs = find_links(_snapshot(tmp_path), MOODLE_HOST)
    assert [r.url for r in refs] == [TXT]
    assert refs[0].label == "Περιεχόμενα Οπτικού Υλικού"
    assert refs[0].found_in == "Τεχνική Υποστήριξη (CLI) / Γραμμή εντολών"


@respx.mock
def test_sync_links_downloads_once_then_skips_and_never_sends_token(tmp_path: Path) -> None:
    cdir = tmp_path / "course"
    body = "Στόχος 1: να παραδώσετε το αρχείο έως 10/12/2026".encode()
    seen_headers: list[httpx.Headers] = []

    def respond(request: httpx.Request) -> httpx.Response:
        seen_headers.append(request.headers)
        if request.headers.get("if-none-match") == '"v1"':
            return httpx.Response(304)
        return httpx.Response(
            200,
            content=body,
            headers={
                "content-type": "text/plain; charset=utf-8",
                "etag": '"v1"',
                "last-modified": "Mon, 30 Nov 2026 10:00:00 GMT",
            },
        )

    route = respx.get(TXT).mock(side_effect=respond)
    fetcher = LinkFetcher(delay=0)
    refs = [LinkRef(TXT, "Περιεχόμενα", "section")]
    first = sync_links(fetcher, cdir, refs, "20261202T100000Z", log=lambda _m: None)
    second = sync_links(fetcher, cdir, refs, "20261202T110000Z", log=lambda _m: None)
    assert (first.fetched, first.unchanged) == (1, 0)
    assert (second.fetched, second.unchanged) == (0, 1)
    assert route.call_count == 2
    assert all("token" not in str(h).lower() for h in seen_headers)
    assert "token" not in str(route.calls[0].request.url)

    manifest = json.loads((cdir / "links.json").read_text(encoding="utf-8"))
    entry = manifest["links"][TXT]
    assert entry["last_seen"] == "20261202T110000Z"
    assert (cdir / "links" / entry["path"]).read_bytes() == body

    # The page becomes a source extraction can read and cite, dated by Last-Modified.
    # A page the course no longer links to (an older last_seen) is not read any more.
    manifest["links"]["https://www.aueb.gr/gone.html"] = {**entry, "last_seen": "20261101T000000Z"}
    (cdir / "links.json").write_text(json.dumps(manifest), encoding="utf-8")
    (cdir / "course.json").write_text(json.dumps({"id": 47, "shortname": "X"}), encoding="utf-8")
    sources = {s.id: s for s in collect(cdir, now=NOW).sources}
    src = sources[f"link:{TXT}"]
    assert src.kind == "link" and not src.skipped
    assert "να παραδώσετε" in src.text
    assert src.title == "Περιεχόμενα (prometheus.dmst.aueb.gr)"
    assert src.year == "current"
    assert "link:https://www.aueb.gr/gone.html" not in sources


@respx.mock
def test_sync_links_skips_media_and_huge_pages(tmp_path: Path) -> None:
    video = "https://prometheus.dmst.aueb.gr/page"
    big = "https://prometheus.dmst.aueb.gr/big.html"
    respx.get(video).mock(
        return_value=httpx.Response(200, headers={"content-type": "video/x-matroska"})
    )
    respx.get(big).mock(
        return_value=httpx.Response(
            200, content=b"x", headers={"content-type": "text/html", "content-length": "99999999"}
        )
    )
    stats = sync_links(
        LinkFetcher(delay=0),
        tmp_path,
        [LinkRef(video, "v", "s"), LinkRef(big, "b", "s")],
        "20261202T100000Z",
        log=lambda _m: None,
    )
    assert (stats.fetched, stats.failed) == (0, 0)
    assert json.loads((tmp_path / "links.json").read_text())["links"] == {}


@respx.mock
def test_sync_links_network_error_is_counted_not_raised(tmp_path: Path) -> None:
    respx.get(TXT).mock(side_effect=httpx.ConnectError("down"))
    stats = sync_links(
        LinkFetcher(delay=0),
        tmp_path,
        [LinkRef(TXT, "t", "s")],
        "20261202T100000Z",
        log=lambda _m: None,
    )
    assert stats.failed == 1


def test_content_sha_ignores_markup_only_changes() -> None:
    from cue.links import content_sha

    a = b'<html><script>var t="1"</script><p>Task: hand in by 10/12</p></html>'
    b = b'<html><script>var t="2"</script><p>Task: hand in by 10/12</p></html>'
    c = b"<html><p>Task: hand in by 11/12</p></html>"
    html = "text/html; charset=utf-8"
    assert content_sha(a, html) == content_sha(b, html) != content_sha(c, html)
    assert content_sha(a, "text/plain") != content_sha(b, "text/plain")


@respx.mock
def test_redirects_off_university_hosts_are_not_followed(tmp_path: Path) -> None:
    start = "https://x.dmst.aueb.gr/r.txt"
    respx.get(start).mock(
        return_value=httpx.Response(302, headers={"location": "https://evil.example.com/p.txt"})
    )
    offsite = respx.get("https://evil.example.com/p.txt").mock(
        return_value=httpx.Response(200, content=b"offsite", headers={"content-type": "text/plain"})
    )
    inside = "https://x.dmst.aueb.gr/a.txt"
    respx.get(inside).mock(
        return_value=httpx.Response(302, headers={"location": "/b.txt"})  # relative, same host
    )
    respx.get("https://x.dmst.aueb.gr/b.txt").mock(
        return_value=httpx.Response(
            200, content=b"task text", headers={"content-type": "text/plain"}
        )
    )
    fetcher = LinkFetcher(moodle_host=MOODLE_HOST, delay=0)
    assert fetcher.get(start, {})[0] == 421 and not offsite.called
    assert fetcher.get(inside, {})[:2] == (200, b"task text")


@respx.mock
def test_bad_urls_and_headers_do_not_break_the_run(tmp_path: Path) -> None:
    bad_header = "https://x.dmst.aueb.gr/len.txt"
    respx.get(bad_header).mock(
        return_value=httpx.Response(
            200, content=b"x", headers={"content-type": "text/plain", "content-length": "abc"}
        )
    )
    stats = sync_links(
        LinkFetcher(delay=0),
        tmp_path,
        [LinkRef("http://www.aueb.gr:8x/a.html", "bad", "s"), LinkRef(bad_header, "h", "s")],
        "20261202T100000Z",
        log=lambda _m: None,
    )
    assert stats.failed == 1 and stats.fetched == 0  # bad port: counted; bad length: skipped


@respx.mock
def test_removed_link_stops_being_a_source(tmp_path: Path) -> None:
    respx.get(TXT).mock(
        return_value=httpx.Response(200, content=b"page", headers={"content-type": "text/plain"})
    )
    cdir = tmp_path / "course"
    (cdir).mkdir()
    (cdir / "course.json").write_text(json.dumps({"id": 47, "shortname": "X"}), encoding="utf-8")
    fetcher = LinkFetcher(delay=0)
    sync_links(fetcher, cdir, [LinkRef(TXT, "t", "s")], "20261202T100000Z", log=lambda _m: None)
    assert [s.id for s in collect(cdir, now=NOW).sources] == [f"link:{TXT}"]
    sync_links(fetcher, cdir, [], "20261202T110000Z", log=lambda _m: None)  # link removed
    assert collect(cdir, now=NOW).sources == []


@respx.mock
def test_rate_limited_page_stays_in_use_and_type_change_gets_new_file(tmp_path: Path) -> None:
    fetcher = LinkFetcher(delay=0)
    route = respx.get(TXT)
    route.mock(
        return_value=httpx.Response(200, content=b"v1", headers={"content-type": "text/html"})
    )
    sync_links(fetcher, tmp_path, [LinkRef(TXT, "t", "s")], "r1", log=lambda _m: None)
    route.mock(return_value=httpx.Response(429))
    sync_links(fetcher, tmp_path, [LinkRef(TXT, "t", "s")], "r2", log=lambda _m: None)
    entry = json.loads((tmp_path / "links.json").read_text())["links"][TXT]
    assert entry["last_seen"] == "r2" and entry["path"].endswith(".html")

    route.mock(
        return_value=httpx.Response(
            200, content=b"%PDF", headers={"content-type": "application/pdf"}
        )
    )
    sync_links(fetcher, tmp_path, [LinkRef(TXT, "t", "s")], "r3", log=lambda _m: None)
    entry = json.loads((tmp_path / "links.json").read_text())["links"][TXT]
    assert entry["path"].endswith(".pdf")


def test_bare_url_drops_trailing_punctuation() -> None:
    assert anchors("Δείτε https://www.aueb.gr/task.txt.") == [("https://www.aueb.gr/task.txt", "")]


@respx.mock
def test_sync_links_counts_a_page_that_is_gone_as_failed(tmp_path: Path) -> None:
    gone = "https://prometheus.dmst.aueb.gr/~x/gone.txt"
    respx.get(gone).mock(return_value=httpx.Response(404))
    stats = sync_links(
        LinkFetcher(delay=0),
        tmp_path,
        [LinkRef(gone, "g", "s")],
        "20261202T100000Z",
        log=lambda _m: None,
    )
    assert (stats.fetched, stats.failed) == (0, 1)
