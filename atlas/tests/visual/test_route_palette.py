#!/usr/bin/env python3
"""ROUTE PALETTE colour law (P4 amendment v2, user authority 2026-12-01). Python Playwright + Chromium.

    cd tests/visual/harness && node build.mjs && cd ../../..
    python3 tests/visual/test_route_palette.py

Pins what the amendment says the eye must see, measured as computed styles on the real-tree fixtures:
  * each route's LANE is its route colour (R1..R8, the frozen hexes);
  * each ARM is the colour of its owning route (arms[].from.route in the payload);
  * interchange BARS stay ink, stations (rings) stay ink, the lane hover strip stays substrate;
  * the legend shows exactly one swatch per drawn route, in its route colour, with the ink R# identity beside it.
The hex values are written out here independently of theme.css, so a silent palette edit fails this test (the
art-director validator, tests/visual/colorblind_routes.py, owns the measured gates; this file owns the DOM law).
Exit 0 = all pass, 1 = any failure.
"""
from __future__ import annotations

import json
import os
import sys

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from _serve import start_server  # noqa: E402

FIX = os.path.join(HERE, "fixtures")

# The frozen route palette (P4 v2). Written out here, independently of theme.css.
ROUTE_HEX = {
    1: "#4688D9", 2: "#AA4666", 3: "#C5A1F2", 4: "#0B756A",
    5: "#CECFF1", 6: "#7E56A4", 7: "#A64842", 8: "#AD6C9F",
}
INK = "rgb(236, 235, 230)"        # #ECEBE6
SUBSTRATE = "rgb(21, 21, 20)"     # #151514


def hex_rgb(h: str) -> str:
    h = h.lstrip("#")
    return f"rgb({int(h[0:2], 16)}, {int(h[2:4], 16)}, {int(h[4:6], 16)})"


ROUTE_RGB = {n: hex_rgb(h) for n, h in ROUTE_HEX.items()}

RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f" — {detail}" if detail and not ok else ""))


def load(name: str) -> dict:
    with open(os.path.join(FIX, name), encoding="utf-8") as fh:
        return json.load(fh)


def open_page(browser, base: str, query: str, width: int = 1440, height: int = 900, chrome_open: bool = False):
    # The chrome shell is collapsed by default (STRATEGY §8.2, 2026-12-17) and the legend — the swatch row this file
    # measures — is only RENDERED when it is expanded. `chrome=open` is the harness's mirror of hash-state.ts and
    # the only form that opens. The CANVAS pins below are unaffected: no corvid colour appears on the map.
    ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=1)
    page = ctx.new_page()
    qs = f"{query}&chrome=open" if chrome_open else query
    page.goto(f"{base}?{qs}", wait_until="load")
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(400)
    return ctx, page


def stroke_of(page, selector: str) -> list[str]:
    return page.evaluate(
        """(sel) => [...document.querySelectorAll(sel)].map(e => getComputedStyle(e).stroke)""", selector)


