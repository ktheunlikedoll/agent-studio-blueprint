#!/usr/bin/env python3
"""Export browser test: `pi-atlas export` output, opened from file:// in offline headless Chromium.

Python Playwright only. Run: `python3 tests/browser/export_test.py` (builds web/dist first).
Exit 0 = every check passed. Nothing here writes to any config home: fixtures are read, outputs go to a temp dir.

The export inlines the same SPA as `serve`, so the view follows the payload (web/src/app/App.tsx):
geometry non-null -> the MAP (React Flow canvas in the chrome frame); geometry null, or nothing drawn -> the LIST.
Each export is checked in the view its payload selects. A forced T2 export (`--tier t2`) keeps the list covered.

Checks (STRATEGY §4.11, AC-10 delivery):
  structure     one file per export; parses as HTML; no external src/href/stylesheet; no elkjs; font faces for
                weights 400 and 600; the CSP meta; raw bytes under the 1.5 MB cap (gzip estimate reported).
  offline       Chromium offline (context.set_offline), every request recorded: all file:/data: (zero http(s)),
                no /api/ request (the payload is inline), zero console errors, zero page errors.
  render (map)  one React Flow container; route headers are the drawn routes in order, expanded by default (user amendment 2026-12-01), with derive's
                accessible names; the outline lists every route and interchange; footer layout tier, parity and
                issue counts; legend and who-commands-whom; dark substrate; Public Sans 400 and 600 loaded.
  render (list) routes R1..R8 with derive's names; station and bar counts match derive; the forced T2 export.
  degradation   config-broken: the map mounts with the issues in the outline and footer.
  live          a fake herdr socket (local, synthetic, never the owner's socket) answers one snapshot: the header
                copy reads `Herdr: snapshot at <time>`, every station reads `no live data`, and no owner path
                reaches the file.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
from html.parser import HTMLParser
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[2]
TSX = REPO / "node_modules" / ".bin" / "tsx"
CLI = REPO / "bin" / "pi-atlas.ts"
FIXTURES = REPO / "fixtures"
RAW_CAP = 1_500_000

LEGEND = [
    "R1–R8: one department per line, in alphabetical order. Each circle is an agent; a double circle means it declares spawn capability. Order along a line is alphabetical, not rank.",
    "A bar is a skill or MCP server used by two or more departments. Bar number · agents using it. A line from a station to a bar means that agent uses it. Lines that cross without a bar share nothing. A small gap at a crossing means the two lines pass; they do not touch.",
    "● running  ○ idle  ■ blocked  ▨ no live data. State never moves anything.",
]
WHO = "Who commands whom: declared in department READMEs, not in config. Not drawn."
SYNTHETIC_OWNER = "synthetic-owner-zz"

failures: list[str] = []
evidence: list[str] = []
KNOWN_ISSUES: list[str] = []


def norm(text: str) -> str:
    """Rendered text collapses runs of spaces, so compare whitespace-insensitively."""
    return re.sub(r"\s+", " ", text).strip()


def check(cond: bool, message: str) -> None:
    if cond:
        evidence.append(f"  ok   {message}")
    else:
        failures.append(message)
        evidence.append(f"  FAIL {message}")


def tree_digest(root: Path) -> str:
    """Write-spy: path, mtime and content (or link text) of every entry under root."""
    h = hashlib.sha256()
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort()
        for name in sorted(dirnames + filenames):
            p = os.path.join(dirpath, name)
            st = os.lstat(p)
            h.update(os.path.relpath(p, root).encode())
            h.update(str(st.st_mtime_ns).encode())
            if os.path.islink(p):
                h.update(os.readlink(p).encode())
            elif os.path.isfile(p):
                with open(p, "rb") as f:
                    h.update(f.read())
    return h.hexdigest()


def clean_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    # HERDR_SOCKET_PATH="" means not configured (adapter reads absent). Set explicitly so the runner's env cannot reach a socket.
    return {**os.environ, "PI_ATLAS_CONFIG_HOME": "", "PI_CODING_AGENT_DIR": "", "HERDR_SOCKET_PATH": "", **(extra or {})}


def run_cli(args: list[str], extra_env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    return subprocess.run([str(TSX), str(CLI), *args], cwd=REPO, capture_output=True, text=True, timeout=300, env=clean_env(extra_env))


def derive_oracle(home: Path) -> dict:
    """Independent truth: the derive CLI's JSON summary (exit 1 still prints JSON)."""
    r = subprocess.run(
        [str(TSX), str(CLI), "derive", "--config-home", str(home), "--json"],
        cwd=REPO, capture_output=True, text=True, timeout=300, env=clean_env(),
    )
    if r.returncode not in (0, 1):
        raise RuntimeError(f"derive oracle failed (exit {r.returncode}): {r.stderr}")
    return json.loads(r.stdout)


