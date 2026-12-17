#!/usr/bin/env python3
"""V0/S7 browser test: the app shell, served by `pi-atlas serve`, in headless Chromium.

Python Playwright only (Node Playwright is not installed). Run via `npm run test:browser`,
which builds web/dist first. Exit 0 = every check passed.

Oracle: the page is compared with `pi-atlas derive --json` (an independent path through derive),
not with the payload the page itself fetched. Fixtures only. Nothing here writes to any config home.

The shell splits on the served payload (web/src/app/App.tsx):
  geometry non-null (T0/T1)  -> the MAP: chrome frame + React Flow canvas.
  geometry null (T2) or no drawn route -> the LIST (the outline made visible).
Each scenario below checks the view its fixture is served in. The tier is read from the served payload
(meta.tier) and asserted, so a drift in the layout ladder fails here rather than silently changing the view.

Scenarios:
  config-dense  T1 MAP (natural tier since the 2026-12-01 lane-pitch amendment; served tier verified) then a
                forced-T2 serve (`serve --tier t2`) keeps the list coverage: routes R1..R8 in order with derive's names and counts; station
                identities alphabetical; bar lines `I<n> · <agents>`; parity; who-commands-whom; legend verbatim;
                dark substrate; the Issues section (warning count, info count when present); lens toggles names only;
                a 304 on a poll; zero console/page errors; every request same-origin GET; write-spy on the tree.
  config-full   T0 MAP (served tier verified). React Flow container present; route headers on screen and
                hit-testable; expanded by default (user amendment 2026-12-01); clicking a header toggles aria-expanded AND writes the open ids to the
                URL hash (toggling back clears it); Infrastructure lens writes `lens=names` and changes bar labels from
                count-only to `name · kind`; Expand all / Collapse all set every header and the hash; a deep link
                (`#open=…&lens=names`) restores state; the URL changes only in the hash (one document request);
                outline parity (every route and bar is in the reference outline); footer layout, parity and issue counts;
                screenshot tests/browser/v0-map.png; zero console/page errors; same-origin GET; a 304 on a poll.
  config-broken T0 MAP, degraded with issues: routes drawn, the outline lists every route, error/warning/info
                lines in the outline, the footer counts, unreadable files, parity not run, zero errors.
  empty home    zero drawn routes -> LIST (the "No agents found" copy lives in the list). No page errors.
  env var       PI_ATLAS_CONFIG_HOME selects config-min (T0 MAP) when no flag is given.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[2]
TSX = REPO / "node_modules" / ".bin" / "tsx"
CLI = REPO / "bin" / "pi-atlas.ts"
FIXTURES = REPO / "fixtures"
SHOT_MAP = REPO / "tests" / "browser" / "v0-map.png"
SHOT_LIST = REPO / "tests" / "browser" / "v0-list.png"

LEGEND = [
    "R1–R8: one department per line, in alphabetical order. Each circle is an agent; a double circle means it declares spawn capability. Order along a line is alphabetical, not rank.",
    "A bar is a skill or MCP server used by two or more departments. Bar number · agents using it. A line from a station to a bar means that agent uses it. Lines that cross without a bar share nothing. A small gap at a crossing means the two lines pass; they do not touch.",
    "● running  ○ idle  ■ blocked  ▨ no live data. State never moves anything.",
]
WHO = "Who commands whom: declared in department READMEs, not in config. Not drawn."


def route_colour_entry(payload: dict, map_form: bool) -> str | None:
    """Legend entry 4 (P4 amendment v2) from the served payload. Map form: the swatch row (`R1 term R2 term`).
    List form: the text entry (`R1 term · R2 term.`). Non-empty routes only, in order; None when nothing is drawn."""
    drawn = sorted((r for r in payload["routes"] if not r["empty"]), key=lambda r: r["order"])
    if not drawn:
        return None
    items = [f"{r['id']} {r['terminus']}" for r in drawn]
    return "Route colours: " + " ".join(items) if map_form else "Route colours: " + " · ".join(items) + "."


ROUTE_HEADER = "button[id^='canvas-route-']"
LIST_READY = "h2.route-heading"
MAP_READY = ".react-flow"

failures: list[str] = []
evidence: list[str] = []


def check(cond: bool, message: str) -> None:
    if cond:
        evidence.append(f"  ok   {message}")
    else:
        failures.append(message)
        evidence.append(f"  FAIL {message}")


def plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def issue_count_text(e: int, w: int, i: int) -> str:
    """The list Issues count (ListView.tsx): errors and warnings always, infos only when present."""
    text = f"{plural(e, 'error', 'errors')}, {plural(w, 'warning', 'warnings')}"
    if i > 0:
        text += f", {plural(i, 'info', 'infos')}"
    return text


def footer_issue_text(e: int, w: int, i: int) -> str | None:
    """The footer issue segment (chrome derive.ts issueLine): non-zero counts only, then (listed in outline)."""
    parts = []
    if e > 0:
        parts.append(plural(e, "error", "errors"))
    if w > 0:
        parts.append(plural(w, "warning", "warnings"))
    if i > 0:
        parts.append(plural(i, "info", "infos"))
    return f"{', '.join(parts)} (listed in outline)" if parts else None


def route_label(route: dict, live: str = "no live data") -> str:
    """Route accessible name (chrome derive.ts routeAriaLabel): `Route R3, studio, 7 stations, no live data`."""
    return f"Route {route['id']}, {route['name']}, {plural(route['stationCount'], 'station', 'stations')}, {live}"


def drawn_ids(payload: dict) -> list[str]:
    """Routes the canvas draws (same test as web/src/canvas/model.ts): non-empty with a lane and a header."""
    return sorted(
        (r["id"] for r in payload["routes"] if not r["empty"] and r["lane"] is not None and r["header"] is not None),
        key=lambda s: int(s[1:]),
    )


def derive_oracle(home: Path) -> dict:
    """Independent truth: the derive CLI's JSON summary (exit 1 still prints JSON)."""
    env = {**os.environ, "PI_ATLAS_CONFIG_HOME": "", "PI_CODING_AGENT_DIR": ""}
    r = subprocess.run(
        [str(TSX), str(CLI), "derive", "--config-home", str(home), "--json"],
        cwd=REPO, capture_output=True, text=True, timeout=120, env=env,
    )
    if r.returncode not in (0, 1):
        raise RuntimeError(f"derive oracle failed (exit {r.returncode}): {r.stderr}")
    return json.loads(r.stdout)