def main() -> int:
    httpd, base = start_server()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            for key, fname in [("full", "payload-full.json"), ("full-t1", "payload-full-t1.json")]:
                fx = load(fname)
                routes = {r["id"]: r for r in fx["routes"] if not r["empty"]}
                owner = {a["id"]: a["from"]["route"] for a in fx["arms"]}
                order_of = {r["id"]: r["order"] for r in fx["routes"]}
                print(f"Route palette on {fname} (default view: every route expanded)")

                # Chrome expanded: the legend swatch row lives inside the expanded shell (STRATEGY §8.2).
                ctx, page = open_page(browser, base, f"payload={key}&view=map", chrome_open=True)

                # 1. Legend swatches: one per drawn route, in order, each its route colour, flat, no border.
                sw = page.evaluate(
                    """() => [...document.querySelectorAll('section[aria-label="Legend"] [data-route-swatch]')].map(e => {
                        const cs = getComputedStyle(e);
                        return {id: e.getAttribute('data-route-swatch'), bg: cs.backgroundColor, bw: cs.borderTopWidth,
                                radius: cs.borderTopLeftRadius, shadow: cs.boxShadow, hidden: e.getAttribute('aria-hidden'),
                                w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height}; })""")
                want_ids = [r["id"] for r in sorted(routes.values(), key=lambda r: r["order"])]
                check(f"{fname}: legend has one swatch per drawn route ({len(want_ids)})", [s["id"] for s in sw] == want_ids,
                      str([s["id"] for s in sw]))
                for s in sw:
                    n = order_of[s["id"]]
                    check(f"{fname}: swatch {s['id']} is {ROUTE_HEX[n]}",
                          s["bg"] == ROUTE_RGB[n], f"got {s['bg']}")
                check(f"{fname}: swatches are flat (no border, radius 0, no shadow) and aria-hidden",
                      all(s["bw"] == "0px" and s["radius"] == "0px" and s["shadow"] == "none" and s["hidden"] == "true" for s in sw),
                      str([(s["id"], s["bw"], s["radius"], s["shadow"], s["hidden"]) for s in sw]))
                check(f"{fname}: swatches are 14x6 px", all(round(s["w"]) == 14 and round(s["h"]) == 6 for s in sw),
                      str([(round(s["w"]), round(s["h"])) for s in sw]))

                # 2. Lanes: each route's lane line (not the hover strip) is that route's colour.
                for rid, r in sorted(routes.items(), key=lambda kv: kv[1]["order"]):
                    got = page.evaluate(
                        """(id) => { const p = document.querySelector('[data-id="lane:' + id + '"] path.canvas-line');
                                     return p ? [getComputedStyle(p).stroke, getComputedStyle(p).color] : null; }""", rid)
                    check(f"{fname}: lane {rid} is route colour {ROUTE_HEX[r['order']]}",
                          got is not None and got[0] == ROUTE_RGB[r["order"]] and got[1] == ROUTE_RGB[r["order"]], str(got))

                # 3. Arms: each drawn arm takes its owning route's colour (payload arms[].from.route).
                arm_strokes = page.evaluate(
                    """() => [...document.querySelectorAll('.react-flow__edge[data-id^="arm:"] path.canvas-line')].map(e => [e.closest('.react-flow__edge').dataset.id, getComputedStyle(e).stroke])""")
                check(f"{fname}: arms are drawn (count {len(arm_strokes)})", len(arm_strokes) > 0)
                bad = []
                for dom_id, stroke in arm_strokes:
                    arm_id = dom_id[len("arm:"):]
                    rid = owner.get(arm_id)
                    want = ROUTE_RGB.get(order_of.get(rid, -1), None)
                    if want is None or stroke != want:
                        bad.append((arm_id, rid, stroke))
                check(f"{fname}: every drawn arm is its owning route's colour", not bad, str(bad[:4]))

                # 4. Bars, stations and the hover strip keep their ink / substrate paint (hue is not spent on them).
                bar = stroke_of(page, '.react-flow__node[data-id^="bar:"] path.canvas-line')
                check(f"{fname}: interchange bars are ink (count {len(bar)})", bar and all(x == INK for x in bar), str(sorted(set(bar))))
                strip = stroke_of(page, "path.canvas-strip")
                check(f"{fname}: lane hover strip stays substrate (count {len(strip)})", strip and all(x == SUBSTRATE for x in strip), str(sorted(set(strip))))
                rings = page.evaluate(
                    """() => [...document.querySelectorAll('[aria-roledescription=station] circle')].map(c => getComputedStyle(c).stroke)""")
                check(f"{fname}: station rings are ink (count {len(rings)})", rings and all(x == INK for x in rings), str(sorted(set(rings))))
                labels = page.evaluate(
                    """() => [...document.querySelectorAll('.react-flow__node[data-id^="bar:"] [data-label]')].map(e => getComputedStyle(e).color)""")
                check(f"{fname}: bar labels are ink (count {len(labels)})", labels and all(x == INK for x in labels), str(sorted(set(labels))))
                heads = page.evaluate(
                    """() => [...document.querySelectorAll('.react-flow button[aria-expanded]')].map(e => getComputedStyle(e).color)""")
                check(f"{fname}: route headers are ink (count {len(heads)})", heads and all(x == INK for x in heads), str(sorted(set(heads))))
                ctx.close()

            browser.close()
    finally:
        httpd.shutdown()

    failed = [r for r in RESULTS if not r[1]]
    print(f"\ntest_route_palette.py: {len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
    print("RESULT: " + ("PASS" if not failed else "FAIL"))
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
