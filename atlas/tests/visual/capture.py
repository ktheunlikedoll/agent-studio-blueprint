"""Self-check and baseline captures (Python Playwright, Chromium).

Run after `node build.mjs` in tests/visual/harness/:
    python3 tests/visual/capture.py
Writes PNGs to tests/visual/baselines/ and a JSON facts file used by the manifest.
Sanity only (STUDIO self-check): blank/overflow/clipping/contrast breakage, not judgment.
"""
import json
import os
import sys

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _serve import start_server  # noqa: E402
from _probe import route_header_clearance, station_pitch  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "baselines")
os.makedirs(OUT, exist_ok=True)

FACTS = {}


def norm_text(s):
    return " ".join((s or "").split())


def overflow_facts(page):
    return page.evaluate(
        """() => {
          const de = document.documentElement;
          const bad = [];
          for (const el of document.querySelectorAll('body *')) {
            const r = el.getBoundingClientRect();
            if (r.width && (r.right > de.clientWidth + 0.5)) bad.push(el.tagName + '.' + (el.className && el.className.baseVal === undefined ? el.className : ''));
          }
          return { scrollW: de.scrollWidth, clientW: de.clientWidth, offscreen: bad.slice(0, 5) };
        }"""
    )


def header_facts(page, width, height):
    """Route header block facts (FIX CYCLE 1): height, lines, clearance, frame containment, in flow px."""
    c = route_header_clearance(page, width, height)
    heights = [x["height"] for x in c["perRoute"]]
    return {
        "routes_measured": len(c["perRoute"]),
        "block_height_px": round(min(heights), 2),
        "block_width_px": round(min(x["width"] for x in c["perRoute"]), 2),
        "lines_per_block": sorted({x["lineCount"] for x in c["perRoute"]}),
        "line_pitch_px": 16,
        "min_clearance_to_lane_arm_tick_label_px": round(c["minClearanceNonHeader"], 2),
        "min_gap_between_headers_px": round(c["headerGap"], 2),
        "all_blocks_inside_frame": c["allInside"],
        "nearest_non_header_per_route": {x["route"]: [x["nearestNonHeader"], x["nearestNonHeaderId"], round(x["minClearanceNonHeader"], 2)] for x in c["perRoute"]},
    }


FIXTURE_FILES = {"full": "payload-full.json", "full_t1": "payload-full-t1.json"}


def fixture(name):
    with open(os.path.join(HERE, "fixtures", name), encoding="utf-8") as fh:
        return json.load(fh)


# Frame of the real-tree drawings (payload geometry; was hard-coded 2696 before the pitch bump, cycle 1 confirm).
FRAME_FULL = (fixture("payload-full.json")["geometry"]["width"], fixture("payload-full.json")["geometry"]["height"])


def pitch_facts(page):
    """Geometry pitch, measured on the DOM (confirm cycle): station-to-station x deltas along each route and lane-to-lane
    y deltas, in FLOW px. Station ids come from the payload, in tick-x order."""
    routes = [[s["id"] for s in sorted((x for x in r["stations"] if x["tick"]), key=lambda x: x["tick"]["x"])]
              for r in fixture("payload-full.json")["routes"]]
    return station_pitch(page, routes)


def label_facts(page, key):
    """Label visibility (STEER, cycle 1): the solver's own omission count next to the DOM-measured labelled share.
    `labels_in_list` is the count the payload reports as list-only (no drawn label); `labelled` counts rendered
    station labels in the view the page shows."""
    with open(os.path.join(HERE, "fixtures", FIXTURE_FILES[key]), encoding="utf-8") as fh:
        fx = json.load(fh)
    dom = page.evaluate(
        """() => ({stations: document.querySelectorAll('[aria-roledescription=station]').length,
                  labelled: document.querySelectorAll('[data-label][data-side]').length})""")
    n = dom["stations"]
    return {
        "fixture": FIXTURE_FILES[key],
        "tier": fx["meta"]["tier"],
        "payload_stations": sum(len(r["stations"]) for r in fx["routes"]),
        "labels_in_list": fx["omissions"]["labels_in_list"],
        "drawn_stations_default_view": n,
        "labelled_default_view": dom["labelled"],
        "labelled_share": round(dom["labelled"] / n, 3) if n else None,
    }