def layout_oracle(home: Path) -> dict:
    """Independent truth for the tier ladder: the layout CLI's JSON summary."""
    env = {**os.environ, "PI_ATLAS_CONFIG_HOME": "", "PI_CODING_AGENT_DIR": ""}
    r = subprocess.run(
        [str(TSX), str(CLI), "layout", "--config-home", str(home), "--json"],
        cwd=REPO, capture_output=True, text=True, timeout=300, env=env,
    )
    if r.returncode not in (0, 1):
        raise RuntimeError(f"layout oracle failed (exit {r.returncode}): {r.stderr}")
    return json.loads(r.stdout)


def layout_text(tier: str, reason: str | None) -> str:
    """Mirror of web/src/chrome/derive.ts layoutText (kept in sync by test)."""
    names = {"T0": "octilinear", "T1": "orthogonal", "T2": "list"}
    parenthetical = (reason or "").strip() or tier
    return f"Layout: {names[tier]} ({parenthetical})"


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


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


@dataclass
class Serve:
    proc: subprocess.Popen
    port: int
    log_path: str
    base: str = field(init=False)

    def __post_init__(self) -> None:
        self.base = f"http://127.0.0.1:{self.port}"

    def log(self) -> str:
        return Path(self.log_path).read_text(encoding="utf-8")

    def payload(self) -> dict:
        return json.loads(urllib.request.urlopen(f"{self.base}/api/topology", timeout=5).read())

    def stop(self) -> int:
        if self.proc.poll() is None:
            self.proc.send_signal(signal.SIGTERM)
            try:
                return self.proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                return self.proc.wait()
        return self.proc.returncode


def start_serve(args: list[str], env_extra: dict[str, str] | None = None) -> Serve:
    port = free_port()
    fd, log_path = tempfile.mkstemp(prefix="pi-atlas-serve-", suffix=".log")
    env = {**os.environ, "PI_ATLAS_CONFIG_HOME": "", "PI_CODING_AGENT_DIR": "", **(env_extra or {})}
    with os.fdopen(fd, "w") as logf:
        # Herdr-free by default: a live herdr socket on this machine must not leak into
        # fixture expectations. Tests that exercise live explicitly set their own path.
        env = {**env, "HERDR_SOCKET_PATH": ""}
        proc = subprocess.Popen(
            [str(TSX), str(CLI), "serve", *args, "--port", str(port)],
            cwd=REPO, stdout=logf, stderr=subprocess.STDOUT, env=env,
        )
    server = Serve(proc, port, log_path)
    deadline = time.time() + 45
    while time.time() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"serve exited early ({proc.returncode}):\n{server.log()}")
        try:
            with urllib.request.urlopen(f"{server.base}/api/topology", timeout=2) as r:
                if r.status == 200:
                    return server
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            pass
        time.sleep(0.2)
    server.stop()
    raise RuntimeError(f"serve did not answer within 45s:\n{server.log()}")


def load_page(browser, base: str, *, ready: str, screenshot: Path | None = None, wait_poll: bool = False, path: str = "/"):
    context = browser.new_context(viewport={"width": 1024, "height": 900})
    page = context.new_page()
    console_errors: list[str] = []
    page_errors: list[str] = []
    requests: list[tuple[str, str]] = []
    documents: list[str] = []
    responses: list[tuple[str, int]] = []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(str(e)))
    page.on("request", lambda r: requests.append((r.method, r.url)))
    page.on("request", lambda r: documents.append(r.url) if r.resource_type == "document" else None)
    page.on("response", lambda r: responses.append((r.url, r.status)))

    page.goto(f"{base}{path}", wait_until="networkidle")
    page.wait_for_selector(ready, timeout=15000)
    if wait_poll:
        time.sleep(4.5)  # at least two 2s polls, so a 304 is observed
    if screenshot is not None:
        page.screenshot(path=str(screenshot), full_page=True)
    return {
        "page": page,
        "context": context,
        "console_errors": console_errors,
        "page_errors": page_errors,
        "requests": requests,
        "documents": documents,
        "responses": responses,
    }


# ── chrome shell (STRATEGY §8.2, 2026-12-17) ──────────────────────────────────────────────────────────────────
# Collapsed by default: the header is one bar carrying the identity, the live status and ONE disclosure control; the
# map controls, the legend, the omission lines and the verification line are NOT RENDERED until the shell is
# expanded. `chrome=open` in the hash is the only open form and the only form ever serialised (hash-state.ts).
# The disclosure is located by its WAI-ARIA state (`aria-expanded`), which is the one structural promise the gate
# makes about it: a disclosure that stops reporting its state fails here loudly.
HEADER_DISCLOSURE = "header button[aria-expanded]"
FOOTER_DISCLOSURE = "footer button[aria-expanded]"


