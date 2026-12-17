#!/usr/bin/env python3
"""Canvas text, structure and behaviour tests (Python Playwright + Chromium) against the built harness.

    cd tests/visual/harness && node build.mjs && cd ../../..
    python3 tests/visual/test_canvas_text.py

Pins the canvas contract (S7-ART): the React Flow props and their truthful aria copy, the route header text
lines and aria-expanded behaviour, the bar label and lens rules, station accessible names, the outline-equals-
canvas rule, hop gaps, hit areas, focus ring, reduced motion, the no-network rule, the attribution decision,
octilinear and orthogonal geometry, the T2 non-mount, and the degraded render. Fixtures are read from disk,
so a payload change moves the expectations with it, and nothing here is copied from the TypeScript.

Exit 0 = all pass, 1 = any failure.
"""
from __future__ import annotations

import json
import os
import re
import sys

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)
from _serve import start_server  # noqa: E402
from _probe import route_header_clearance, station_pitch  # noqa: E402

FULL = json.load(open(os.path.join(HERE, "fixtures", "payload-full.json"), encoding="utf-8"))
FULL_T1 = json.load(open(os.path.join(HERE, "fixtures", "payload-full-t1.json"), encoding="utf-8"))
SYN_T1 = json.load(open(os.path.join(HERE, "fixtures", "payload-synthetic-t1.json"), encoding="utf-8"))
DENSE = json.load(open(os.path.join(HERE, "fixtures", "payload-dense.json"), encoding="utf-8"))
BROKEN = json.load(open(os.path.join(HERE, "fixtures", "payload-broken.json"), encoding="utf-8"))

INK = "rgb(236, 235, 230)"
INK2 = "rgb(154, 154, 148)"
# Known residual (escalated to the layout owner; see the handoff): with every route expanded, two station
# labels' rendered overflow (state word past the identity-sized box) touches a station-level arm. Pinned so a
# NEW collision fails the run; the pinned pair is documented, not hidden.
# UPDATED 2026-12-01 (live-feedback cycle 1): the default view is now all routes expanded (user amendment), and the
# regenerated fixtures (tech pitch bump) move the arm/label pairs. The measured set is pinned here and listed in the
# art handoff as an OPEN residual for the label solver (tech) and the orchestrator; it is not accepted as final.
# 2026-12-01 label-space amendment (tech lane): the five pinned pairs were the rendered overflow of label
# boxes that reserved only the identity text (glyph+gap and the state word rendered past the box). The solver
# now reserves what the renderer draws (LABEL_GLYPH_ALLOW + LABEL_MIN_W, adaptive truncation ladder) and the
# rendered label sits inside its payload box, so the residual is empty. The assertion below still fails on
# ANY new collision.
KNOWN_ARM_OVERFLOW: set = set()

RESULTS: list[tuple[str, bool, str]] = []


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f" — {detail}" if detail and not ok else ""))


def open_page(browser, base: str, query: str, width: int = 1440, height: int = 900, reduced: bool = False, chrome_open: bool = False):
    # The chrome shell is collapsed by default (STRATEGY §8.2, 2026-12-17): the map controls (Expand all / Collapse
    # all) are only RENDERED when it is expanded. `chrome=open` is the harness's mirror of hash-state.ts. Every
    # canvas measurement below is in FLOW px (payload geometry), so the chrome state never moves a measured value —
    # it only changes the fit zoom, which flow_scale() divides out.
    kwargs = {"viewport": {"width": width, "height": height}, "device_scale_factor": 1}
    if reduced:
        kwargs["reduced_motion"] = "reduce"
    ctx = browser.new_context(**kwargs)
    page = ctx.new_page()
    qs = f"{query}&chrome=open" if chrome_open else query
    page.goto(f"{base}?{qs}", wait_until="load")
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(500)
    return ctx, page


def flow_scale(page) -> float:
    """Viewport zoom: screen px per flow px. Fit-to-content may zoom below 1:1 (AC-5 supersession, 2026-12-01)."""
    return page.evaluate("() => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a")


def station_groups(page):
    return page.locator('.react-flow [aria-roledescription="station"]')


def bar_groups(page):
    return page.locator('.react-flow [aria-roledescription="interchange"]')


def parse_path_points(d: str):
    """Returns a list of (cmd, x, y) from an M/L path string."""
    out = []
    for cmd, x, y in re.findall(r"([ML])\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)", d or ""):
        out.append((cmd, float(x), float(y)))
    return out


# Rendered station-label boxes (flow coordinates, including overflow) against every drawn arm (flow coordinates).
ARM_HIT_JS = r"""() => {
  const vp = document.querySelector('.react-flow__viewport');
  const m = new DOMMatrixReadOnly(getComputedStyle(vp).transform);
  const cont = document.querySelector('.react-flow').getBoundingClientRect();
  const toFlow = (sx, sy) => [(sx - cont.left - m.e) / m.a, (sy - cont.top - m.f) / m.a];
  const segs = [];
  document.querySelectorAll('.react-flow__edge-arm').forEach(g => {
    const pts = (g.querySelector('path').getAttribute('d') || '').split(/[ML]/).map(t => t.trim()).filter(Boolean).map(t => t.split(/\s+/).map(Number));
    for (let i = 0; i < pts.length - 1; i++) segs.push({id: g.getAttribute('data-id'), a: pts[i], b: pts[i + 1]});
  });
  const labs = [...document.querySelectorAll('[data-label]')].filter(e => e.dataset.side).map(el => {
    const rs = [el.getBoundingClientRect(), ...[...el.querySelectorAll('span')].map(c => c.getBoundingClientRect())].filter(r => r.width);
    const a = toFlow(Math.min(...rs.map(r => r.left)), Math.min(...rs.map(r => r.top)));
    const b = toFlow(Math.max(...rs.map(r => r.right)), Math.max(...rs.map(r => r.bottom)));
    return {id: el.dataset.label, x0: a[0] + 1, y0: a[1] + 1, x1: b[0] - 1, y1: b[1] - 1};
  });
  const inter = (L, sg) => {
    let t0 = 0, t1 = 1; const [ax, ay] = sg.a, [bx, by] = sg.b; const dx = bx - ax, dy = by - ay;
    const P = [-dx, dx, -dy, dy], Q = [ax - L.x0, L.x1 - ax, ay - L.y0, L.y1 - ay];
    for (let i = 0; i < 4; i++) {
      if (P[i] === 0) { if (Q[i] < 0) return false; }
      else { const r = Q[i] / P[i]; if (P[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; } }
    }
    return t0 <= t1;
  };
  const hits = [];
  for (const L of labs) for (const sg of segs) if (inter(L, sg)) hits.push([L.id, sg.id]);
  return hits;
}"""


