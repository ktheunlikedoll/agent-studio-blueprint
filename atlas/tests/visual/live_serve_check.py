#!/usr/bin/env python3
"""Roster-live check against a RUNNING `pi-atlas serve` (confirm cycle, art lane). NOT a gate: it needs a live server
and the operator's own run records, so it is evidence, not a repeatable baseline.

    npx tsx bin/pi-atlas.ts serve --port 4789 --tier t1 --dev web/dist &
    python3 tests/visual/live_serve_check.py http://127.0.0.1:4789

Reads /api/topology (payload) and /api/live (live block). Checks, in the REAL shell (web/dist, not the harness):
  * each station with an entry in live.states reads its state word; every other station reads `no live data`;
  * no console errors or page errors;
  * node geometry is identical across a live-cadence interval (state never moves geometry, P3).
Prints counts and the lit identities only; no payload text is written anywhere. Exit 0 = pass, 1 = fail.
"""
import json
import sys
import urllib.request

from playwright.sync_api import sync_playwright

WORD = {"running": "running", "idle": "idle", "blocked": "blocked"}


def main() -> int:
    base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:4789"
    topo = json.load(urllib.request.urlopen(base + "/api/topology"))
    states = json.load(urllib.request.urlopen(base + "/api/live")).get("states", {})
    stations = [s for r in topo["routes"] for s in r["stations"]]
    errors, ok = [], True
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_context(viewport={"width": 1440, "height": 900}).new_page()
        pg.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
        pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        pg.goto(base + "/", wait_until="load")
        pg.evaluate("document.fonts.ready")
        pg.wait_for_timeout(1500)
        aria = dict(pg.evaluate("() => [...document.querySelectorAll('[aria-roledescription=station]')].map(e => [e.id, e.getAttribute('aria-label')])"))
        lit_ok = unlit_ok = 0
        lit, bad = [], []
        for s in stations:
            label = aria.get(f"canvas-station-{s['id']}")
            if label is None:
                bad.append((s["id"], "not drawn"))
                continue
            st = states.get(s["id"])
            expect = WORD[st] if st in WORD else "no live data"
            if label.split(", ").pop() == expect:
                if st in WORD:
                    lit_ok += 1
                    lit.append(s["identity"])
                else:
                    unlit_ok += 1
            else:
                bad.append((s["id"], label))
        ok = ok and not bad
        print(f"stations {len(stations)}; lit in live.states {len(states)}; lit words correct {lit_ok}; "
              f"unlit read 'no live data' {unlit_ok}; mismatches {len(bad)}")
        print("lit identities:", ", ".join(sorted(lit)))
        geo = "() => [...document.querySelectorAll('.react-flow__node')].map(n => [n.getAttribute('data-id'), n.style.transform])"
        g1 = pg.evaluate(geo)
        pg.wait_for_timeout(4500)
        stable = g1 == pg.evaluate(geo)
        ok = ok and stable and not errors
        print(f"node geometry stable across a live-cadence interval: {stable} ({len(g1)} nodes)")
        print(f"console/page errors: {len(errors)}")
        b.close()
    print("RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