def chrome_collapsed_facts(page, name: str) -> None:
    """The collapsed default: one header control, no expanded content rendered."""
    n = page.locator("header button").count()
    check(n == 1, f"{name}: collapsed chrome leaves exactly 1 header control (the disclosure) (got {n})")
    check(page.locator("section[aria-label='Legend']").count() == 0, f"{name}: collapsed chrome does not render the legend")
    check(page.locator("footer p").count() == 0, f"{name}: collapsed chrome does not render the verification line")
    check(page.locator("footer button[aria-expanded]").count() == 1, f"{name}: collapsed footer carries its own disclosure control")
    st = page.locator("header [role='status']").count()
    check(st >= 1, f"{name}: collapsed header still carries the live status (role=status) (got {st})")


def expand_chrome(page, name: str = "chrome", expect_buttons: int = 4) -> None:
    """Click the header disclosure control: the shell expands, the legend renders, the hash gains chrome=open.

    expect_buttons: 4 in the map view (Expand all / Collapse all / Infrastructure lens + the disclosure), 2 in the
    list view (Infrastructure lens + the disclosure — Expand all / Collapse all do not apply there).
    """
    btn = page.locator(HEADER_DISCLOSURE)
    n = btn.count()
    check(n == 1, f"{name}: exactly one header disclosure control (got {n})")
    if n != 1:
        return  # fail fast with the reason above instead of hanging on a locator that does not exist
    check(btn.first.get_attribute("aria-expanded") == "false", f"{name}: the disclosure reads collapsed before the click")
    btn.first.click()
    page.wait_for_selector("section[aria-label='Legend']", state="attached", timeout=5000)
    check(btn.first.get_attribute("aria-expanded") == "true", f"{name}: the disclosure reads expanded after the click")
    got = page.locator("header button").count()
    check(got == expect_buttons, f"{name}: expanded header carries {expect_buttons - 1} controls + the disclosure (got {got})")


def route_headers(page) -> list[dict]:
    """Every canvas route header: id, aria-expanded and accessible name."""
    return page.eval_on_selector_all(
        ROUTE_HEADER,
        "els => els.map(e => ({id: e.id.replace('canvas-route-', ''), expanded: e.getAttribute('aria-expanded'), label: e.getAttribute('aria-label')}))",
    )


def expanded_map(page) -> dict[str, str | None]:
    return {h["id"]: h["expanded"] for h in route_headers(page)}


def hash_of(page) -> str:
    return page.evaluate("window.location.hash")


def assert_network(session, serve: Serve, name: str) -> None:
    reqs = session["requests"]
    foreign = [u for _, u in reqs if not u.startswith(serve.base + "/") and u != serve.base]
    non_get = [m for m, _ in reqs if m != "GET"]
    check(not foreign, f"{name}: zero requests beyond same-origin ({len(reqs)} requests, {len(foreign)} foreign)")
    check(not non_get, f"{name}: every request is GET ({len(non_get)} non-GET)")
    topo = [s for u, s in session["responses"] if u.endswith("/api/topology")]
    check(304 in topo, f"{name}: poll sent If-None-Match and received 304 ({topo.count(304)} of {len(topo)} topology responses)")
    check(not session["console_errors"], f"{name}: zero console errors ({len(session['console_errors'])})")
    check(not session["page_errors"], f"{name}: zero page errors ({len(session['page_errors'])})")
    evidence.append(f"  info {name}: requests={len(reqs)} (methods {sorted(set(m for m, _ in reqs))}); topology responses={len(topo)} statuses={sorted(set(topo))}")


# ── LIST (T2) ────────────────────────────────────────────────────────────────


def run_config_dense(browser, serve: Serve) -> None:
    # 2026-12-01 lane-pitch amendment (96→128): config-dense now routes T1 naturally (106/106 + 62/62 arms,
    # zero post-check violations) — it was T2 (arm-unroutable) at 96px. The map view is asserted here; the
    # list-view coverage this scenario existed for keeps running against a forced-T2 serve below.
    home = FIXTURES / "config-dense"
    layout = layout_oracle(home)
    payload = serve.payload()
    check(payload["meta"]["tier"] == "T1" and payload["geometry"] is not None, f"config-dense is served at T1 with geometry (served {payload['meta']['tier']}, reason {payload['meta']['tier_reason']})")
    check(layout["tier"] == "T1" and payload["meta"]["tier"] == "T1", "layout oracle and served payload agree on T1")

    session = load_page(browser, serve.base, ready=MAP_READY, wait_poll=True)
    page = session["page"]
    print("config-dense (T1 map): page loaded")
    check(page.locator(MAP_READY).count() == 1, "T1 mounts the React Flow canvas")
    assert_network(session, serve, "config-dense")
    session["context"].close()

    # List-view coverage: serve the same fixture forced to T2 (the shipped deterministic fallback).
    serve_t2 = start_serve(["--config-home", str(home), "--tier", "t2"])
    try:
        run_config_dense_list(browser, serve_t2)
    finally:
        serve_t2.stop()