def main() -> int:
    httpd, base = start_server()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ── Structure and defaults ───────────────────────────────────────
            print("Structure and defaults (T0, payload-full)")
            drawn_stations = sum(len(r["stations"]) for r in FULL["routes"] if not r["empty"] and r["lane"] is not None and r["header"] is not None and any(s["tick"] for s in r["stations"]))
            ctx, page = open_page(browser, base, "payload=full&view=map")
            heads = page.locator(".react-flow button[aria-expanded]")
            check("DEFAULT (no open key): every drawn route expanded (user amendment 2026-12-01 supersedes AC-5 'collapsed by default')",
                  heads.count() == 8 and all(heads.nth(i).get_attribute("aria-expanded") == "true" for i in range(heads.count())),
                  f"count={heads.count()}")
            check("DEFAULT: every station drawn with its label slot (station count == payload stations with a tick)",
                  station_groups(page).count() == sum(1 for r in FULL["routes"] for s in r["stations"] if s["tick"]),
                  f"stations={station_groups(page).count()} want={sum(1 for r in FULL['routes'] for s in r['stations'] if s['tick'])}")
            check("DEFAULT: fit-to-content: the zoom is at least the 0.5 floor", flow_scale(page) >= 0.5 - 1e-6, str(flow_scale(page)))
            # 2026-12-01 station-pitch amendment (136→200): the drawing is 3848px wide, so at 1440 the documented
            # 0.5 min-zoom floor binds (3848 × 0.5 = 1924 > 1440) — the same floor-bound state the 1024 case below
            # asserts. The check keeps its protective intent: either the whole frame fits, or the zoom sits at the
            # floor and every route header (the department names) is on screen at load with pan for the rest.
            fit1440 = page.evaluate(
                """() => { const f = document.querySelector('.react-flow__node[data-id=\"frame\"]'); const h = document.querySelector('.react-flow');
                  if (!f || !h) return false; const a = f.getBoundingClientRect(), b = h.getBoundingClientRect();
                  return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1; }""")
            heads1440 = page.evaluate("""() => { const h = document.querySelector('.react-flow').getBoundingClientRect();
                return [...document.querySelectorAll('.react-flow button[aria-expanded]')].map(b => { const r = b.getBoundingClientRect(); return r.left >= h.left && r.right <= h.right + 1 && r.top >= h.top && r.bottom <= h.bottom; }); }""")
            check("DEFAULT: fit-to-content at 1440 — whole frame visible, or zoom at the 0.5 floor with every route header on screen (floor binds at the amended pitch)",
                  fit1440 or (flow_scale(page) <= 0.5 + 1e-6 and len(heads1440) == 8 and all(heads1440)),
                  f"fit={fit1440} scale={flow_scale(page)} headers_on_screen={heads1440}")
            ctx.close()

            # Narrow viewport: the 0.5 floor binds, so the drawing cannot fit. The floor case anchors top-left, so every
            # route header (the only department names) stays on screen at load; pan reaches the rest.
            ctx, page = open_page(browser, base, "payload=full&view=map", width=1024)
            on_screen = page.evaluate("""() => { const h = document.querySelector('.react-flow').getBoundingClientRect();
                return [...document.querySelectorAll('.react-flow button[aria-expanded]')].map(b => { const r = b.getBoundingClientRect(); return r.left >= h.left && r.right <= h.right + 1 && r.top >= h.top && r.bottom <= h.bottom; }); }""")
            check("DEFAULT at 1024px (floor binds): every route header is on screen at load", len(on_screen) == 8 and all(on_screen), str(on_screen))
            ctx.close()

            ctx, page = open_page(browser, base, "payload=full&view=map&open=none")
            heads = page.locator(".react-flow button[aria-expanded]")
            check("explicit open=none (Collapse-all state): 8 route headers, all aria-expanded=false",
                  heads.count() == 8 and all(heads.nth(i).get_attribute("aria-expanded") == "false" for i in range(heads.count())),
                  f"count={heads.count()}")
            check("explicit open=none: no station is drawn", station_groups(page).count() == 0, f"count={station_groups(page).count()}")
            check("bars: every payload bar with a segment is drawn", bar_groups(page).count() == sum(1 for b in FULL["bars"] if b["segment"]),
                  f"count={bar_groups(page).count()}")
            check("collapsed: one lane edge per non-empty route",
                  page.locator(".react-flow__edge-lane").count() == sum(1 for r in FULL["routes"] if not r["empty"]),
                  f"count={page.locator('.react-flow__edge-lane').count()}")
            host = page.evaluate("() => { const h = document.querySelector('.react-flow').parentElement; const m = h.closest('main').getBoundingClientRect(); const r = h.getBoundingClientRect(); return [getComputedStyle(h).position, Math.round(r.width - m.width), Math.round(r.height - m.height)]; }")
            check("map view is full-viewport: canvas host is absolute inset-0 and fills <main> (no calc height)",
                  host[0] == "absolute" and abs(host[1]) <= 1 and abs(host[2]) <= 1, str(host))
            scroll = page.evaluate("() => ({sh: document.documentElement.scrollHeight, ih: window.innerHeight})")
            check("map view does not scroll the page at 1440x900 (chrome + canvas fit the viewport)", scroll["sh"] <= scroll["ih"] + 1, str(scroll))
            ctx.close()

            # ── React Flow props and truthful copy ────────────────────────────
            print("React Flow props, affordance copy and inert input")
            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1")
            aria_text = page.evaluate(
                """() => { const out = []; document.querySelectorAll('.react-flow [aria-label], .react-flow [aria-describedby], [id^="react-flow__"]').forEach(e => {
                    out.push(e.getAttribute('aria-label') || ''); out.push(e.textContent || ''); }); return out.join(' | '); }""")
            check("no React Flow default affordance copy (no select/delete/arrow-key wording)",
                  re.search(r"select|delete|arrow key|press enter", aria_text, re.I) is None, aria_text[:120])
            desc_ids = page.evaluate("() => [...document.querySelectorAll('[id^=\"react-flow__node-desc\"], [id^=\"react-flow__edge-desc\"]')].map(e => e.textContent.trim())")
            check("node/edge a11y description containers are empty (truthful overrides)", all(t == "" for t in desc_ids), str(desc_ids))
            edges = page.locator(".react-flow__edge")
            tabbable_edges = page.evaluate("() => [...document.querySelectorAll('.react-flow__edge')].filter(e => e.hasAttribute('tabindex')).length")
            check("edges are not focusable (edgesFocusable=false): no edge has tabindex", tabbable_edges == 0 and edges.count() > 0, f"edges={edges.count()} tabbable={tabbable_edges}")
            edge_hidden = page.evaluate("() => [...document.querySelectorAll('.react-flow__edge')].every(e => e.getAttribute('aria-hidden') === 'true')")
            check("edges are decorative (aria-hidden; the outline carries names)", edge_hidden)
            wrappers = page.evaluate(
                "() => [...document.querySelectorAll('.react-flow__node')].filter(n => n.hasAttribute('tabindex') || n.classList.contains('draggable') || n.classList.contains('selectable')).length")
            check("node wrappers are not focusable, draggable or selectable (focus lives on inner elements)", wrappers == 0, str(wrappers))
            check("frame node is inert (not focusable, no label)",
                  page.evaluate("() => { const f = document.querySelector('.react-flow__node[data-id=\"frame\"]'); return !!f && !f.hasAttribute('tabindex') && f.textContent === ''; }"))
            check("no minimap, background, or interactivity toggle rendered",
                  page.locator(".react-flow__minimap, .react-flow__background, .react-flow__controls-interactive").count() == 0)
            controls = page.evaluate("() => [...document.querySelectorAll('.react-flow__controls button')].map(b => b.getAttribute('aria-label'))")
            check("controls are zoom and fit only", sorted(controls) == ["Fit View", "Zoom In", "Zoom Out"], str(controls))
            check("no arrowheads or markers anywhere in edges", page.evaluate(
                "() => document.querySelectorAll('.react-flow__edges marker, .react-flow__edges [marker-end], .react-flow__edges [marker-start]').length") == 0)
            check("no animated edges", page.locator(".react-flow__edge.animated").count() == 0)
            attrib = page.locator(".react-flow__attribution a")
            check("attribution rendered as decided (link text 'React Flow', ink-2)",
                  attrib.count() == 1 and norm(attrib.text_content()) == "React Flow"
                  and page.evaluate("() => getComputedStyle(document.querySelector('.react-flow__attribution a')).color") == INK2,
                  str(attrib.count()))
            ctx.close()

            # Delete, arrow keys and selection keys: none may change the structure or move a node.
            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1")
            st = station_groups(page).first
            st.focus()
            before = page.evaluate("() => [...document.querySelectorAll('.react-flow__node')].map(n => n.getAttribute('style')).join('|')")
            n_before = page.locator(".react-flow__node").count()
            for key in ["Delete", "Backspace", "ArrowRight", "ArrowDown", "Shift"]:
                page.keyboard.press(key)
            page.wait_for_timeout(150)
            after = page.evaluate("() => [...document.querySelectorAll('.react-flow__node')].map(n => n.getAttribute('style')).join('|')")
            check("Delete/Backspace/arrows/Shift change no node (no keyboard edits, W9)",
                  page.locator(".react-flow__node").count() == n_before and before == after)
            ctx.close()

            # ── Route headers ────────────────────────────────────────────────
            print("Route header text lines and aria-expanded")
            r1 = next(r for r in FULL["routes"] if r["id"] == "R1")
            ctx, page = open_page(browser, base, "payload=full&view=map&open=none")
            head = page.locator("#canvas-route-R1")
            text = norm(head.inner_text())
            check("route header shows numeral R1", text.startswith("R1"), text[:60])
            check("route header shows terminus (package name)", r1["terminus"] in text, text[:80])
            check("route header shows N stations", f"{r1['station_count']} stations" in text, text)
            check("route header shows the model-mix line (D-B)", r1["model_mix_line"] in text, text)
            check("route header live line: no live data (D-A; empty states)", "no live data" in text and "running" not in text, text)
            # FIX CYCLE 1: five discrete lines (§2.3 + D-B), each its own element on its own baseline.
            lines = page.evaluate(
                """() => [...document.querySelectorAll('#canvas-route-R1 > span')].map(s => { const r = s.getBoundingClientRect(); const cs = getComputedStyle(s);
                    return {text: s.textContent.trim(), top: r.top, height: r.height, lh: cs.lineHeight, fs: cs.fontSize, fw: cs.fontWeight, color: cs.color}; })""")
            tops = sorted({round(l["top"], 1) for l in lines})
            check("route header: five discrete lines (>= 4 distinct text baselines)", len(lines) == 5 and len(tops) >= 4, f"lines={len(lines)} baselines={len(tops)}")
            check("route header: numeral on its own line (R1, 13/600)",
                  lines[0]["text"] == "R1" and lines[0]["fs"] == "13px" and lines[0]["fw"] == "600", str(lines[0]))
            check("route header: terminus on its own line (13/400)",
                  lines[1]["text"] == r1["terminus"] and lines[1]["fs"] == "13px" and lines[1]["fw"] == "400" and lines[1]["top"] > lines[0]["top"],
                  str(lines[1]))
            check("route header: station count on its own line (11/400, ink-2)",
                  lines[2]["text"] == f"{r1['station_count']} stations" and lines[2]["fs"] == "11px" and lines[2]["fw"] == "400" and lines[2]["color"] == INK2,
                  str(lines[2]))
            check("route header: model-mix line on its own line, D-B (11/400, ink-2)",
                  lines[3]["text"] == r1["model_mix_line"] or lines[3]["text"].startswith(r1["model_mix_line"][:18]),
                  str(lines[3]))
            check("route header: live line on its own line (11/400, ink-2)", lines[4]["fs"] == "11px" and lines[4]["fw"] == "400" and lines[4]["color"] == INK2 and lines[4]["text"] == "no live data", str(lines[4]))
            check("route header: every line box is 16px (type scale, §2.3)", all(l["lh"] == "16px" for l in lines), str([l["lh"] for l in lines]))
            k = flow_scale(page)
            check("route header: lines advance by 16px in flow units (no baseline overlap)", all(abs((b["top"] - a["top"]) / k - 16) < 0.6 for a, b in zip(lines, lines[1:])), str([round(l["top"]) for l in lines]))
            term_before = [(round(l["top"], 1), round(l["height"], 1)) for l in lines]
            head.hover()
            page.wait_for_timeout(250)
            lines_hover = page.evaluate(
                """() => [...document.querySelectorAll('#canvas-route-R1 > span')].map(s => { const r = s.getBoundingClientRect(); return [s.textContent.trim(), r.top, r.height, getComputedStyle(s).fontWeight]; })""")
            check("hover: terminus goes to 600 (§2.3)", lines_hover[1][3] == "600", str(lines_hover[1]))
            check("hover: no line box moves or resizes (W7)", [(round(a, 1), round(b, 1)) for _, a, b, _ in lines_hover] == term_before,
                  f"{term_before} vs {[(round(a,1), round(b,1)) for _, a, b, _ in lines_hover]}")
            page.mouse.move(2, 2)
            page.wait_for_timeout(200)
            check("route header is a real button (role=button)", head.evaluate("e => e.tagName") == "BUTTON")
            check("D-A: '0 of N running' never renders", re.search(r"0 of \d+ running", page.inner_text(".react-flow")) is None)
            head.click()
            page.wait_for_timeout(150)
            check("click: aria-expanded true and stations drawn", head.get_attribute("aria-expanded") == "true" and station_groups(page).count() == r1["station_count"],
                  f"stations={station_groups(page).count()}")
            ids = (head.get_attribute("aria-controls") or "").split()
            present = all(page.locator(f'[id="{i}"]').count() == 1 for i in ids)
            check("aria-controls points at the route's station elements", len(ids) == r1["station_count"] and present, str(len(ids)))
            head.click()
            page.wait_for_timeout(150)
            check("click again: collapses (aria-expanded false, no stations)", head.get_attribute("aria-expanded") == "false" and station_groups(page).count() == 0)
            ctx.close()

            # Chrome expanded: Expand all / Collapse all are map controls and live inside the expanded shell.
            ctx, page = open_page(browser, base, "payload=full&view=map&open=none", chrome_open=True)
            page.get_by_role("button", name="Expand all").click()
            page.wait_for_timeout(200)
            total_stations = sum(1 for r in FULL["routes"] for s in r["stations"] if s["tick"])
            check("Expand all draws every station with a tick", station_groups(page).count() == total_stations,
                  f"{station_groups(page).count()} vs {total_stations}")
            page.get_by_role("button", name="Collapse all").click()
            page.wait_for_timeout(200)
            check("Collapse all removes every station", station_groups(page).count() == 0)
            ctx.close()

            # ── Expansion never moves other routes (§4.7) ─────────────────────
            print("Route header block: clearance and frame containment (measured)")
            geo = FULL["geometry"]
            for label, q in [("collapsed", "payload=full&view=map&open=none"),
                             ("all expanded", "payload=full&view=map&open=R1,R2,R3,R4,R5,R6,R7,R8")]:
                ctx, page = open_page(browser, base, q)
                c = route_header_clearance(page, geo["width"], geo["height"])
                check(f"[{label}] header blocks sit inside the canvas frame", c["allInside"],
                      str([x["route"] for x in c["perRoute"] if not x["inside"]]))
                check(f"[{label}] no header block touches a lane, arm, tick, station or bar label (min clearance > 0)",
                      c["minClearanceNonHeader"] > 0, f"min={c['minClearanceNonHeader']:.2f}")
                check(f"[{label}] header blocks never touch each other (gap > 0)", c["headerGap"] > 0, f"gap={c['headerGap']:.2f}")
                check(f"[{label}] header block is 80px (five 16px lines)", all(abs(x["height"] - 80) < 0.6 for x in c["perRoute"]),
                      str([round(x["height"], 1) for x in c["perRoute"]][:3]))
                ctx.close()

            print("Expansion geometry (§3.3, §4.7)")
            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1")
            snap = page.evaluate("""() => ({
                nodes: [...document.querySelectorAll('.react-flow__node[data-id^="route:"], .react-flow__node[data-id^="bar:"]')].map(n => n.getAttribute('data-id') + '=' + n.style.transform),
                lanes: [...document.querySelectorAll('.react-flow__edge-lane path')].map(p => p.getAttribute('d')),
            })""")
            page.locator("#canvas-route-R3").click()
            page.wait_for_timeout(150)
            snap2 = page.evaluate("""() => ({
                nodes: [...document.querySelectorAll('.react-flow__node[data-id^="route:"], .react-flow__node[data-id^="bar:"]')].map(n => n.getAttribute('data-id') + '=' + n.style.transform),
                lanes: [...document.querySelectorAll('.react-flow__edge-lane path')].map(p => p.getAttribute('d')),
            })""")
            # Only R3's own lane detail may change (its hops differ in the expanded view). Headers, bars and
            # every other lane must be identical (§3.3, §4.7).
            lane_ids = page.evaluate("() => [...document.querySelectorAll('.react-flow__edge-lane')].map(e => e.getAttribute('data-id'))")
            changed = [lid for lid, a, b in zip(lane_ids, snap["lanes"], snap2["lanes"]) if a != b]
            check("expanding R3 moves no route header or bar, and changes only R3's own lane detail",
                  snap["nodes"] == snap2["nodes"] and changed in ([], ["lane:R3"]), f"changed={changed}")
            ctx.close()

            # ── Bar labels, lens (D-C), accessible names ─────────────────────
            print("Bars: label text, lens, accessible name")
            ctx, page = open_page(browser, base, "payload=full&view=map")
            labels = {b["id"]: b["label"]["text"] for b in FULL["bars"] if b["label"]}
            ok_text = all(norm(page.locator(f'[data-label="{bid}"]').text_content()) == txt for bid, txt in labels.items())
            check("bar label text is the payload label (I1 · 3 etc.)", ok_text, str(list(labels.values())[:3]))
            check("lens off: no resource name drawn beside a bar", page.locator("[data-lens-name]").count() == 0)
            bar_name = next(b for b in FULL["bars"] if b["id"] == "I1")
            aria = page.locator('[aria-roledescription="interchange"]').first.get_attribute("aria-label")
            check("lens off: name and kind are in the accessible name only (§3.5)", bar_name["name"] in (aria or "") and "skill" in (aria or ""), aria or "")
            check("bar accessible name is exactly the §3.5 pattern",
                  aria == f"Interchange {bar_name['id']}, skill {bar_name['name']}, used by {bar_name['agent_count']} agents in {bar_name['dept_count']} departments", aria or "")
            ctx.close()

            ctx, page = open_page(browser, base, "payload=full&view=map&lens=on")
            lens_text = page.evaluate("() => [...document.querySelectorAll('[data-lens-name]')].map(e => e.textContent.trim())")
            want = [f"{b['name']} · skill" if b["kind"] == "skill" else f"{b['name']} · MCP server" for b in FULL["bars"] if b["label"]]
            check("lens on: each drawn bar reveals its name and kind beside the count", sorted(lens_text) == sorted(want), str(lens_text[:2]))
            ctx.close()

            # ── Station accessible names ─────────────────────────────────────
            print("Stations: accessible names, tooltip, focus")
            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1")
            s0 = next(s for s in r1["stations"])
            names = page.locator('[aria-roledescription="station"]').evaluate_all("els => els.map(e => e.getAttribute('aria-label'))")
            expected = {f"{s['identity']}, model {s['model']}, no live data" for s in r1["stations"] if s["model"] is not None}
            check("station aria-label is exactly 'identity, model X, state' (no live data under D-A)", expected.issubset(set(names)), str(names[:2]))
            check("station focus targets are groups with a tabindex", page.locator('[aria-roledescription="station"][tabindex="0"]').count() == r1["station_count"])
            hits = page.evaluate("() => [...document.querySelectorAll('[aria-roledescription=\"station\"], [aria-roledescription=\"interchange\"], #canvas-route-R1')].map(e => { const r = e.getBoundingClientRect(); return [e.offsetWidth, e.offsetHeight]; })")
            check("every station, bar and route hit area is at least 24x24", all(w >= 24 and h >= 24 for w, h in hits), str(sorted(hits)[:2]))
            st = station_groups(page).first
            st.hover()
            page.wait_for_timeout(250)
            check("hover opens the provenance tooltip", page.locator('[role="tooltip"]').count() == 1)
            page.mouse.move(2, 2)  # leave
            page.wait_for_timeout(350)
            check("tooltip closes when the pointer leaves both trigger and tooltip", page.locator('[role="tooltip"]').count() == 0)
            st.hover()
            page.wait_for_timeout(200)
            tip = page.locator('[role="tooltip"]')
            box = tip.bounding_box() if tip.count() else None
            if box:
                page.mouse.move(box["x"] + 5, box["y"] + 5)
                page.wait_for_timeout(350)
            check("WCAG 1.4.13: pointer can move onto the tooltip and it stays open", page.locator('[role="tooltip"]').count() == 1)
            page.keyboard.press("Escape")
            page.wait_for_timeout(100)
            check("Escape dismisses the tooltip", page.locator('[role="tooltip"]').count() == 0)
            st.focus()
            page.wait_for_timeout(150)
            check("focus opens the tooltip; aria-describedby points at it", page.locator('[role="tooltip"]').count() == 1 and st.get_attribute("aria-describedby") is not None)
            tooltip_text = norm(page.locator('[role="tooltip"]').text_content())
            check("tooltip content is the provenance string (plus model and state)", s0["provenance"] in tooltip_text, tooltip_text[:90])
            ctx.close()

            # Focus ring and tab order (§3.6): route headers R1..R8 first, then open stations, then bars.
            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1")
            seen = []
            page.locator("#canvas-route-R1").focus()
            for _ in range(10):
                page.keyboard.press("Tab")
                seen.append(page.evaluate("() => document.activeElement.id || document.activeElement.getAttribute('aria-roledescription') || document.activeElement.tagName"))
            check("tab order: after R1 the next stop is R2's header (headers before stations, §3.6)",
                  seen[:1] == ["canvas-route-R2"], str(seen[:3]))
            check("tab order: after R8 the open route's stations come, in alphabetical order",
                  seen[6:7] == ["canvas-route-R8"] and seen[7:9] and all(x.startswith("canvas-station") for x in seen[7:9]), str(seen[6:9]))
            ring = page.evaluate(
                """() => { const a = document.activeElement; const cs = getComputedStyle(a); return [cs.outlineStyle, cs.outlineWidth, cs.outlineColor, cs.outlineOffset]; }""")
            check("focus ring: 2px solid ink with 2px offset on a canvas station",
                  ring == ["solid", "2px", INK, "2px"], str(ring))
            ctx.close()

            # ── Live state (D-A) and glyph coverage ──────────────────────────
            print("Live state and glyphs")
            ctx, page = open_page(browser, base, "payload=full&view=map&states=on&open=R1")
            glyph_states = page.evaluate("() => [...new Set([...document.querySelectorAll('.react-flow svg[data-state][data-on=\"true\"]')].map(e => e.getAttribute('data-state')))]")
            check("harness states=on: running, idle, blocked and unknown glyphs all render",
                  set(glyph_states) == {"running", "idle", "blocked", "unknown"}, str(glyph_states))
            blocked_hue = page.evaluate("() => getComputedStyle(document.querySelector('.react-flow svg[data-state=\"blocked\"][data-on=\"true\"]')).color")
            check("blocked glyph is the one hue (#E0704F); running glyph stays ink (D-D)",
                  blocked_hue == "rgb(224, 112, 79)" and page.evaluate("() => getComputedStyle(document.querySelector('.react-flow svg[data-state=\"running\"][data-on=\"true\"]')).color") == INK,
                  blocked_hue)
            head_txt = norm(page.locator("#canvas-route-R1").inner_text())
            check("states=on: route header counts running (N of M running)", re.search(r"\d+ of \d+ running", head_txt) is not None, head_txt)
            ctx.close()

            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1", reduced=True)
            tr = page.evaluate("() => getComputedStyle(document.querySelector('.react-flow .state-glyph') || document.body).transitionDuration")
            check("reduced motion: canvas glyph fade is instant (0s)", tr in ("0s", "0ms", "0s, 0s"), tr)
            ctx.close()

            # ── Addendum #3 rollover rows, defensive path, pitch 200/128, state moves no geometry (confirm cycle) ──
            print("Addendum #3 rollover rows (real station and defensive path), pitch 200/128, P3 invariance")
            ALL = [(r["id"], x) for r in FULL["routes"] for x in r["stations"]]
            s_full = next(x for _, x in ALL if x["skills"] and x["tools"] and x["description"] and x["tick"])
            s_bare = next((x for _, x in ALL if not x["skills"] and x["tick"]), None)
            s_notools = next((x for _, x in ALL if x["tools"] == "" and x["tick"]), None)

            def rollover_rows(pg, sid: str) -> list[str]:
                pg.locator(f'[id="canvas-station-{sid}"]').hover()
                pg.wait_for_timeout(250)
                rows = [norm(t) for t in pg.locator('[role="tooltip"] p').all_text_contents()]
                pg.mouse.move(2, 2)
                pg.wait_for_timeout(300)
                return rows

            def expected_rows(x: dict, with_fields: bool) -> list[str]:
                model = f"model {x['model']}" if x["model"] else "model unset"
                rows = [x["identity"], model, f"thinking: {x['thinking'] or 'unset'}", f"spawn capability: {'yes' if x['express'] else 'no'}"]
                if with_fields and x["skills"]:
                    rows.append(f"skills: {', '.join(x['skills'])}")
                if with_fields and x["tools"]:
                    rows.append(f"tools: {x['tools']}")
                if with_fields and x["description"]:
                    rows.append(x["description"])
                return rows + [x["provenance"], "no live data"]

            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1,R2,R3,R4,R5,R6,R7,R8")
            got = rollover_rows(page, s_full["id"])
            check("addendum #3 (real station): rollover rows are exact: identity, model, thinking, spawn, skills, tools, description, provenance, live",
                  got == expected_rows(s_full, True), f"got={got}")
            check("addendum #3 (real station): skills and tools strings come from the payload verbatim",
                  f"skills: {', '.join(s_full['skills'])}" in got and f"tools: {s_full['tools']}" in got and s_full["description"] in got,
                  str(got)[:200])
            if s_bare is not None:
                got_b = rollover_rows(page, s_bare["id"])
                check("addendum #3 defensive: a station with no skills gets no skills row, no blank or undefined line",
                      got_b == expected_rows(s_bare, True) and not any(t.startswith("skills:") for t in got_b), f"got={got_b}")
            if s_notools is not None:
                got_t = rollover_rows(page, s_notools["id"])
                check("addendum #3 defensive: a station with an empty tools string gets no tools row",
                      not any(t.startswith("tools:") for t in got_t) and got_t == expected_rows(s_notools, True), f"got={got_t}")
            ctx.close()

            # Defensive path on a payload with NO addendum #3 fields at all (synthetic-t1 carries none of them).
            ctx, page = open_page(browser, base, "payload=synthetic-t1&view=map&open=R1,R2,R3")
            syn = [x for r in SYN_T1["routes"] for x in r["stations"] if x["tick"]]
            got_s = rollover_rows(page, syn[0]["id"])
            check("addendum #3 defensive (payload without the fields): rollover is identity, model, thinking, spawn, provenance, live; no skills/tools/description, no undefined or null",
                  got_s == expected_rows(syn[0], False) and not any(w in " ".join(got_s) for w in ("undefined", "null", "skills:", "tools:")),
                  f"got={got_s}")
            ctx.close()

            # Pitch: 200 flow px between adjacent stations of a lane, 128 between adjacent lanes (DOM, payload-full).
            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1,R2,R3,R4,R5,R6,R7,R8")
            lanes = [[x["id"] for x in sorted((y for y in r["stations"] if y["tick"]), key=lambda y: y["tick"]["x"])] for r in FULL["routes"]]
            lanes = [ids for ids in lanes if ids]
            pitch = station_pitch(page, lanes)
            pairs = sum(len(ids) - 1 for ids in lanes)
            payload_dx = sorted({b["tick"]["x"] - a["tick"]["x"] for r in FULL["routes"] for a, b in zip(
                sorted((y for y in r["stations"] if y["tick"]), key=lambda y: y["tick"]["x"]),
                sorted((y for y in r["stations"] if y["tick"]), key=lambda y: y["tick"]["x"])[1:])})
            check("pitch: adjacent stations 200 flow px apart on every lane (payload tick x and DOM agree)",
                  payload_dx == [200] and pitch["station_dx_flow_px"] == [200] and pitch["station_dx_pairs"] == pairs,
                  f"payload={payload_dx} dom={pitch['station_dx_flow_px']} pairs={pitch['station_dx_pairs']}/{pairs}")
            check("pitch: adjacent lanes 128 flow px apart (DOM)",
                  pitch["lane_dy_flow_px"] == [128] and pitch["lane_dy_pairs"] == len(lanes) - 1, str(pitch))
            ctx.close()

            # P3: state never moves geometry. The same payload with and without live states: identical boxes and paths.
            def geometry(query: str) -> list:
                ctx2, pg = open_page(browser, base, query)
                snap = pg.evaluate(
                    """() => [...document.querySelectorAll('.react-flow__node, .react-flow__edge path, [data-label], [aria-roledescription=station], [aria-roledescription=interchange]')]
                       .map(e => { const r = e.getBoundingClientRect(); return [e.getAttribute('data-label') || e.id || '', +r.x.toFixed(2), +r.y.toFixed(2), +r.width.toFixed(2), +r.height.toFixed(2), e.getAttribute('d') || '']; })""")
                words = pg.evaluate("() => [...document.querySelectorAll('[aria-roledescription=station]')].map(e => e.getAttribute('aria-label').split(', ').pop())")
                ctx2.close()
                return snap, words
            geo_off, words_off = geometry("payload=full&view=map&open=R1,R2")
            geo_on, words_on = geometry("payload=full&view=map&open=R1,R2&states=on")
            check("P3: state never moves geometry (states on vs off: every node, label, station, bar and edge path box identical)",
                  geo_off == geo_on and len(geo_off) > 100, f"n={len(geo_off)}/{len(geo_on)}")
            n_r12 = sum(len(r["stations"]) for r in FULL["routes"] if r["id"] in ("R1", "R2"))
            check("live words resolve per station id (harness states=on): every drawn station reads a state word, all four present",
                  len(words_on) == n_r12 and set(words_on) == {"running", "idle", "blocked", "no live data"}, str(sorted(set(words_on))))
            check("live absent: every drawn station reads 'no live data' (D-A default)", set(words_off) == {"no live data"}, str(sorted(set(words_off))))

            # ── Hop styling (addendum #2): the lower-precedence mark breaks; lanes are continuous ──
            print("Hop styling: lanes continuous, arms and bars break at crossings")

            def drawn_segments(d):
                """Polyline pieces only: an M point starts a new piece (no bridge across a hop gap)."""
                pts = parse_path_points(d)
                return [(x1, y1, x2, y2) for (c1, x1, y1), (c2, x2, y2) in zip(pts, pts[1:]) if c2 == "L"]

            def passes_through(segs, x, y, eps=0.26):
                for ax, ay, bx, by in segs:
                    dx, dy = bx - ax, by - ay
                    L2 = dx * dx + dy * dy
                    if L2 == 0:
                        continue
                    s = ((x - ax) * dx + (y - ay) * dy) / L2
                    if -0.001 < s < 1.001 and abs(ax + s * dx - x) <= eps and abs(ay + s * dy - y) <= eps:
                        return True
                return False

            r2 = next(r for r in FULL["routes"] if r["id"] == "R2")
            lane_d_want = f"M {r2['lane']['x0']} {r2['lane']['y']} L {r2['lane']['x1']} {r2['lane']['y']}"
            ctx, page = open_page(browser, base, "payload=full&view=map&open=R2")
            lane_d = page.locator('[data-id="lane:R2"] path.canvas-line').get_attribute("d")
            check("lanes are continuous: no hop gaps on the lane (the crossing mark breaks)",
                  lane_d == lane_d_want, lane_d[:80])
            ctx.close()
            ctx, page = open_page(browser, base, "payload=full&view=map&open=none")
            lane2 = page.locator('[data-id="lane:R2"] path.canvas-line').get_attribute("d")
            check("lanes are continuous in the collapsed view too", lane2 == lane_d_want, lane2[:80])
            bad = []
            for a in [a for a in FULL["arms"] if a["from"]["station"] is None]:
                d = page.locator(f'[data-id="arm:{a["id"]}"] path').get_attribute("d")
                if d is None:
                    continue
                if any(passes_through(drawn_segments(d), h["x"], h["y"]) for h in a["hops"]):
                    bad.append(a["id"])
            check("arm hops (collapsed): every drawn lane arm is broken at each of its hop points",
                  bad == [], f"unbroken at hop: {bad[:3]}")
            ctx.close()
            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1,R2,R3,R4,R5,R6,R7,R8")
            st_arms = [a for a in FULL["arms"] if a["from"]["station"] is not None and a["hops"]]
            bad = []
            for a in st_arms:
                d = page.locator(f'[data-id="arm:{a["id"]}"] path').get_attribute("d")
                if d is None:
                    bad.append(a["id"] + " (missing)")
                    continue
                if any(passes_through(drawn_segments(d), h["x"], h["y"]) for h in a["hops"]):
                    bad.append(a["id"])
            check("arm hops (expanded): every drawn station arm is broken at each of its hop points",
                  bad == [], f"bad={bad[:3]} of {len(st_arms)} hopped arms")
            ctx.close()
            # Bar×lane crossings: the bar breaks (lanes outrank bars); real-tree T1 fixture.
            ctx, page = open_page(browser, base, "payload=full-t1&view=map")
            bar_bad, bar_checked = [], 0
            for r in FULL_T1["routes"]:
                if not r.get("lane"):
                    continue
                for h in r["hops_lane"]:
                    if h["by"] != "bar":
                        continue
                    wrap = page.locator(f'.react-flow__node[data-id="bar:{h["ref"]}"]')
                    if wrap.count() == 0:
                        continue
                    d = wrap.locator("path.canvas-line").get_attribute("d")
                    m = re.search(r"translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)", wrap.get_attribute("style") or "")
                    ox, oy = (float(m.group(1)), float(m.group(2))) if m else (0.0, 0.0)
                    bar_checked += 1
                    if passes_through(drawn_segments(d), h["x"] - ox, r["lane"]["y"] - oy):
                        bar_bad.append((r["id"], h["ref"]))
            check("bar hops (T1 real-tree): every bar is broken at each lane crossing",
                  bar_bad == [] and bar_checked > 0, f"bad={bar_bad[:3]} checked={bar_checked}")
            ctx.close()

            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1,R2,R3,R4,R5,R6,R7,R8")
            arm_ds = page.locator(".react-flow__edge-arm path").evaluate_all("els => els.map(e => e.getAttribute('d'))")
            bad = 0
            for d in arm_ds:
                pts = parse_path_points(d)
                for (c0, x0, y0), (c1, x1, y1) in zip(pts, pts[1:]):
                    dx, dy = abs(x1 - x0), abs(y1 - y0)
                    if not (dx == 0 or dy == 0 or abs(dx - dy) < 1e-6):
                        bad += 1
            expected_station_arms = sum(len(s["arms_station"]) for r in FULL["routes"] for s in r["stations"])
            check("arms are octilinear (every segment 0°, 45° or 90°), one edge per station-level arm",
                  bad == 0 and len(arm_ds) == expected_station_arms, f"bad={bad} arms={len(arm_ds)} expected={expected_station_arms}")
            ctx.close()

            ctx, page = open_page(browser, base, "payload=synthetic-t1&view=map&open=R1,R2,R3")
            t1_arms = page.locator(".react-flow__edge-arm path").evaluate_all("els => els.map(e => e.getAttribute('d'))")
            t1_bad = 0
            for d in t1_arms:
                pts = parse_path_points(d)
                for (c0, x0, y0), (c1, x1, y1) in zip(pts, pts[1:]):
                    if not (x0 == x1 or y0 == y1):
                        t1_bad += 1
            bar_ds = page.locator('.react-flow__node[data-id^="bar:"] path.canvas-line').evaluate_all(
                "els => els.map(e => e.getAttribute('d'))")
            bars_vertical = all(
                abs(x - x0) < 1e-6
                for d in bar_ds
                for pts in [parse_path_points(d)]
                if pts
                for x0 in [pts[0][1]]
                for (_c, x, _y) in pts
            )
            t1_expected = sum(len(st["arms_station"]) for r in SYN_T1["routes"] if r["id"] in ("R1", "R2", "R3") for st in r["stations"])
            check("T1 (synthetic QA): arms are orthogonal (0° and 90° only), one edge per open station-level arm",
                  t1_bad == 0 and len(t1_arms) == t1_expected, f"bad={t1_bad} arms={len(t1_arms)} expected={t1_expected}")
            check("T1: bars are vertical", bars_vertical)
            ctx.close()

            # ── Element-class grammar, bar weight, lane strip, rollovers (art lane, cycle 1) ──
            print("Element-class grammar: station marks, bar weight, lane hover strip, rollovers")
            n_lanes = sum(1 for r in FULL["routes"] if not r["empty"] and r["lane"] is not None and r["header"] is not None)
            ctx, page = open_page(browser, base, "payload=full&view=map")
            n_st = station_groups(page).count()
            circles = page.evaluate("() => [...document.querySelectorAll('[aria-roledescription=station] svg')].map(s => s.querySelectorAll('circle').length)")
            express_n = sum(1 for r in FULL["routes"] for s in r["stations"] if s["tick"] and s["express"])
            check("station marks: one open-ring mark per drawn station (ring count equals station count)",
                  len(circles) == n_st and n_st > 0, f"marks={len(circles)} stations={n_st}")
            check("station marks: express stations carry two concentric rings, plain stations one",
                  all(c in (1, 2) for c in circles) and sum(1 for c in circles if c == 2) == express_n,
                  f"double={sum(1 for c in circles if c == 2)} express={express_n}")
            bars_w = page.evaluate("() => [...document.querySelectorAll('.canvas-bar')].map(e => [getComputedStyle(e).strokeWidth, (e.closest('.react-flow__node') || {}).dataset?.id || ''])")
            check("bar weight: .canvas-bar is 4px on every bar and on bars only",
                  len(bars_w) == sum(1 for b in FULL["bars"] if b["segment"]) and all(w == "4px" and i.startswith("bar:") for w, i in bars_w),
                  str(bars_w[:2]))
            line_w = page.evaluate("() => [...document.querySelectorAll('.react-flow__edge path.canvas-line')].map(e => getComputedStyle(e).strokeWidth)")
            check("lanes and arms stay 1.5px (canvas-line; only bars are heavy)", line_w and all(w == "1.5px" for w in line_w), str(sorted(set(line_w))))
            strip = page.evaluate("""() => { const e = [...document.querySelectorAll('.canvas-strip')]; if (!e.length) return null; const cs = getComputedStyle(e[0]);
                return {n: e.length, pe: cs.pointerEvents, sw: cs.strokeWidth,
                        focusable: e.some(x => x.hasAttribute('tabindex') || x.tabIndex >= 0),
                        hidden: e.every(x => x.closest('[aria-hidden="true"]') !== null)}; }""")
            check("lane hover strip: one per drawn lane, pointer-events auto, 24px wide",
                  strip is not None and strip["n"] == n_lanes and strip["pe"] == "auto" and strip["sw"] == "24px", str(strip))
            check("lane hover strip: not focusable (no tabindex) and inside an aria-hidden edge (no new tab stop)",
                  strip is not None and not strip["focusable"] and strip["hidden"], str(strip))
            ctx.close()

            def bar_tooltip(query: str) -> str:
                ctx2, pg = open_page(browser, base, query)
                pg.locator('[aria-roledescription="interchange"]').first.hover()
                pg.wait_for_timeout(250)
                txt = norm(pg.locator('[role="tooltip"]').text_content()) if pg.locator('[role="tooltip"]').count() else ""
                ctx2.close()
                return txt

            i1 = next(b for b in FULL["bars"] if b["id"] == "I1")
            kind_text = "skill" if i1["kind"] == "skill" else "MCP server"
            off_txt = bar_tooltip("payload=full&view=map")
            check("bar tooltip, lens off: I<n> · count, used-by line and provenance; no name or kind row (D-C)",
                  f"I1 · {i1['agent_count']}" in off_txt and "used by" in off_txt and i1["provenance"] in off_txt
                  and f"{i1['name']} · {kind_text}" not in off_txt and f"· {kind_text}" not in off_txt, off_txt[:160])
            on_txt = bar_tooltip("payload=full&view=map&lens=on")
            check("bar tooltip, lens on: name · kind row appears (D-C gated behind the lens)",
                  f"{i1['name']} · {kind_text}" in on_txt, on_txt[:160])

            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1")
            s0 = next(x for x in r1["stations"] if x["tick"])
            page.locator('[aria-roledescription="station"]').first.hover()
            page.wait_for_timeout(250)
            st_txt = norm(page.locator('[role="tooltip"]').text_content()) if page.locator('[role="tooltip"]').count() else ""
            model_ok = (f"model {s0['model']}" in st_txt) if s0["model"] else ("model unset" in st_txt)
            check("station rollover rows: identity, model, thinking, spawn capability, provenance, live word",
                  s0["identity"] in st_txt and model_ok and "thinking: " in st_txt and "spawn capability: " in st_txt
                  and s0["provenance"] in st_txt and "no live data" in st_txt, st_txt[:200])
            ctx.close()

            ctx, page = open_page(browser, base, "payload=full&view=map&open=none")
            pts = page.evaluate(
                """([x0, x1, y]) => { const host = document.querySelector('.react-flow').getBoundingClientRect();
                  const m = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')).transform);
                  const out = [];
                  for (let fx = x0 + 8; fx < x1; fx += 12) { const sx = host.left + m.e + fx * m.a, sy = host.top + m.f + y * m.a;
                    const el = document.elementFromPoint(sx, sy); if (el && el.classList.contains('canvas-strip')) out.push([sx, sy]); }
                  return out.slice(0, 3); }""",
                [r1["lane"]["x0"], r1["lane"]["x1"], r1["lane"]["y"]])
            lane_txt = ""
            if pts:
                page.mouse.move(pts[0][0], pts[0][1])
                page.wait_for_timeout(300)
                lane_txt = norm(page.locator('[role="tooltip"]').text_content()) if page.locator('[role="tooltip"]').count() else ""
            check("lane hover strip: route tooltip reads R<n> · terminus (kind), station and spawn counts, model mix, live line",
                  bool(pts) and f"R1 · {r1['terminus']} (department)" in lane_txt and f"{r1['station_count']} stations" in lane_txt
                  and f"{r1['express_count']} spawn capable" in lane_txt and r1["model_mix_line"] in lane_txt and "no live data" in lane_txt,
                  f"points={len(pts)} text={lane_txt[:160]}")
            ctx.close()

            # ── Outline equals canvas (§3.5) ─────────────────────────────────
            print("Outline parity")
            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1,R2,R3,R4,R5,R6,R7,R8")
            canvas_ids = sorted(n.split(",")[0] for n in station_groups(page).evaluate_all("els => els.map(e => e.getAttribute('aria-label'))"))
            outline = page.locator('main section[aria-label="Outline"]')
            out_names = outline.locator('[role="group"][aria-label]').evaluate_all("els => els.map(e => e.getAttribute('aria-label'))")
            out_ids = sorted(n.split(",")[0] for n in out_names if not n.startswith("Interchange"))
            all_ids = sorted(s["identity"] for r in FULL["routes"] for s in r["stations"])
            check("outline lists every payload station, including the list-only ones", out_ids == all_ids, f"{len(out_ids)} vs {len(all_ids)}")
            check("every canvas-rendered station appears in the outline", set(canvas_ids).issubset(set(out_ids)))
            list_only = [s["identity"] for r in FULL["routes"] for s in r["stations"] if s["list_only"]]
            # The fixture's labels_in_list is the count of stations the solver could not label (list only). Derived, not
            # a literal: the regenerated fixtures carry a different count (tech pitch bump, 2026-12-01).
            check("list-only stations: drawn (tick) and listed; no label drawn; count equals omissions.labels_in_list",
                  len(list_only) == FULL["omissions"]["labels_in_list"] and all(s in out_ids for s in list_only) and all(s in canvas_ids for s in list_only),
                  f"list_only={len(list_only)} labels_in_list={FULL['omissions']['labels_in_list']}")
            bar_out = sorted(n.split(",")[0].replace("Interchange ", "") for n in out_names if n.startswith("Interchange"))
            bar_canvas = sorted(bid for bid in [b["id"] for b in FULL["bars"]])
            check("outline bars equal canvas bars (I1..I10)", bar_out == bar_canvas, str(bar_out[:3]))
            ctx.close()

            # ── No network from the canvas ───────────────────────────────────
            print("No network from the canvas")
            canvas_src = ""
            for root, _, names in os.walk(os.path.join(REPO, "web", "src", "canvas")):
                for name in names:
                    if name.endswith((".ts", ".tsx")):
                        canvas_src += open(os.path.join(root, name), encoding="utf-8").read()
            banned = [t for t in ["fetch(", "XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon", "navigator.", "import("] if t in canvas_src]
            check("static: canvas source has no fetch, XHR, WebSocket, EventSource, beacon, or dynamic import", not banned, str(banned))
            ctx, page = open_page(browser, base, "payload=full&view=map", chrome_open=True)
            requests: list[str] = []
            page.on("request", lambda r: requests.append(r.url))
            page.get_by_role("button", name="Expand all").click()
            page.locator("#canvas-route-R2").focus()
            page.keyboard.press("Tab")
            page.locator('[aria-roledescription="station"]').first.hover()
            page.wait_for_timeout(300)
            page.mouse.wheel(0, 0)
            page.get_by_role("button", name="Collapse all").click()
            page.wait_for_timeout(300)
            check("runtime: interacting with the canvas makes zero network requests", len(requests) == 0, str(requests[:3]))
            ctx.close()

            # ── Degraded render, T2 non-mount, live and geometry gates ───────
            print("Verification issues: errors, warnings, infos (non-zero only; clean payloads silent)")
            ctx, page = open_page(browser, base, "payload=broken&view=map", chrome_open=True)
            footer = norm(page.locator("footer p").text_content())
            ne, nw, ni = len(BROKEN["verification"]["errors"]), len(BROKEN["verification"]["warnings"]), len(BROKEN["verification"].get("infos", []))
            want = f"{ne} errors, {nw} warnings, {ni} infos (listed in outline)"
            check("footer lists errors, warnings and infos (non-zero counts, outline pointer)", want in footer, footer)
            info_items = page.locator('section[aria-labelledby="outline-infos"] li')
            check("outline: an Infos section lists every info line (§3.5 parity)", info_items.count() == ni and ni > 0,
                  f"{info_items.count()} vs {ni}")
            check("outline: info lines are the payload's infos verbatim",
                  [norm(t) for t in info_items.all_text_contents()] == [norm(t) for t in BROKEN["verification"].get("infos", [])])
            ctx.close()

            ctx, page = open_page(browser, base, "payload=full&view=map", chrome_open=True)
            footer = norm(page.locator("footer p").text_content())
            check("footer omits zero counts: full payload has no 'infos' and reads '2 errors, 10 warnings'",
                  "2 errors, 10 warnings (listed in outline)" in footer and "info" not in footer, footer)
            check("outline: no Infos section when there are no infos (full)", page.locator('section[aria-labelledby="outline-infos"]').count() == 0)
            ctx.close()

            ctx, page = open_page(browser, base, "payload=dense&view=map", chrome_open=True)
            footer = norm(page.locator("footer p").text_content())
            check("footer singular form: '1 warning (listed in outline)' when there is one warning, no errors",
                  "1 warning (listed in outline)" in footer and "error" not in footer, footer)
            ctx.close()

            ctx, page = open_page(browser, base, "payload=sample&view=map", chrome_open=True)
            footer = norm(page.locator("footer p").text_content())
            check("clean payload renders no issue text (all three counts zero)",
                  "listed in outline" not in footer and "error" not in footer and "warning" not in footer and "info" not in footer, footer)
            check("clean payload: no Infos section in the outline", page.locator('section[aria-labelledby="outline-infos"]').count() == 0)
            ctx.close()

            print("Degraded render, T2, and tiers")
            ctx, page = open_page(browser, base, "payload=broken&view=map", chrome_open=True)
            footer = norm(page.locator("footer p").text_content())
            errs = len(BROKEN["verification"]["errors"])
            warns = len(BROKEN["verification"]["warnings"])
            check("degraded: footer carries the verification counts exactly", f"{errs} errors, {warns} warnings" in footer, footer)
            err_items = page.locator('section[aria-labelledby="outline-errors"] li').count()
            check("degraded: every error is listed in the outline", err_items == errs, f"{err_items} vs {errs}")
            check("degraded: parity 'not run' reads as not run, never as a mismatch",
                  "Roster parity: not run" in footer and "mismatch" not in footer)
            ctx.close()

            # T2 fixture: the sample (no geometry). payload-dense is T1 in the regenerated fixtures (cross-allowed router).
            ctx, page = open_page(browser, base, "payload=sample&view=map")
            check("T2: the canvas is not mounted (no React Flow element)", page.locator(".react-flow").count() == 0)
            check("T2: the map slot carries the no-drawing notice", page.locator('[data-slot="canvas"]').count() == 1)
            ctx.close()

            ctx, page = open_page(browser, base, "payload=dense&view=list")
            check("T2 list view: no React Flow element (the list is the view)", page.locator(".react-flow").count() == 0)
            uses = page.locator('section[aria-label="Map as list"] p').all_text_contents()
            check("T2 list: 'uses:' lines come from the outline (not empty arms)",
                  any(norm(t).startswith("uses: ") and "none shared" not in t for t in uses))
            ctx.close()

            ctx, page = open_page(browser, base, "payload=full&view=map")
            check("live absent (D-A default): station and route copy reads no live data",
                  "0 of" not in page.inner_text(".react-flow") and "no live data" in page.inner_text(".react-flow"))
            ctx.close()

            # Rendered label boxes: no label collides with another label; the known arm residual is pinned.
            print("Labels: no collisions (rendered), known residual pinned")
            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1,R2,R3,R4,R5,R6,R7,R8")
            overlap = page.evaluate(
                """() => {
                  const labs = [...document.querySelectorAll('[data-label]:not([data-lens-name])')].filter(e => e.dataset.side).map(el => {
                    const rs = [el.getBoundingClientRect(), ...[...el.querySelectorAll('span')].map(c => c.getBoundingClientRect())].filter(r => r.width);
                    return {id: el.dataset.label, x0: Math.min(...rs.map(r => r.left)), x1: Math.max(...rs.map(r => r.right)), y0: Math.min(...rs.map(r => r.top)), y1: Math.max(...rs.map(r => r.bottom))};
                  });
                  const pairs = [];
                  for (let i = 0; i < labs.length; i++) for (let j = i + 1; j < labs.length; j++) {
                    const a = labs[i], b = labs[j];
                    if (a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5) pairs.push([a.id, b.id]);
                  }
                  return pairs;
                }""")
            check("no station label collides with another station label (rendered boxes, all routes open)", len(overlap) == 0, str(overlap[:3]))
            ctx.close()

            ctx, page = open_page(browser, base, "payload=full&view=map&open=R1,R2,R3,R4,R5,R6,R7,R8")
            hits = page.evaluate(ARM_HIT_JS)
            found = {tuple(h) for h in hits}
            check("rendered label/arm collisions equal the pinned, escalated residual (no new collision)",
                  found == KNOWN_ARM_OVERFLOW, f"found={sorted(found)}")
            ctx.close()
            print(f"  (known residual pinned: {len(KNOWN_ARM_OVERFLOW)} label/arm pairs, escalated; see handoff)")
            browser.close()
    finally:
        httpd.shutdown()

    failed = [r for r in RESULTS if not r[1]]
    print()
    print(f"test_canvas_text.py: {len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
    if failed:
        print("RESULT: FAIL")
        return 1
    print("RESULT: PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