def canvas_captures(browser, url):
    """Captures 10-21: the canvas (T0, T1), lens, degraded render, T2 list, live glyphs, focus, 390px, tooltip."""

    def page_for(width=1440, height=900, scale=1):
        ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=scale)
        return ctx, ctx.new_page()

    def settle(page):
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(400)

    def canvas_facts(page):
        return page.evaluate(
            """() => ({
              routeHeaders: document.querySelectorAll('.react-flow button[aria-expanded]').length,
              stations: document.querySelectorAll('[aria-roledescription=station]').length,
              bars: document.querySelectorAll('[aria-roledescription=interchange]').length,
              edgePaths: document.querySelectorAll('.react-flow__edges path').length,
              viewport: (document.querySelector('.react-flow__viewport') || {}).style?.transform || null,
              overflow: (() => { const de = document.documentElement; return {scrollW: de.scrollWidth, clientW: de.clientWidth}; })(),
            })"""
        )

    # 10. T0 canvas, COLLAPSED (explicit open=none; the default is now all routes expanded, user amendment 2026-12-01).
    ctx, page = page_for()
    page.goto(url + "?payload=full&view=map&open=none", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "10-canvas-t0-collapsed.png"), full_page=True)
    FACTS["canvas_t0_collapsed"] = canvas_facts(page)
    FACTS["route_header_collapsed"] = header_facts(page, *FRAME_FULL)
    ctx.close()

    # DEFAULT view (no open key): every route expanded, fit-to-content. Captured for the label-visibility facts.
    for key, qs in [("full", "payload=full&view=map"), ("full_t1", "payload=full-t1&view=map")]:
        ctx, page = page_for()
        page.goto(url + "?" + qs, wait_until="load")
        settle(page)
        if key == "full":
            page.screenshot(path=os.path.join(OUT, "24-canvas-t0-default-expanded.png"), full_page=True)
        FACTS[f"labels_default_{key}"] = label_facts(page, key)
        if key == "full":
            FACTS["geometry_pitch"] = pitch_facts(page)  # every station is drawn in the default (expanded) view
        FACTS[f"canvas_default_{key}"] = canvas_facts(page)
        ctx.close()

    # Worst case for clearance: every route expanded (station labels, ticks and arms all drawn).
    ctx, page = page_for()
    page.goto(url + "?payload=full&view=map&open=R1,R2,R3,R4,R5,R6,R7,R8", wait_until="load")
    settle(page)
    FACTS["route_header_all_expanded"] = header_facts(page, *FRAME_FULL)
    ctx.close()

    # 11. T0 canvas, two routes expanded (R1, R3).
    ctx, page = page_for()
    page.goto(url + "?payload=full&view=map&open=R1,R3", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "11-canvas-t0-expanded-R1-R3.png"), full_page=True)
    FACTS["canvas_t0_expanded_R1_R3"] = canvas_facts(page)
    ctx.close()

    # 12. T0 canvas, Infrastructure lens on, R1 expanded (bar names and kinds beside the bar labels, D-C).
    ctx, page = page_for()
    page.goto(url + "?payload=full&view=map&lens=on&open=R1", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "12-canvas-t0-lens-on.png"), full_page=True)
    FACTS["canvas_lens_names_visible"] = page.evaluate(
        "() => [...document.querySelectorAll('[data-lens-name]')].map(e => e.textContent.trim()).slice(0, 4)")
    ctx.close()

    # 13. Degraded with issues: config-broken renders T0 and shows its verification block exactly.
    ctx, page = page_for()
    page.goto(url + "?payload=broken&view=map", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "13-canvas-broken-degraded.png"), full_page=True)
    FACTS["canvas_broken"] = canvas_facts(page)
    FACTS["route_header_broken"] = header_facts(page, 1064, 480)
    ctx.close()
    # The verification line lives inside the collapsed chrome shell (STRATEGY §8.2), so it is read with the shell
    # EXPANDED: the harness mirrors hash-state.ts, where `chrome=open` is the only open form. The screenshot above
    # stays the collapsed default.
    ctx, page = page_for()
    page.goto(url + "?payload=broken&view=map&chrome=open", wait_until="load")
    settle(page)
    FACTS["canvas_broken"]["footer"] = page.locator("footer p").text_content()
    ctx.close()

    # 14. T1 renderer on the synthetic T1 fixture (QA of the orthogonal path; NOT a real tier outcome).
    ctx, page = page_for()
    page.goto(url + "?payload=synthetic-t1&view=map&open=R1,R2,R3", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "14-canvas-t1-synthetic-qa.png"), full_page=True)
    FACTS["canvas_t1_synthetic"] = canvas_facts(page)
    FACTS["route_header_t1_synthetic"] = header_facts(page, 960, 288)
    ctx.close()

    # 15. T2 list on the dense payload (the list view; the canvas is not mounted at T2).
    ctx, page = page_for()
    page.goto(url + "?payload=dense&view=list", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "15-t2-list-dense.png"), full_page=True)
    FACTS["t2_dense"] = {"canvas_mounted": page.locator(".react-flow").count() > 0,
                         "stations": page.locator('section[aria-label="Map as list"] [role="group"]').count()}
    ctx.close()

    # 16. Live glyph coverage: running, idle, blocked, unknown (harness-only states=on; D-A keeps real states empty).
    ctx, page = page_for()
    page.goto(url + "?payload=full&view=map&states=on&open=R1,R2", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "16-canvas-states-on-glyphs.png"), full_page=True)
    FACTS["canvas_states_on"] = page.evaluate(
        "() => [...document.querySelectorAll('.react-flow svg[data-state][data-on=\"true\"]')].reduce((m, e) => { const k = e.getAttribute('data-state'); m[k] = (m[k] || 0) + 1; return m; }, {})")
    ctx.close()

    # 17. Keyboard focus on a station, and 18. on a bar (2px ink ring, 2px offset). Reached with Tab only.
    for name, role, fname in [("17-focus-station.png", "station", "focus_station"), ("18-focus-bar.png", "interchange", "focus_bar")]:
        ctx, page = page_for()
        page.goto(url + "?payload=full&view=map&open=R1,R2,R3", wait_until="load")
        settle(page)
        page.locator("header").first.click(position={"x": 2, "y": 2})
        found = None
        for _ in range(60):
            page.keyboard.press("Tab")
            info = page.evaluate(
                """() => { const a = document.activeElement; return {role: a.getAttribute('aria-roledescription'), label: a.getAttribute('aria-label'),
                    outline: getComputedStyle(a).outlineStyle + ' ' + getComputedStyle(a).outlineWidth + ' ' + getComputedStyle(a).outlineColor,
                    offset: getComputedStyle(a).outlineOffset,
                    box: (() => { const r = a.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()}; }""")
            if info["role"] == role:
                found = info
                break
        FACTS[fname] = found
        if found:
            # Settle the reveal-on-focus pan (setCenter, duration 0) before the box is read: the focused bar can land
            # 18px apart between runs when the pan races the read (confirm cycle: measured, not assumed).
            page.wait_for_timeout(600)
            found["box"] = page.evaluate("() => { const r = document.activeElement.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }")
            x, y, w, h = found["box"]
            page.screenshot(path=os.path.join(OUT, name), clip={"x": max(0, x - 60), "y": max(0, y - 40), "width": 260, "height": 140})
        ctx.close()

    # 19. 390px width: the T0 canvas with R1 expanded (pan, never reflow; no page overflow).
    ctx, page = page_for(width=390, height=844)
    page.goto(url + "?payload=full&view=map&open=R1", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "19-canvas-t0-390.png"), full_page=True)
    FACTS["canvas_390"] = canvas_facts(page)
    ctx.close()

    # 20. Provenance tooltip open on hover (WCAG 1.4.13 dismissible, hoverable).
    ctx, page = page_for()
    page.goto(url + "?payload=full&view=map&open=R1", wait_until="load")
    settle(page)
    page.locator('[aria-roledescription=station]').first.hover()
    page.wait_for_timeout(300)
    box = page.locator('[aria-roledescription=station]').first.bounding_box()
    # Clip = the station plus its whole rollover (confirm cycle: the rollover now carries skills, tools and the
    # description, so the old fixed 200px clip cut the provenance and live rows off).
    tip = page.locator('[role=tooltip]').first.bounding_box()
    x0 = max(0, min(box["x"], tip["x"]) - 12)
    y0 = max(0, min(box["y"], tip["y"]) - 12)
    x1 = max(box["x"] + box["width"], tip["x"] + tip["width"]) + 12
    y1 = max(box["y"] + box["height"], tip["y"] + tip["height"]) + 12
    page.screenshot(path=os.path.join(OUT, "20-tooltip-hover.png"), clip={"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0})
    FACTS["tooltip_open"] = page.locator('[role=tooltip]').count()
    FACTS["tooltip_station0_text"] = norm_text(page.locator('[role=tooltip]').first.text_content())
    FACTS["tooltip_station0_box"] = {"w": round(tip["width"], 2), "h": round(tip["height"], 2)}
    ctx.close()

    # 21. Mobile-width list, the T2 view at 390 (regression of the reconciled chrome).
    ctx, page = page_for(width=390, height=844)
    page.goto(url + "?payload=dense&view=list", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "21-t2-list-dense-390.png"), full_page=True)
    FACTS["t2_dense_390_overflow"] = overflow_facts(page)
    ctx.close()

    # 22. Real-tree T1 tier, collapsed (payload-full-t1: a genuine T1 outcome of the cross-allowed router).
    # The shipping tier for the amendment: lanes continuous, arms and bars broken with hop gaps.
    # Viewport = full drawing width (3848 + margins since the 200px station-pitch bump, cycle-1 confirm): the canvas
    # pans internally, so a 1440 viewport
    # would capture only the left ~1300px of the drawing. CYCLE-1 critic fixNow: full-coverage captures.
    ctx, page = page_for(width=3848 + 48)
    page.goto(url + "?payload=full-t1&view=map&open=none", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "22-canvas-t1-full-collapsed.png"), full_page=True)
    FACTS["canvas_t1_full_collapsed"] = canvas_facts(page)
    FACTS["route_header_t1_full_collapsed"] = header_facts(page, *FRAME_FULL)
    ctx.close()

    # 23. Real-tree T1 tier, every route expanded: the densest hop picture (arm×arm, arm×lane, arm×bar,
    # bar×lane crossings all drawn). The amendment's legibility shot for the critic cycle. Full width.
    ctx, page = page_for(width=3848 + 48)
    page.goto(url + "?payload=full-t1&view=map&open=R1,R2,R3,R4,R5,R6,R7,R8", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "23-canvas-t1-full-expanded.png"), full_page=True)
    FACTS["canvas_t1_full_expanded"] = canvas_facts(page)
    FACTS["route_header_t1_full_expanded"] = header_facts(page, *FRAME_FULL)
    ctx.close()

    # 25/26. The chrome shell EXPANDED (`chrome=open`) in both views (STRATEGY §8.2, gate amendment §8.6 item 4).
    # Every capture above shoots the COLLAPSED default (no `chrome` key); these two are its twins, and the fact blocks
    # record the geometry change that makes the canvas re-fit on the toggle.
    ctx, page = page_for()
    page.goto(url + "?payload=full&view=map&chrome=open", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "25-chrome-expanded-map.png"), full_page=True)
    FACTS["chrome_expanded_map"] = canvas_facts(page)
    FACTS["chrome_expanded_geometry"] = page.evaluate(
        """() => ({ header_h: Math.round(document.querySelector('header').getBoundingClientRect().height),
                     footer_h: Math.round(document.querySelector('footer').getBoundingClientRect().height),
                     header_buttons: document.querySelectorAll('header button').length,
                     legend_rendered: document.querySelectorAll('section[aria-label=\"Legend\"]').length })"""
    )
    ctx.close()

    ctx, page = page_for()
    page.goto(url + "?payload=dense&view=list&chrome=open", wait_until="load")
    settle(page)
    page.screenshot(path=os.path.join(OUT, "26-chrome-expanded-list.png"), full_page=True)
    FACTS["chrome_expanded_list"] = {
        "header_buttons": page.locator("header button").count(),
        "footer_text": page.locator("footer p").first.text_content(),
        "overflow": overflow_facts(page),
    }
    ctx.close()