def run_config_dense_list(browser, serve: Serve) -> None:
    home = FIXTURES / "config-dense"
    oracle = derive_oracle(home)
    layout = layout_oracle(home)
    payload = serve.payload()
    check(payload["meta"]["tier"] == "T2" and payload["geometry"] is None, f"config-dense is served at forced T2 with no geometry (served {payload['meta']['tier']}, reason {payload['meta']['tier_reason']})")

    session = load_page(browser, serve.base, ready=LIST_READY, screenshot=SHOT_LIST, wait_poll=True)
    page = session["page"]
    print("config-dense (T2 list): page loaded")
    check(page.locator(MAP_READY).count() == 0, "T2 mounts no React Flow canvas")

    # Chrome shell (STRATEGY §8.2): the list view carries the same collapsed language as the map view, and the
    # footer/legend/omission copy is only RENDERED once the shell is expanded.
    chrome_collapsed_facts(page, "config-dense list")
    check(not hash_of(page), f"config-dense list: no hash on first load (got '{hash_of(page)}')")
    expand_chrome(page, "config-dense list", expect_buttons=2)
    check(hash_of(page) == "#chrome=open", f"config-dense list: expanding writes chrome=open to the hash (got '{hash_of(page)}')")

    # DoD 1: routes in order, names and counts equal to derive's.
    headings = page.locator("h2.route-heading").all_inner_texts()
    expect_headings = [
        f"{r['id']} · {r['name']} · {plural(r['stationCount'], 'station', 'stations')} · {r['modelMixLine']}"
        for r in oracle["routes"]
    ]
    check(headings == expect_headings, f"routes R1..R{len(headings)} in order with derive names and counts ({len(headings)} rows)")
    check([h.split(" · ")[0] for h in headings] == [f"R{i}" for i in range(1, 9)], "route numerals run R1..R8 in order")

    # DoD 1: station identities present, per route, in alphabetical order.
    route_items = page.locator("li.route")
    check(route_items.count() == len(payload["routes"]), "one list item per payload route")
    station_ok = True
    stations_total = 0
    for i, route in enumerate(payload["routes"]):
        identities = [s["identity"] for s in route["stations"]]
        stations_total += len(identities)
        shown = [re.sub(r"\s*express$", "", t).strip() for t in route_items.nth(i).locator("li.station p.identity").all_inner_texts()]
        if shown != sorted(identities):
            station_ok = False
    check(station_ok, f"every station identity is shown on its route, alphabetical ({stations_total} stations)")
    check(page.locator("li.station").count() == stations_total, "station rows equal the payload station total")

    # DoD 1: bars read `I<n> · <agents>` and match derive's interchanges.
    bar_lines = page.locator("li.bar p.bar-line").all_inner_texts()
    expect_bars = [f"{i['id']} · {i['agentCount']}" for i in oracle["interchanges"]]
    check(bar_lines == expect_bars, f"interchange lines match derive ({len(bar_lines)} bars, first '{bar_lines[0] if bar_lines else ''}')")
    check(page.locator("li.bar p.bar-name").count() == 0, "bar names are not drawn in the default view (D-C)")

    # DoD 2: parity line from derive's counts.
    parity = oracle["parity"]
    footer = page.locator("footer.verification").inner_text()
    expect_parity = f"Roster parity: matches ({parity['matched']} agents)" if parity["status"] == "matches" else "Roster parity: not run"
    check(expect_parity in footer, f"parity line reads '{expect_parity}'")

    # Omission footer: the who-commands-whom line verbatim, and each applicable conditional line.
    # In the LIST view labels_in_list is always 0 (every station is listed), so the labels line is expected
    # only from a geometry oracle — use the forced-T2 serve's own payload, not the natural-tier layout oracle.
    omission_lines = page.locator("section.omissions li").all_text_contents()
    check(WHO in omission_lines, "who-commands-whom line present verbatim (always)")
    o = oracle["omissions"]
    expect_omissions = [WHO]
    if o["singleDeptSkills"] > 0:
        expect_omissions.append(f"{o['singleDeptSkills']} single-department skills hidden (count from front matter).")
    if o["singleDeptMcp"] > 0:
        expect_omissions.append(f"{o['singleDeptMcp']} single-department MCP servers hidden (count from config).")
    if o["definedUnused"] > 0:
        expect_omissions.append(f"{o['definedUnused']} skills or MCP servers defined but used by no agent (not drawn).")
    if o["unreadableFiles"] > 0:
        expect_omissions.append(f"{o['unreadableFiles']} config files could not be read (listed in outline).")
    if layout["barsCapped"] > 0:
        expect_omissions.append(f"{layout['barsCapped']} shared resources not drawn in default view (open the Infrastructure lens).")
    check(omission_lines == expect_omissions, f"omission footer equals the §2.6 wording for these counts ({len(omission_lines)} lines)")

    # Legend: the three verbatim entries, then the route-colour text entry (P4 v2, list form: no colour in the list).
    legend = page.locator("section[aria-label='Legend'] li").all_text_contents()
    expect_legend = LEGEND + [route_colour_entry(payload, map_form=False)]
    check(legend == expect_legend, f"legend has the three verbatim entries and the route-colour entry (got {len(legend)} entries)")

    # Header and footer strings.
    header_status = page.locator("header .live-status").inner_text()
    check(header_status.startswith("Herdr: not running"), f"header reads 'Herdr: not running' (got '{header_status.strip()}')")
    expect_layout = "Layout: list (forced-t2)"
    check(expect_layout in footer, f"verification footer carries '{expect_layout}' (got: {footer})")
    check(payload["meta"]["tier"] == "T2" and payload["meta"]["tier_reason"] == "forced-t2", "served payload is the forced-T2 list (natural oracle says T1 — that is the point of the forced serve)")

    # Issues: config-dense carries one designed warning and no errors or infos.
    e, w, i = oracle["issueCounts"]["errors"], oracle["issueCounts"]["warnings"], oracle["issueCounts"]["infos"]
    if e + w + i > 0:
        check(page.locator("#issues-heading").count() == 1, "Issues section present when validation issues exist")
        count_line = page.locator("p.issues-count").inner_text().strip()
        check(count_line == issue_count_text(e, w, i), f"Issues count matches derive ('{count_line}')")

    # Design rule: substrate colour, language, landmarks.
    bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    check(bg == "rgb(21, 21, 20)", f"dark substrate #151514 applied to body (computed {bg})")
    check(page.evaluate("document.documentElement.lang") == "en", "page lang is en")
    check(page.locator("main").count() == 1 and page.locator("header").count() == 1 and page.locator("footer").count() == 1, "landmarks: one header, one main, one footer")

    # Lens toggle: aria-pressed flips, bar names appear, bar structure does not move.
    before = page.locator("li.bar").count()
    page.get_by_role("button", name="Infrastructure lens: off").click()
    check(page.get_by_role("button", name="Infrastructure lens: on").get_attribute("aria-pressed") == "true", "lens toggle reads on and aria-pressed=true")
    check(page.locator("li.bar p.bar-name").count() == len(expect_bars), "lens on reveals bar names")
    check(page.locator("li.bar").count() == before, "lens toggle does not add or remove bars (P3)")
    page.get_by_role("button", name="Infrastructure lens: on").click()

    assert_network(session, serve, "config-dense")
    session["context"].close()
    check(SHOT_LIST.exists() and SHOT_LIST.stat().st_size > 1000, f"list screenshot written: {SHOT_LIST.relative_to(REPO)}")