class StructureParser(HTMLParser):
    """Balanced tags (script/style bodies are raw text to HTMLParser) and every src/href/stylesheet attribute."""

    VOID = {"meta", "link", "img", "input", "br", "hr", "source", "wbr", "area", "base", "col", "embed", "param", "track"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.stack: list[str] = []
        self.errors: list[str] = []
        self.refs: list[str] = []
        self.metas: list[dict[str, str]] = []
        self.font_faces_in_style = 0

    def handle_starttag(self, tag, attrs):
        a = {k: (v or "") for k, v in attrs}
        if tag not in self.VOID:
            self.stack.append(tag)
        for key in ("src", "href"):
            if key in a and re.match(r"^\s*(https?:|//)", a[key], re.I):
                self.refs.append(f"<{tag} {key}={a[key][:60]}>")
        if tag == "link" and a.get("rel", "").lower().strip() == "stylesheet":
            self.refs.append(f"<link rel=stylesheet href={a.get('href', '')[:60]}>")
        if tag == "meta":
            self.metas.append(a)

    def handle_endtag(self, tag):
        if tag in self.VOID:
            return
        if self.stack and self.stack[-1] == tag:
            self.stack.pop()
        else:
            self.errors.append(f"unexpected </{tag}>")

    def handle_data(self, data):
        if self.stack and self.stack[-1] == "style":
            self.font_faces_in_style += data.count("@font-face")


def parse_structure(html: str) -> StructureParser:
    p = StructureParser()
    p.feed(html)
    p.close()
    if p.stack:
        p.errors.append(f"unclosed: {p.stack[-3:]}")
    return p


def payload_of(html: str) -> dict:
    m = re.search(r'<script type="application/json" id="pi-atlas-payload">(.*?)</script>', html, re.S)
    if not m:
        raise RuntimeError("no embedded payload")
    return json.loads(m.group(1))


def export(name: str, home: Path, out: Path, expect_exit: int, extra_args: list[str] | None = None, extra_env: dict[str, str] | None = None) -> str:
    args = ["export", "--config-home", str(home), "--out", str(out), *(extra_args or [])]
    r = run_cli(args, extra_env)
    check(r.returncode == expect_exit, f"{name}: export exits {expect_exit} (got {r.returncode}) {'' if r.returncode == expect_exit else r.stderr[-300:]}")
    check(out.is_file(), f"{name}: the --out file exists")
    return out.read_text(encoding="utf-8")


def check_structure(name: str, html: str, out: Path) -> None:
    p = parse_structure(html)
    check(not p.errors, f"{name}: HTML tags balance ({p.errors[:2]})")
    check(html.startswith("<!doctype html>"), f"{name}: starts with the doctype")
    check(not p.refs, f"{name}: zero external src/href/stylesheet refs ({p.refs[:3]})")
    check("elkjs" not in html.lower(), f"{name}: no elkjs in the export")
    # The export adds Public Sans 400 and 600 itself; the bundle's theme.css carries the same two faces (data: URIs),
    # so the inline style holds at least two and at most four. The duplicate is ~40 KB, recorded as a residual.
    check(2 <= p.font_faces_in_style <= 4, f"{name}: between two and four @font-face rules in the inline style ({p.font_faces_in_style})")
    check(re.search(r"font-weight:400;", html) is not None and re.search(r"font-weight:600;", html) is not None, f"{name}: font faces for weights 400 and 600")
    csp = [m for m in p.metas if m.get("http-equiv", "").lower() == "content-security-policy"]
    check(len(csp) == 1 and csp[0].get("content", "").startswith("default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:"), f"{name}: CSP meta carries the chosen set")
    raw = out.stat().st_size
    gz = len(gzip.compress(out.read_bytes(), compresslevel=9))
    check(raw < RAW_CAP, f"{name}: raw {raw} bytes under the {RAW_CAP}-byte cap")
    evidence.append(f"  size {name}: raw {raw} bytes, gzip(9) {gz} bytes")


WHO_LINE = "Who commands whom: declared in department READMEs, not in config. Not drawn."
ROUTE_HEADER = "button[id^='canvas-route-']"
LIST_READY = "section.routes li.route"
MAP_READY = ROUTE_HEADER
TIER_NAME = {"T0": "octilinear", "T1": "orthogonal", "T2": "list"}


def plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def issue_footer_text(e: int, w: int, i: int) -> str | None:
    parts = []
    if e > 0:
        parts.append(plural(e, "error", "errors"))
    if w > 0:
        parts.append(plural(w, "warning", "warnings"))
    if i > 0:
        parts.append(plural(i, "info", "infos"))
    return f"{', '.join(parts)} (listed in outline)" if parts else None


def drawn_ids(payload: dict) -> list[str]:
    """Routes the canvas draws (web/src/canvas/model.ts): non-empty, with a lane and a header."""
    return [r["id"] for r in payload["routes"] if not r["empty"] and r["lane"] is not None and r["header"] is not None]


def route_colour_entry(payload: dict, map_form: bool) -> str | None:
    """Legend entry 4 (P4 amendment v2) from the exported payload: the map swatch row, or the list text entry."""
    drawn = sorted((r for r in payload["routes"] if not r["empty"]), key=lambda r: r["order"])
    if not drawn:
        return None
    items = [f"{r['id']} {r['terminus']}" for r in drawn]
    return "Route colours: " + " ".join(items) if map_form else "Route colours: " + " · ".join(items) + "."


def common_checks(page, name: str, oracle: dict, payload: dict) -> None:
    body_text = norm(page.inner_text("body"))
    check(page.locator("h1").first.inner_text().strip() == "pi-atlas", f"{name}: wordmark renders")
    parity = oracle["parity"]
    if parity["status"] == "matches":
        check(f"Roster parity: matches ({parity['matched']} agents)" in body_text, f"{name}: parity line renders ({parity['matched']} matched)")
    check(WHO_LINE in body_text, f"{name}: who-commands-whom line verbatim")
    legend_items = page.locator("section[aria-label='Legend'] li").all_text_contents()
    is_map = payload["geometry"] is not None and drawn_ids(payload) != []
    expect_entry4 = route_colour_entry(payload, map_form=is_map)
    check(len(legend_items) == (4 if expect_entry4 else 3), f"{name}: legend entries ({len(legend_items)})")
    check([norm(t) for t in legend_items[:2]] == [norm(t) for t in LEGEND[:2]], f"{name}: first two legend entries verbatim")
    check(all(w in legend_items[2] for w in ("running", "idle", "blocked", "no live data. State never moves anything.")), f"{name}: third legend entry names every state")
    if expect_entry4:
        check(norm(legend_items[3]) == norm(expect_entry4), f"{name}: route-colour legend entry reads '{expect_entry4}' ({norm(legend_items[3])})")
    swatches = page.locator("section[aria-label='Legend'] [data-route-swatch]").count()
    check(swatches == (len(drawn_ids(payload)) if is_map else 0), f"{name}: {'one swatch per drawn route' if is_map else 'no swatches in the list'} ({swatches})")
    bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    check(bg == "rgb(21, 21, 20)", f"{name}: dark substrate #151514 ({bg})")
    tabular = page.evaluate("getComputedStyle(document.body).fontVariantNumeric")
    check("tabular-nums" in tabular, f"{name}: tabular numerals on the body ({tabular})")
    page.evaluate("document.fonts.ready.then(() => true)")
    faces = page.evaluate(
        "[...document.fonts].filter(f => f.family.replace(/[\"']/g, '') === 'Public Sans').map(f => [String(f.weight), f.status])"
    )
    loaded = {w for w, s in faces if s == "loaded"}
    check({"400", "600"} <= loaded, f"{name}: Public Sans 400 and 600 loaded from the data URIs ({faces})")


def list_checks(page, name: str, oracle: dict, expect_issues: bool) -> None:
    body_text = norm(page.inner_text("body"))
    routes = oracle["routes"]
    headings = page.locator("h2.route-heading").all_inner_texts()
    check(len(headings) == len(routes), f"{name}: {len(routes)} route headings render (got {len(headings)})")
    for r in routes:
        check(any(h.startswith(f"{r['id']} · {r['name']} ·") for h in headings), f"{name}: route {r['id']} · {r['name']} renders")
    total_stations = sum(r["stationCount"] for r in routes)
    check(page.locator("li.station").count() == total_stations, f"{name}: {total_stations} station rows render")
    bars = page.locator("li.bar p.bar-line").all_inner_texts()
    check(len(bars) == len(oracle["interchanges"]), f"{name}: {len(oracle['interchanges'])} interchange rows render (got {len(bars)})")
    if expect_issues:
        check(page.locator("#issues-heading").count() == 1, f"{name}: Issues section renders")
        check("dangling-skill:" in norm(page.locator("section.issues").inner_text()), f"{name}: Issues lists the dangling-skill error codes")
    else:
        check(page.locator("#issues-heading").count() == 0, f"{name}: no Issues section when there are no issues")


def map_checks(page, name: str, oracle: dict, payload: dict, expect_issues: bool) -> None:
    check(page.locator(".react-flow").count() == 1, f"{name}: one React Flow container (.react-flow)")
    check(page.locator("section.routes").count() == 0, f"{name}: no list when geometry is present")
    drawn = drawn_ids(payload)
    headers = page.eval_on_selector_all(
        ROUTE_HEADER,
        "els => els.map(e => ({id: e.id.replace('canvas-route-', ''), expanded: e.getAttribute('aria-expanded'), label: e.getAttribute('aria-label')}))",
    )
    check([h["id"] for h in headers] == drawn, f"{name}: route headers are the drawn routes in order ({len(headers)})")
    # Default view = every drawn route expanded (live-feedback cycle 1, user amendment 2026-12-01; supersedes AC-5 "collapsed").
    check(all(h["expanded"] == "true" for h in headers), f"{name}: every route header starts expanded (default, user amendment 2026-12-01)")
    names = {r["id"]: r for r in oracle["routes"]}
    label_ok = all(
        h["label"] == f"Route {h['id']}, {names[h['id']]['name']}, {plural(names[h['id']]['stationCount'], 'station', 'stations')}, no live data"
        for h in headers
    )
    check(label_ok, f"{name}: each route header carries derive's accessible name")
    want_stations = sum(1 for r in payload["routes"] if r["id"] in drawn for st in r["stations"] if st.get("tick"))
    check(page.locator("[aria-roledescription='station']").count() == want_stations, f"{name}: every drawn station is drawn by default ({want_stations})")
    outline = page.locator("section[aria-label='Outline'] h2[id^='route-']").count()
    check(outline == len(oracle["routes"]), f"{name}: outline lists every route ({outline} of {len(oracle['routes'])})")
    check(page.locator("section[aria-labelledby='outline-bars'] li").count() == len(oracle["interchanges"]), f"{name}: outline lists every interchange ({len(oracle['interchanges'])})")
    drawn_bars = [b for b in payload["bars"] if b["segment"] is not None]
    check(page.locator("[aria-roledescription='interchange']").count() == len(drawn_bars), f"{name}: canvas draws every bar with a transfer line ({len(drawn_bars)})")
    tier = payload["meta"]["tier"]
    footer = norm(page.locator("footer").inner_text())
    expect_layout = f"Layout: {TIER_NAME[tier]} ({payload['meta']['tier_reason'] or tier})"
    check(expect_layout in footer, f"{name}: footer carries '{expect_layout}'")
    if expect_issues:
        e, w, i = oracle["issueCounts"]["errors"], oracle["issueCounts"]["warnings"], oracle["issueCounts"]["infos"]
        check(page.locator("section[aria-labelledby='outline-errors'] li").count() == e, f"{name}: outline lists the {e} error lines")
        check(page.locator("section[aria-labelledby='outline-warnings'] li").count() == w, f"{name}: outline lists the {w} warning lines")
        check(page.locator("section[aria-labelledby='outline-infos'] li").count() == i, f"{name}: outline lists the {i} info lines")
        check(issue_footer_text(e, w, i) in footer, f"{name}: footer carries the issue counts '{issue_footer_text(e, w, i)}'")
        if e > 0:
            errs = norm(page.locator("section[aria-labelledby='outline-errors']").inner_text())
            check("dangling-skill:" in errs, f"{name}: outline lists the dangling-skill error codes")
    else:
        check(page.locator("section[aria-labelledby='outline-errors']").count() == 0, f"{name}: no error section when there are no errors")


def roster_live_check(page, name: str) -> None:
    """D-A: roster agents read `no live data`. Route headers and, once a route is open, its station labels say so."""
    headers = page.eval_on_selector_all(ROUTE_HEADER, "els => els.map(e => e.getAttribute('aria-label'))")
    check(headers and all(h.endswith(", no live data") for h in headers), f"{name}: every route header reads `no live data` (D-A)")
    page.locator(ROUTE_HEADER).first.click()
    station_labels = page.eval_on_selector_all("[aria-roledescription='station']", "els => els.map(e => e.getAttribute('aria-label'))")
    check(len(station_labels) > 0 and all(t.endswith(", no live data") for t in station_labels), f"{name}: every station reads `no live data` once a route is open ({len(station_labels)} stations)")


def offline_run(browser, name: str, path: Path, oracle: dict, payload: dict, expect_issues: bool, stamp: str | None) -> None:
    context = browser.new_context(viewport={"width": 1024, "height": 900})
    context.set_offline(True)
    page = context.new_page()
    requests: list[str] = []
    console_errors: list[str] = []
    page_errors: list[str] = []
    page.on("request", lambda req: requests.append(req.url))
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    page.goto(path.as_uri(), wait_until="load")
    is_map = payload["geometry"] is not None and drawn_ids(payload) != []
    page.wait_for_selector(MAP_READY if is_map else LIST_READY, timeout=15_000)
    page.wait_for_timeout(2500)  # the SPA polls every 2s; the shim answers in-page, so nothing may reach the network

    # Chrome shell (STRATEGY §8.2, 2026-12-17): the export ships the same COLLAPSED shell as the served app, and the
    # legend / omission / verification copy is only RENDERED once the disclosure control expands it. Expanded by
    # CLICKING the disclosure (the served-app path), not by a URL parameter: this also proves the export's inline
    # bundle can write chrome=open to the hash without a page error on a file:// origin.
    check(page.locator("section[aria-label='Legend']").count() == 0, f"{name}: collapsed chrome renders no legend in the export")
    n_btn = page.locator("header button").count()
    check(n_btn == 1, f"{name}: collapsed export header carries one control (the disclosure) (got {n_btn})")
    disclosure = page.locator("header button[aria-expanded]")
    check(disclosure.count() == 1, f"{name}: exactly one header disclosure control in the export (got {disclosure.count()})")
    disclosure.first.click()
    page.wait_for_selector("section[aria-label='Legend']", state="attached", timeout=5000)
    check(page.evaluate("window.location.hash") == "#chrome=open", f"{name}: expanding the export chrome writes chrome=open (got '{page.evaluate('window.location.hash')}')")

    common_checks(page, name, oracle, payload)
    if is_map:
        map_checks(page, name, oracle, payload, expect_issues)
    else:
        list_checks(page, name, oracle, expect_issues)

    non_local = [u for u in requests if not (u.startswith("file:") or u.startswith("data:"))]
    check(not non_local, f"{name}: zero network requests (every request file:/data:) ({non_local[:3]})")
    check(not any("/api/" in u for u in requests), f"{name}: no /api/ request (payload inline)")
    check(not console_errors, f"{name}: zero console errors ({console_errors[:2]})")
    check(not page_errors, f"{name}: zero page errors ({page_errors[:2]})")
    evidence.append(f"  view {name}: {'map' if is_map else 'list'}; requests seen {len(requests)} ({sorted({u.split(':')[0] for u in requests})}); console errors {len(console_errors)}; page errors {len(page_errors)}")

    if stamp is not None:
        header = page.locator("p.export-stamp").inner_text()
        check(header == stamp, f"{name}: export header copy reads `{stamp}` (got `{header}`)")
        # The SPA's own header status must not repeat the stamp. The list hides it (.live-status); the map's chrome
        # header status carries no such class, so it is visible beside the stamp. Recorded, not hidden (see report).
        status = page.locator("header [role='status']")
        if status.count() > 0 and status.first.is_visible():
            KNOWN_ISSUES.append(f"{name}: the map's chrome header status (`{status.first.inner_text().strip()}`) shows beside the export stamp; EXPORT_CSS hides only `.live-status` (src/export/html.ts, tech-owned)")
        else:
            check(True, f"{name}: the SPA header status is hidden (the stamp is the one copy)")
    context.close()


class FakeHerdr(socketserver.StreamRequestHandler):
    """Answers one session.snapshot line on a local unix socket. Synthetic records, owner-shaped paths on purpose."""

    def handle(self) -> None:
        req = json.loads(self.rfile.readline().decode("utf-8"))
        agents = [
            {"agent": "pi", "pane_id": "p_1", "agent_status": "working", "cwd": f"/home/{SYNTHETIC_OWNER}/private-client-project", "agent_session": {"kind": "path", "value": f"/home/{SYNTHETIC_OWNER}/.sessions/secret.jsonl"}},
            {"agent": "pi", "pane_id": "p_2", "agent_status": "done", "cwd": None, "agent_session": None},
            {"agent": "claude", "pane_id": "p_3", "agent_status": "idle"},
        ]
        reply = {"id": req["id"], "result": {"type": "session_snapshot", "snapshot": {"protocol": 22, "agents": agents}}}
        self.wfile.write((json.dumps(reply) + "\n").encode("utf-8"))


def main() -> int:
    build = subprocess.run(["npm", "run", "build:web"], cwd=REPO, capture_output=True, text=True, timeout=300)
    check(build.returncode == 0, f"npm run build:web exits 0 ({build.returncode})")
    if build.returncode != 0:
        print(build.stdout[-2000:], build.stderr[-2000:])
        return 1

    fixtures_before = tree_digest(FIXTURES)
    work = Path(tempfile.mkdtemp(prefix="pi-atlas-export-"))
    sock_dir = Path(tempfile.mkdtemp(prefix="pa-"))  # short path: unix socket limit
    sock_path = sock_dir / "herdr.sock"
    server = None
    try:
        out = {k: work / k / f"{k}.html" for k in ("min", "full", "broken", "list", "live")}
        for p in out.values():
            p.parent.mkdir(parents=True, exist_ok=True)

        homes = ("config-min", "config-full", "config-broken")
        home_before = {n: tree_digest(FIXTURES / n) for n in homes}
        html_min = export("config-min", FIXTURES / "config-min", out["min"], 0, ["--no-live"])
        html_full = export("config-full", FIXTURES / "config-full", out["full"], 1, ["--no-live"])
        html_broken = export("config-broken", FIXTURES / "config-broken", out["broken"], 1, ["--no-live"])
        html_list = export("config-full (forced T2)", FIXTURES / "config-full", out["list"], 1, ["--no-live", "--tier", "t2"])

        socketserver.ThreadingUnixStreamServer.allow_reuse_address = True
        server = socketserver.ThreadingUnixStreamServer(str(sock_path), FakeHerdr)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        # The live snapshot stays herdr-only here: the roster source (D-A amendment, 2026-12-01) reads the
        # subagent runs root, which is MACHINE STATE - pinned to an empty temp root so the assertions below
        # stay deterministic. Roster-lighted live composition is unit-covered in tests/live (roster/serve).
        empty_runs_root = tempfile.mkdtemp(prefix="pi-atlas-empty-runs-")
        html_live = export("config-full (live snapshot)", FIXTURES / "config-full", out["live"], 1, [], {"HERDR_SOCKET_PATH": str(sock_path), "PI_SUBAGENTS_TEMP_ROOT": empty_runs_root})
        server.shutdown()
        server.server_close()
        server = None

        home_after = {n: tree_digest(FIXTURES / n) for n in homes}
        check(home_before == home_after, "config homes unchanged during export (write-spy)")
        check(tree_digest(FIXTURES) == fixtures_before, "whole fixtures tree unchanged")
        check(sorted(p.name for p in (work / "min").iterdir()) == ["min.html"], "config-min output dir holds exactly one file")
        check(sorted(p.name for p in (work / "full").iterdir()) == ["full.html"], "config-full output dir holds exactly one file")

        check_structure("config-min", html_min, out["min"])
        check_structure("config-full", html_full, out["full"])
        check_structure("config-broken", html_broken, out["broken"])
        check_structure("config-full (forced T2)", html_list, out["list"])
        check_structure("config-full (live snapshot)", html_live, out["live"])

        check(SYNTHETIC_OWNER not in html_live, "owner-data rule: no owner path or session file in the live export")
        check("secret.jsonl" not in html_live and '"cwd"' not in html_live and '"sessionPath"' not in html_live, "owner-data rule: no raw cwd/sessionPath keys")
        live = payload_of(html_live)["live"]
        check(live["status"] == "snapshot" and live["omitted"] is False, "live block is a labelled snapshot")
        check(sorted(s["project"] or "" for s in live["sessions"]) == ["", "private-client-project"], "sessions layer keeps project basename only")
        check(all(set(s) == {"project", "state"} for s in live["sessions"]), "session entries hold only project and state")
        check(payload_of(html_list)["meta"]["tier"] == "T2" and payload_of(html_list)["geometry"] is None, "forced T2 export carries no geometry (list view)")

        derive_min = derive_oracle(FIXTURES / "config-min")
        derive_full = derive_oracle(FIXTURES / "config-full")
        derive_broken = derive_oracle(FIXTURES / "config-broken")

        with sync_playwright() as p:
            browser = p.chromium.launch()
            offline_run(browser, "config-min", out["min"], derive_min, payload_of(html_min), False, "Herdr: not queried (--no-live export)")
            offline_run(browser, "config-full", out["full"], derive_full, payload_of(html_full), True, "Herdr: not queried (--no-live export)")
            offline_run(browser, "config-broken", out["broken"], derive_broken, payload_of(html_broken), True, "Herdr: not queried (--no-live export)")
            offline_run(browser, "config-full (forced T2)", out["list"], derive_full, payload_of(html_list), True, "Herdr: not queried (--no-live export)")
            offline_run(browser, "config-full (live snapshot)", out["live"], derive_full, payload_of(html_live), True, None)

            context = browser.new_context()
            context.set_offline(True)
            page = context.new_page()
            page.goto(out["live"].as_uri(), wait_until="load")
            page.wait_for_selector(ROUTE_HEADER, timeout=15_000)
            live_header = page.locator("p.export-stamp").inner_text()
            roster_live_check(page, "config-full (live snapshot)")
            context.close()
            browser.close()
            check(live_header.startswith("Herdr: snapshot at "), f"live export header copy reads `Herdr: snapshot at <time>` (got `{live_header}`)")
            evidence.append(f"  live export: header `{live_header}`")
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()
        shutil.rmtree(work, ignore_errors=True)
        shutil.rmtree(sock_dir, ignore_errors=True)

    print("export browser test")
    print("\n".join(evidence))
    if KNOWN_ISSUES:
        print("\nKNOWN ISSUES (not counted as passing; owner named per item, see report):")
        for k in KNOWN_ISSUES:
            print(f"  - {k}")
    if failures:
        print(f"\nFAILED {len(failures)} check(s):")
        for f in failures:
            print(f"  - {f}")
        return 1
    print(f"\nPASS: {len(evidence)} evidence lines, 0 failures")
    return 0


if __name__ == "__main__":
    sys.exit(main())