def main():
    httpd, url = start_server()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            # ── (i) default chrome page, desktop ───────────────────────────────
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page = ctx.new_page()
            page.goto(url + "?view=map", wait_until="load")
            page.evaluate("document.fonts.ready")
            FACTS["fonts_loaded"] = page.evaluate(
                """() => [...document.fonts].map(f => ({family: f.family, weight: f.weight, status: f.status}))"""
            )
            FACTS["tnum"] = page.evaluate(
                """() => {
                  const s = document.createElement('span');
                  s.style.cssText = 'font: 400 100px "Public Sans"; font-variant-numeric: tabular-nums; position:absolute; white-space:nowrap';
                  const s6 = document.createElement('span');
                  s6.style.cssText = 'font: 600 100px "Public Sans"; font-variant-numeric: tabular-nums; position:absolute; white-space:nowrap';
                  document.body.appendChild(s6);
                  const w6 = (t) => { s6.textContent = t; return s6.getBoundingClientRect().width; };
                  const sixes = {ones: w6('1111'), eights: w6('8888'), zeros: w6('0000')};
                  s6.remove();
                  document.body.appendChild(s);
                  const w = (t) => { s.textContent = t; return s.getBoundingClientRect().width; };
                  const out = { weight400: { ones: w('1111'), eights: w('8888'), zeros: w('0000'), mixed: w('1038') }, weight600: sixes };
                  s.style.fontVariantNumeric = 'normal';
                  out.proportional_ones_vs_eights = [w('1111'), w('8888')];
                  s.remove();
                  return out;
                }"""
            )
            page.screenshot(path=os.path.join(OUT, "01-default-chrome.png"), full_page=True)
            FACTS["default_overflow"] = overflow_facts(page)
            # Collapsed-chrome geometry (STRATEGY §8.2): the map owns the viewport, the header is one bar carrying
            # the identity + live status + one disclosure, and the expanded chrome (legend, footer copy) is NOT
            # rendered. Recorded as evidence, not asserted here.
            FACTS["chrome_collapsed_geometry"] = page.evaluate(
                """() => ({ header_h: Math.round(document.querySelector('header').getBoundingClientRect().height),
                             footer_h: Math.round((document.querySelector('footer') || {getBoundingClientRect: () => ({height: -1})}).getBoundingClientRect().height),
                             main_h: Math.round(document.querySelector('main').getBoundingClientRect().height),
                             header_buttons: document.querySelectorAll('header button').length,
                             legend_rendered: document.querySelectorAll('section[aria-label=\"Legend\"]').length,
                             status_text: (document.querySelector('header [role=\"status\"]') || {}).textContent || null })"""
            )
            FACTS["default_outline_box"] = page.evaluate(
                """() => { const el = document.querySelector('main > section[aria-label="Outline"]');
                  const r = el.getBoundingClientRect(); return {w: r.width, h: r.height, display: getComputedStyle(el).display}; }"""
            )
            ctx.close()

            # ── (ii) T2 list, desktop full page ───────────────────────────────
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page = ctx.new_page()
            page.goto(url + "?view=list", wait_until="load")
            page.evaluate("document.fonts.ready")
            page.screenshot(path=os.path.join(OUT, "02-t2-list.png"), full_page=True)
            FACTS["list_overflow"] = overflow_facts(page)
            # (iv) keyboard focus: Tab to the first focusable (the header's disclosure control in the collapsed
            # chrome), then to a list row. The walk is TARGETED (tab until the active element is a route heading)
            # rather than a fixed Tab count: the collapsed chrome has a different number of focusables than the
            # expanded one, and a fixed count silently lands somewhere else whenever the chrome changes.
            page.keyboard.press("Tab")
            FACTS["focus_first"] = page.evaluate(
                """() => { const a = document.activeElement; const cs = getComputedStyle(a);
                  return {tag: a.tagName, text: a.textContent.trim(), outline: cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor, offset: cs.outlineOffset}; }"""
            )
            page.screenshot(path=os.path.join(OUT, "04-focus-header.png"), clip={"x": 0, "y": 0, "width": 720, "height": 120})
            # Move focus into the list: Tab until a route heading, then one more to a station row.
            for _ in range(20):
                page.keyboard.press("Tab")
                if page.evaluate("() => (document.activeElement.id || '').startsWith('route-')"):
                    break
            page.keyboard.press("Tab")
            FACTS["focus_second"] = page.evaluate(
                """() => { const a = document.activeElement; const cs = getComputedStyle(a);
                  return {tag: a.tagName, label: a.getAttribute('aria-label'), outline: cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor, offset: cs.outlineOffset}; }"""
            )
            box = page.evaluate(
                """() => { const r = document.activeElement.getBoundingClientRect(); return {x: r.x, y: r.y, width: r.width, height: r.height}; }"""
            )
            FACTS["focus_second"]["box"] = box
            clip_y = max(0, box["y"] - 40)
            page.screenshot(path=os.path.join(OUT, "05-focus-list-row.png"), clip={"x": 0, "y": clip_y, "width": 720, "height": 180})
            ctx.close()

            # ── (iii) forced colours, list view ───────────────────────────────
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page = ctx.new_page()
            page.emulate_media(forced_colors="active", color_scheme="dark")
            page.goto(url + "?view=list", wait_until="load")
            page.evaluate("document.fonts.ready")
            page.screenshot(path=os.path.join(OUT, "03-forced-colors-list.png"), full_page=True)
            FACTS["forced_overflow"] = overflow_facts(page)
            ctx.close()

            # ── (v) mobile width, list view ───────────────────────────────────
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1)
            page = ctx.new_page()
            page.goto(url + "?view=list", wait_until="load")
            page.evaluate("document.fonts.ready")
            page.screenshot(path=os.path.join(OUT, "06-t2-list-390.png"), full_page=True)
            FACTS["mobile_overflow"] = overflow_facts(page)
            ctx.close()

            # ── (viii) lens on: bar names appear in the visible list (D-C) ───────
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page = ctx.new_page()
            page.goto(url + "?view=list&lens=on", wait_until="load")
            page.evaluate("document.fonts.ready")
            page.screenshot(path=os.path.join(OUT, "08-t2-list-lens-on.png"), full_page=True)
            FACTS["lens_on_bar_names_visible"] = page.evaluate(
                """() => [...document.querySelectorAll('section[aria-label="Map as list"] [role="group"][aria-label^="Interchange"]')].map(e => e.getAttribute('aria-label'))"""
            )
            ctx.close()

            # ── (ix) every omission line on (counts=all) in the default view ────
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page = ctx.new_page()
            page.goto(url + "?view=map&counts=all", wait_until="load")
            page.evaluate("document.fonts.ready")
            page.screenshot(path=os.path.join(OUT, "09-default-omissions-all.png"), full_page=True)
            ctx.close()

            # ── (vi) live-state header variants (text, desktop, default view) ──
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page = ctx.new_page()
            variants = {}
            for v in ["absent", "error", "unavailable", "snapshot"]:
                page.goto(url + f"?view=list&live={v}", wait_until="load")
                variants[v] = page.inner_text('[role="status"]')
            page.goto(url + "?view=list&live=absent", wait_until="load")
            page.screenshot(path=os.path.join(OUT, "07-t2-list-live-absent.png"), full_page=True)
            FACTS["live_header_variants"] = variants
            ctx.close()

            canvas_captures(browser, url)
            browser.close()
    finally:
        httpd.shutdown()

    with open(os.path.join(HERE, "baselines", "_facts.json"), "w") as fh:
        json.dump(FACTS, fh, indent=2)
    print(json.dumps(FACTS, indent=2))


if __name__ == "__main__":
    main()