# ── MAP (T0) ─────────────────────────────────────────────────────────────────


def run_config_full_map(browser, serve: Serve) -> None:
    home = FIXTURES / "config-full"
    oracle = derive_oracle(home)
    payload = serve.payload()
    check(payload["meta"]["tier"] == "T0" and payload["geometry"] is not None, f"config-full is served at T0 with geometry (served {payload['meta']['tier']})")
    drawn = drawn_ids(payload)
    session = load_page(browser, serve.base, ready=MAP_READY, wait_poll=True)
    page = session["page"]
    # Route headers appear after the canvas has measured its nodes.
    page.wait_for_selector(ROUTE_HEADER, timeout=15000)
    print("config-full (T0 map): page loaded")

    # The map is mounted; the list is not.
    check(page.locator(MAP_READY).count() == 1, "React Flow container present (.react-flow)")
    check(page.locator("section.routes").count() == 0, "the list is not mounted when geometry is present")

    # Chrome shell (STRATEGY §8.2, 2026-12-17): collapsed by default — the map owns the viewport. The map controls
    # (Expand all / Collapse all / Infrastructure lens), the legend and the footers are only RENDERED once expanded.

    # Route headers: one per drawn route, in order, EXPANDED by default (user amendment 2026-12-01 supersedes the
    # collapsed default of §3.1 V1 / §3.2 and STRATEGY AC-5).
    headers = route_headers(page)
    check([h["id"] for h in headers] == drawn, f"route headers are the drawn routes in order ({[h['id'] for h in headers]})")
    check(all(h["expanded"] == "true" for h in headers), "every route header starts expanded (default, user amendment 2026-12-01)")
    names = {r["id"]: r for r in oracle["routes"]}
    labels_ok = all(h["label"] == route_label(names[h["id"]]) for h in headers)
    check(labels_ok, "each route header carries derive's accessible name (route, terminus, stations, live)")
    check(not hash_of(page), f"no hash on first load (got '{hash_of(page)}')")
    chrome_collapsed_facts(page, "config-full map")
    expand_chrome(page, "config-full map")
    check(hash_of(page) == "#chrome=open", f"expanding the chrome writes chrome=open to the hash (got '{hash_of(page)}')")

    # On screen and clickable: each header is hit-testable at its centre (the probe that found the unstyled map).
    hit_ok = True
    for h in headers:
        loc = page.locator(f"#canvas-route-{h['id']}")
        loc.scroll_into_view_if_needed()
        hit = page.evaluate(
            """(id) => { const b = document.getElementById('canvas-route-' + id).getBoundingClientRect();
                 const el = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
                 const btn = el && el.closest("button[id^='canvas-route-']");
                 return btn ? btn.id.replace('canvas-route-', '') : null; }""",
            h["id"],
        )
        if hit != h["id"]:
            hit_ok = False
    check(hit_ok, "every route header is on screen and its centre is hit-testable (not covered by the canvas)")

    # Outline parity: the reference outline lists every route and every bar (drawn or not).
    outline_routes = page.locator("section[aria-label='Outline'] h2[id^='route-']").count()
    check(outline_routes == len(oracle["routes"]), f"outline lists every route ({outline_routes} of {len(oracle['routes'])})")
    check(page.locator("section[aria-labelledby='outline-bars'] li").count() == len(payload["bars"]), f"outline lists every interchange ({len(payload['bars'])})")
    drawn_bars = [b for b in payload["bars"] if b["segment"] is not None]
    check(page.locator("[aria-roledescription='interchange']").count() == len(drawn_bars), f"canvas draws every bar with a transfer line ({len(drawn_bars)})")

    # Default bar labels are count-only (D-C): `I<n> · <agents>`, no names.
    # Bar labels only: station labels (also data-label, now drawn by default) are not bars.
    labels = page.eval_on_selector_all("[data-label][data-label^='I']", "els => els.map(e => e.textContent.trim())")
    check(labels and all(re.fullmatch(r"I\d+ · \d+", t) for t in labels), f"bar labels are count-only with the lens off ({labels[:3]}…)")
    check(page.locator("[data-lens-name]").count() == 0, "no bar names drawn with the lens off")

    # Every route starts open, so the first header click COLLAPSES it: aria-expanded flips, the hash carries the other
    # routes as explicit open ids, and its stations leave the canvas. Click again: it re-opens and the hash lists all.
    first = page.locator(f"#canvas-route-{drawn[0]}")
    all_stations = page.locator("[aria-roledescription='station']").count()
    first.click()
    check(expanded_map(page)[drawn[0]] == "false", f"clicking {drawn[0]} (open by default) collapses it")
    others = ",".join(d for d in drawn if d != drawn[0])
    check(hash_of(page) == f"#open={others}&chrome=open", f"hash lists the other routes as open, chrome still open (got '{hash_of(page)}')")
    check(0 < page.locator("[aria-roledescription='station']").count() < all_stations, f"collapsing {drawn[0]} removes only its stations")
    first.click()
    check(expanded_map(page)[drawn[0]] == "true", f"clicking {drawn[0]} again re-opens it")
    check(hash_of(page) == f"#open={','.join(drawn)}&chrome=open", f"hash lists every route again, chrome still open (got '{hash_of(page)}')")
    check(page.locator("[aria-roledescription='station']").count() == all_stations, "re-opening restores every station")

    # Infrastructure lens: writes lens=names and changes bar labels from count-only to name · kind.
    lens_off = page.get_by_role("button", name="Infrastructure lens: off")
    lens_off.click()
    check(page.get_by_role("button", name="Infrastructure lens: on").get_attribute("aria-pressed") == "true", "lens reads on and aria-pressed=true")
    check("lens=names" in hash_of(page), f"lens on writes lens=names to the hash (got '{hash_of(page)}')")
    lens_names = page.eval_on_selector_all("[data-lens-name]", "els => els.map(e => [e.dataset.lensName, e.textContent.trim()])")
    expect_lens = {b["id"]: f"{b['name']} · {'skill' if b['kind'] == 'skill' else 'MCP server'}" for b in drawn_bars if b["label"] is not None}
    check(len(lens_names) == len(expect_lens) and all(expect_lens.get(bid) == text for bid, text in lens_names), f"lens on shows `name · kind` for every labelled bar ({len(lens_names)})")
    page.get_by_role("button", name="Infrastructure lens: on").click()
    check("lens=names" not in hash_of(page), "lens off clears lens=names from the hash")
    check(page.locator("[data-lens-name]").count() == 0, "lens off removes the bar names")

    # Expand all: every header open and the hash lists the drawn routes. Collapse all: every header closed.
    page.get_by_role("button", name="Expand all").click()
    check(all(v == "true" for v in expanded_map(page).values()) and len(expanded_map(page)) == len(drawn), "Expand all sets every route header aria-expanded=true")
    check(hash_of(page) == "#open=" + ",".join(drawn) + "&chrome=open", f"Expand all writes every drawn route to the hash (got '{hash_of(page)}')")
    page.get_by_role("button", name="Collapse all").click()
    check(all(v == "false" for v in expanded_map(page).values()), "Collapse all sets every route header aria-expanded=false")
    check(hash_of(page) == "#open=none&chrome=open", "Collapse all writes open=none (explicit collapse persists across polls; no key = default expanded)")

    # hashchange: an edit to the hash (back/forward, a pasted link) is applied without a reload.
    page.evaluate("window.location.hash = '#open=R4,R2&lens=names'")
    page.wait_for_timeout(300)
    exp_hc = expanded_map(page)
    check(exp_hc.get("R4") == "true" and exp_hc.get("R2") == "true" and exp_hc.get("R1") == "false", f"a hashchange opens R2 and R4 without a reload ({exp_hc})")
    check(page.locator("[data-lens-name]").count() > 0, "a hashchange with lens=names turns the lens on")
    # Expansion survives live polls: the state lives in the hash, and at least two 2s polls pass here.
    page.wait_for_timeout(4500)
    check(expanded_map(page).get("R4") == "true" and expanded_map(page).get("R2") == "true", "expansion survives live polls (R2, R4 still open after two polls)")
    page.evaluate("window.location.hash = ''")
    page.wait_for_timeout(300)
    # An empty hash is the default: every route open (no `open` key), lens off. Collapse is written as open=none.
    check(all(v == "true" for v in expanded_map(page).values()) and page.locator("[data-lens-name]").count() == 0, "a cleared hash is the default: every route open, lens off")

    # chrome=open is a hash key like any other: the cleared hash above dropped it, so the shell collapsed again.
    check(page.locator("section[aria-label='Legend']").count() == 0, "a cleared hash collapses the chrome shell (chrome=open is the only open form)")
    expand_chrome(page, "config-full map (re-expanded)")
    check(hash_of(page) == "#chrome=open", f"re-expanding writes chrome=open back to the hash (got '{hash_of(page)}')")

    # The URL moves only in the hash: no navigation, no refetch of the document.
    check(len(session["documents"]) == 1, f"toggles never navigate: one document request ({len(session['documents'])})")

    # Footer: layout tier, parity, issue counts (non-zero only), generated.
    footer = page.locator("footer").inner_text()
    expect_layout = layout_text("T0", payload["meta"]["tier_reason"])
    check(expect_layout in footer, f"footer carries '{expect_layout}'")
    check(f"Roster parity: matches ({oracle['parity']['matched']} agents)" in footer, "footer carries the parity line")
    e, w, i = oracle["issueCounts"]["errors"], oracle["issueCounts"]["warnings"], oracle["issueCounts"]["infos"]
    expect_issues = footer_issue_text(e, w, i)
    check(expect_issues is not None and expect_issues in footer, f"footer carries the issue counts '{expect_issues}'")
    check(page.locator("section[aria-labelledby='outline-errors'] li").count() == e and page.locator("section[aria-labelledby='outline-warnings'] li").count() == w, "outline lists every error and warning line")

    # Legend: three fixed entries plus the route-colour entry. The chrome draws the state glyphs (●○■▨) as SVG, so the
    # third entry is checked by its words. The fourth is the swatch row: one swatch per drawn route, in its route order.
    legend = page.locator("section[aria-label='Legend'] li").all_text_contents()
    check(len(legend) == 4 and legend[:2] == LEGEND[:2], "legend has four entries (first two verbatim)")
    check(all(w in legend[2] for w in ("running", "idle", "blocked", "no live data. State never moves anything.")), "third legend entry names every state")
    expect_swatch_entry = route_colour_entry(payload, map_form=True)
    check(legend[3] == expect_swatch_entry, f"route-colour entry reads '{expect_swatch_entry}' (got '{legend[3] if len(legend) > 3 else None}')")
    swatch_ids = page.locator("section[aria-label='Legend'] [data-route-swatch]").evaluate_all("els => els.map(e => e.getAttribute('data-route-swatch'))")
    check(swatch_ids == [r["id"] for r in sorted((r for r in payload["routes"] if not r["empty"]), key=lambda r: r["order"])], f"legend shows one swatch per drawn route ({swatch_ids})")
    check(WHO in page.locator("section[aria-label='Omissions'] li").all_text_contents(), "who-commands-whom line present verbatim")
    bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    check(bg == "rgb(21, 21, 20)", f"dark substrate #151514 applied to body (computed {bg})")
    check(page.evaluate("document.documentElement.lang") == "en", "page lang is en")
    check(page.locator("main").count() == 1 and page.locator("header").count() == 1 and page.locator("footer").count() == 1, "landmarks: one header, one main, one footer")

    # A deep link restores the state (client-side hash, parsed on mount).
    deep = load_page(browser, serve.base, ready=MAP_READY, path="/#open=R3,R99,R3&lens=names&chrome=open")
    dp = deep["page"]
    dp.wait_for_selector(ROUTE_HEADER, timeout=15000)
    time.sleep(0.3)
    check(dp.locator("section[aria-label='Legend']").count() == 1 and dp.locator("header button[aria-expanded]").first.get_attribute("aria-expanded") == "true", "deep link chrome=open restores the expanded shell")
    exp = expanded_map(dp)
    check(exp.get("R3") == "true" and all(v == "false" for k, v in exp.items() if k != "R3"), f"deep link #open=R3 opens only R3 (unknown R99 ignored) ({exp})")
    check(dp.locator("[data-lens-name]").count() > 0, "deep link lens=names turns the lens on")
    check(dp.get_by_role("button", name="Infrastructure lens: on").count() == 1, "deep link reads the lens on in the header")
    deep["context"].close()

    # The first screen the owner sees: every route open (user amendment 2026-12-01), lens off.
    page.screenshot(path=str(SHOT_MAP), full_page=True)

    assert_network(session, serve, "config-full")
    session["context"].close()
    check(SHOT_MAP.exists() and SHOT_MAP.stat().st_size > 1000, f"map screenshot written: {SHOT_MAP.relative_to(REPO)}")


# ── DEGRADED WITH ISSUES (T0 map, issues in the outline and footer) ──────────


def run_config_broken(browser, serve: Serve, oracle_home: Path) -> None:
    oracle = derive_oracle(oracle_home)
    payload = serve.payload()
    check(payload["geometry"] is not None, f"config-broken is served with geometry (tier {payload['meta']['tier']}): the map mounts")
    session = load_page(browser, serve.base, ready=MAP_READY)
    page = session["page"]
    page.wait_for_selector(ROUTE_HEADER, timeout=15000)
    print("config-broken (T0 map, degraded with issues): page loaded")
    check(page.locator("section.routes").count() == 0, "no list on a geometry payload")
    chrome_collapsed_facts(page, "config-broken map")
    expand_chrome(page, "config-broken map")
    outline_routes = page.locator("section[aria-label='Outline'] h2[id^='route-']").count()
    check(outline_routes == len(oracle["routes"]), f"outline still lists every derivable route ({outline_routes})")
    check(len(route_headers(page)) == len(drawn_ids(payload)), f"canvas draws the drawable routes ({len(drawn_ids(payload))})")
    e, w, i = oracle["issueCounts"]["errors"], oracle["issueCounts"]["warnings"], oracle["issueCounts"]["infos"]
    check(page.locator("section[aria-labelledby='outline-errors'] li").count() == e, f"outline lists the {e} error lines")
    check(page.locator("section[aria-labelledby='outline-warnings'] li").count() == w, f"outline lists the {w} warning lines")
    check(page.locator("section[aria-labelledby='outline-infos'] li").count() == i, f"outline lists the {i} info lines")
    footer = page.locator("footer").inner_text()
    check(footer_issue_text(e, w, i) in footer, f"footer carries the issue counts ('{footer_issue_text(e, w, i)}')")
    check(page.locator("section[aria-labelledby='outline-unreadable'] li").count() == len(payload["verification"]["unreadable"]) and len(payload["verification"]["unreadable"]) > 0, "unreadable files listed in the outline")
    check("Roster parity: not run" in footer, "parity reads not run when the roster file is absent")
    check(not session["page_errors"] and not session["console_errors"], "no page or console errors on a broken config")
    check(all(u.startswith(serve.base) for _, u in session["requests"]), "broken-config page makes same-origin requests only")
    session["context"].close()


# ── EMPTY HOME (no drawn route: LIST) ────────────────────────────────────────


def run_empty(browser, serve: Serve) -> None:
    session = load_page(browser, serve.base, ready=LIST_READY)
    page = session["page"]
    print("empty home: page loaded")
    headings = page.locator("h2.route-heading").all_inner_texts()
    check(headings == ["R1 · builtin · 0 stations · no agents"], f"zero-agent home shows only the builtin route ({headings})")
    check(page.locator("p.empty-state").count() >= 1 and "No agents found" in page.locator("p.empty-state").first.inner_text(), "zero-agent empty state copy shown")
    check(page.locator("#issues-heading").count() == 1, "no-agents-dir warning surfaces in Issues")
    check(not session["page_errors"] and not session["console_errors"], "no page or console errors on an empty home")
    session["context"].close()


# ── ENV VAR (T0 map) ─────────────────────────────────────────────────────────


def run_min_env(browser, serve: Serve) -> None:
    oracle = derive_oracle(FIXTURES / "config-min")
    payload = serve.payload()
    check(payload["meta"]["config_home_label"] == "config", "payload config_home_label is the literal 'config'")
    check(payload["geometry"] is not None, "config-min is served with geometry (T0 map)")
    session = load_page(browser, serve.base, ready=MAP_READY)
    page = session["page"]
    page.wait_for_selector("section[aria-label='Outline'] h2[id^='route-']", state="attached", timeout=15000)
    expand_chrome(page, "config-min map")
    outline = page.eval_on_selector_all(
        "section[aria-label='Outline'] h2[id^='route-']", "els => els.map(e => e.getAttribute('aria-label'))"
    )
    expect = [route_label(r) for r in oracle["routes"]]
    check(outline == expect, f"config-min via PI_ATLAS_CONFIG_HOME: outline routes equal derive's ({outline})")
    check("Roster parity: matches (3 agents)" in page.locator("footer").inner_text(), "config-min parity matches 3 agents")
    check(not session["page_errors"] and not session["console_errors"], "no page or console errors on config-min")
    session["context"].close()


def main() -> int:
    if not (REPO / "web" / "dist" / "index.html").exists():
        print("web/dist is missing: run `npm run build:web` first", file=sys.stderr)
        return 2

    full_home = FIXTURES / "config-full"
    digest_before = tree_digest(full_home)

    with sync_playwright() as p:
        browser = p.chromium.launch()

        dense_home = FIXTURES / "config-dense"
        dense_digest = tree_digest(dense_home)
        serve_dense = start_serve(["--config-home", str(dense_home)])
        try:
            run_config_dense(browser, serve_dense)
        finally:
            serve_dense.stop()
        check(dense_digest == tree_digest(dense_home), "write-spy: config-dense tree unchanged")

        serve_full = start_serve(["--config-home", str(full_home)])
        try:
            run_config_full_map(browser, serve_full)
        finally:
            code = serve_full.stop()
        check(code == 0, f"serve exits 0 on SIGTERM (exit {code})")
        check("payload ready:" in serve_full.log(), "serve logged the initial payload")

        digest_after = tree_digest(full_home)
        check(digest_before == digest_after, "write-spy: config-full tree unchanged across serve + page session")

        broken_home = FIXTURES / "config-broken"
        broken_digest = tree_digest(broken_home)
        serve_broken = start_serve(["--config-home", str(broken_home)])
        try:
            run_config_broken(browser, serve_broken, broken_home)
        finally:
            serve_broken.stop()
        check(broken_digest == tree_digest(broken_home), "write-spy: config-broken tree unchanged")

        with tempfile.TemporaryDirectory(prefix="pi-atlas-empty-") as empty:
            serve_empty = start_serve(["--config-home", empty])
            try:
                run_empty(browser, serve_empty)
            finally:
                serve_empty.stop()

        serve_env = start_serve([], env_extra={"PI_ATLAS_CONFIG_HOME": str(FIXTURES / "config-min")})
        try:
            check("config home from PI_ATLAS_CONFIG_HOME" in serve_env.log(), "serve reports PI_ATLAS_CONFIG_HOME as the config home source")
            run_min_env(browser, serve_env)
        finally:
            serve_env.stop()
        browser.close()

    print("\n".join(evidence))
    if failures:
        print(f"\nV0 BROWSER TEST: FAIL ({len(failures)} failed)")
        for f in failures:
            print(f"  - {f}")
        return 1
    print(f"\nV0 BROWSER TEST: PASS ({sum(1 for e in evidence if e.startswith('  ok'))} checks)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
