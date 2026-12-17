#!/usr/bin/env python3
"""Chrome text and structure tests (Python Playwright + Chromium) against the built harness.

    cd tests/visual/harness && node build.mjs && cd ../../..
    python3 tests/visual/test_chrome_text.py

Pins the fixed copy (STRATEGY §2.5 legend, §2.6 omissions, §3.4 footers) and the
structural rules the chrome must keep. The wording is written out here
independently of the TypeScript, so a silent copy edit fails this test.
Exit 0 = all pass, 1 = any failure.
"""
from __future__ import annotations

import json
import os
import re
import sys

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from _serve import start_server  # noqa: E402

FIXTURE = json.load(open(os.path.join(HERE, "fixtures", "sample-payload.json"), encoding="utf-8"))

# ── Fixed copy, pinned here ────────────────────────────────────────────────────
LEGEND_1 = (
    "R1–R8: one department per line, in alphabetical order. Each circle is an agent; a double circle means it declares "
    "spawn capability. Order along a line is alphabetical, not rank."
)
LEGEND_2 = (
    "A bar is a skill or MCP server used by two or more departments. Bar number · agents using it. A line from a "
    "station to a bar means that agent uses it. Lines that cross without a bar share nothing. A small gap at a "
    "crossing means the two lines pass; they do not touch."
)
LEGEND_3 = "running idle blocked no live data. State never moves anything."
# Entry 4 (P4 amendment v2, route colours): lead-in, then `R# terminus` per drawn route. The map form is the swatch
# row (no separators, the swatch is aria-hidden); the sample fixture's termini are pinned here.
LEGEND_4_MAP = (
    "Route colours: R1 alpha-kit R2 beta-forge R3 delta-lab R4 epsilon-ops R5 eta-desk R6 zeta-press R7 unpackaged R8 builtin"
)
WHO = "Who commands whom: declared in department READMEs, not in config. Not drawn."
OMISSION_TEMPLATES = [
    ("single_dept_skills", "{n} single-department skills hidden (count from front matter)."),
    ("single_dept_mcp", "{n} single-department MCP servers hidden (count from config)."),
    ("unused", "{n} skills or MCP servers defined but used by no agent (not drawn)."),
    ("bars_capped", "{n} shared resources not drawn in default view (open the Infrastructure lens)."),
    ("unreadable_files", "{n} config files could not be read (listed in outline)."),
    ("labels_in_list", "{n} station labels in list only (no room on the line)."),
]
LIVE_EXPECTED = {
    "absent": "Herdr: not running",
    "error": "Herdr: error (states shown as no live data)",
    "snapshot": "Herdr: snapshot at 2026-11-30T08:59:58Z · 3 unmatched",
    None: "Herdr: running · 3 unmatched",  # fixture default: live.status = present, unmatched = 3
}
# Payload v1 froze the live status union at four values (absent, present, error, snapshot). The retired
# "unavailable" status has no header string any more; it must never render.
RETIRED_LIVE = "unavailable"
RETIRED_HEADER = "Herdr: unavailable"

RESULTS: list[tuple[str, bool, str]] = []


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f" — {detail}" if detail and not ok else ""))


def expected_omissions(counts: str) -> set[str]:
    o = FIXTURE["omissions"]
    if counts == "zero":
        values = {k: 0 for k in o if k != "who_commands_whom"}
    elif counts == "all":
        values = {k: 1 for k in o if k != "who_commands_whom"}
    else:
        values = {k: o[k] for k in o if k != "who_commands_whom"}
    lines = {WHO}
    for key, template in OMISSION_TEMPLATES:
        if values.get(key, 0) > 0:
            lines.add(template.format(n=values[key]))
    return lines


# The chrome shell is COLLAPSED by default (STRATEGY §8.2, 2026-12-17): the legend, the omission lines and the
# verification line are NOT RENDERED until it is expanded, and the header carries one 48px bar with the identity,
# the live status and a single disclosure control. Every copy read below therefore opens the page with the shell
# EXPANDED. That is done through the harness's hand-mirrored copy of hash-state.ts (`chrome=open` — the only form
# that thing ever opens on, exactly as hash-state.ts only ever serialises `chrome=open`), so the copy pins do not
# depend on the disclosure's own markup. The disclosure click path, the collapse round trip and the no-motion rule
# are exercised in the `Chrome shell` block further down.
HEADER_DISCLOSURE = 'header button[aria-expanded]'
FOOTER_DISCLOSURE = 'footer button[aria-expanded]'


def open_page(browser, base: str, query: str, width: int = 1440, height: int = 900, chrome_open: bool = False):
    ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=1)
    page = ctx.new_page()
    qs = f"{query}&chrome=open" if chrome_open else query
    page.goto(f"{base}?{qs}", wait_until="load")
    page.evaluate("document.fonts.ready")
    return ctx, page


def main() -> int:
    httpd, base = start_server()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            print("Chrome shell (collapsed by default, expandable; STRATEGY §8.2)")
            ctx, page = open_page(browser, base, "view=map")
            check("collapsed: header has exactly 1 control (the disclosure)", page.locator("header button").count() == 1, f"count={page.locator('header button').count()}")
            check("collapsed: legend is NOT rendered", page.locator('section[aria-label="Legend"]').count() == 0)
            check("collapsed: footer verification line is NOT rendered", page.locator("footer p").count() == 0)
            check("collapsed: omission lines are NOT rendered", page.locator('section[aria-label="Omissions"] li').count() == 0)
            check("collapsed: live status stays in the header", norm(page.locator('header [role="status"]').text_content()) == LIVE_EXPECTED[None], norm(page.locator('header [role="status"]').text_content()))
            hd = page.locator(HEADER_DISCLOSURE)
            check("collapsed: exactly one header disclosure control, aria-expanded=false", hd.count() == 1 and hd.first.get_attribute("aria-expanded") == "false", f"count={hd.count()} expanded={hd.first.get_attribute('aria-expanded') if hd.count() else None}")
            fd = page.locator(FOOTER_DISCLOSURE)
            check("collapsed: footer disclosure control present with aria-expanded=false", fd.count() == 1 and fd.first.get_attribute("aria-expanded") == "false", f"count={fd.count()}")
            check("collapsed: the collapsed header/footer chrome is the last thing on the page (inside a footer)", page.evaluate(
                "() => { const all = [...document.querySelector('#root').querySelectorAll('*')]; const last = all[all.length - 1]; return !!last.closest('footer'); }"
            ))
            hd.first.click()
            check("expand (header disclosure): legend renders", page.locator('section[aria-label="Legend"]').count() == 1)
            check("expand: header control count goes 1 -> 4 (3 map controls + the disclosure)", page.locator("header button").count() == 4, f"count={page.locator('header button').count()}")
            check("expand: footer verification line renders", page.locator("footer p").count() == 1)
            check("expand: disclosure reports aria-expanded=true", hd.first.get_attribute("aria-expanded") == "true")
            # No transition or animation may be added (STRATEGY §8.2, §8.4): the one transition in web/src stays
            # .state-glyph. Asserted on the disclosure itself, in its expanded state.
            mo = page.evaluate(
                """(sel) => { const b = document.querySelector(sel); const cs = getComputedStyle(b);
                  return {td: cs.transitionDuration, tp: cs.transitionProperty, an: cs.animationName, ad: cs.animationDuration}; }""",
                HEADER_DISCLOSURE,
            )
            check("expand/collapse is instant: no transition on the disclosure", mo["td"] in ("0s", "0s, 0s") and mo["tp"] in ("all", "none"), str(mo))
            check("expand/collapse is instant: no animation on the disclosure", mo["an"] == "none" and mo["ad"] in ("0s", "0s"), str(mo))
            # The footer disclosure drives the same shell state (one `chrome` boolean, hash-state.ts).
            fd.first.click()
            check("collapse (footer disclosure): legend is gone again", page.locator('section[aria-label="Legend"]').count() == 0)
            check("collapse (footer disclosure): header is back to 1 control", page.locator("header button").count() == 1, f"count={page.locator('header button').count()}")
            ctx.close()

            # The harness mirror of hash-state.ts: only `chrome=open` opens; anything else stays collapsed.
            for qs, want in [("view=map&chrome=open", True), ("view=map&chrome=closed", False), ("view=map&chrome=", False), ("view=map&chrome=OPEN", False), ("view=map&chrome=bogus", False)]:
                ctx, page = open_page(browser, base, qs)
                opened = page.locator('section[aria-label="Legend"]').count() == 1
                check(f"harness chrome key '{qs.split('chrome=')[1] or '(empty)'}' -> {'expanded' if want else 'collapsed'}", opened == want, f"legend_rendered={opened}")
                ctx.close()

            print("Legend (exactly three entries; fixed copy)")
            ctx, page = open_page(browser, base, "view=map", chrome_open=True)
            entries = page.locator('section[aria-label="Legend"] ul > li')
            check("legend has exactly 4 entries (map)", entries.count() == 4, f"count={entries.count()}")
            check("legend entry 1 copy exact", norm(entries.nth(0).text_content()) == LEGEND_1, norm(entries.nth(0).text_content()))
            check("legend entry 2 copy exact", norm(entries.nth(1).text_content()) == LEGEND_2, norm(entries.nth(1).text_content()))
            check("legend entry 3 copy exact", norm(entries.nth(2).text_content()) == LEGEND_3, norm(entries.nth(2).text_content()))
            check("legend entry 4 (route colours) copy exact", norm(entries.nth(3).text_content()) == LEGEND_4_MAP, norm(entries.nth(3).text_content()))
            check("legend entry 4 carries one swatch per drawn route (8)", page.locator('section[aria-label="Legend"] [data-route-swatch]').count() == 8)
            ctx.close()

            ctx, page = open_page(browser, base, "view=list", chrome_open=True)
            check("legend has exactly 4 entries (list)", page.locator('section[aria-label="Legend"] ul > li').count() == 4)
            check("legend entry 4 (route colours) copy exact (list)", norm(page.locator('section[aria-label="Legend"] ul > li').nth(3).text_content()) == LEGEND_4_MAP)
            ctx.close()

            print("Omissions (§2.6): 'Who commands whom' on every render; conditional lines exact")
            variants = [
                ("view=map", "map default"),
                ("view=map&live=absent", "map live=absent"),
                ("view=map&counts=zero", "map counts=zero"),
                ("view=map&counts=all", "map counts=all"),
                ("view=list", "list default"),
                ("view=list&counts=zero", "list counts=zero"),
                ("view=list&counts=all&live=error", "list counts=all live=error"),
            ]
            for query, label in variants:
                counts = "zero" if "counts=zero" in query else ("all" if "counts=all" in query else "fixture")
                ctx, page = open_page(browser, base, query, chrome_open=True)
                texts = {norm(t) for t in page.locator('section[aria-label="Omissions"] li').all_text_contents()}
                who_ok = WHO in texts
                check(f"[{label}] 'Who commands whom' line present", who_ok, repr(texts))
                want = expected_omissions(counts)
                check(f"[{label}] omission lines exactly match counts", texts == want, f"got={sorted(texts)} want={sorted(want)}")
                ctx.close()

            print("Live status header (fixed strings)")
            for live, want in LIVE_EXPECTED.items():
                query = "view=list" + (f"&live={live}" if live else "")
                ctx, page = open_page(browser, base, query)
                got = norm(page.locator('header [role="status"]').text_content())
                check(f"live={live or 'fixture'} header reads '{want}'", got == want, f"got '{got}'")
                ctx.close()

            ctx, page = open_page(browser, base, f"view=list&live={RETIRED_LIVE}")
            got = norm(page.locator('header [role="status"]').text_content())
            check("retired v1 status 'unavailable' never renders 'Herdr: unavailable' (falls back to fixture live)", got != RETIRED_HEADER and got == LIVE_EXPECTED[None], f"got '{got}'")
            ctx.close()

            print("Verification footer")
            ctx, page = open_page(browser, base, "view=list", chrome_open=True)
            footer = norm(page.locator("footer p").text_content())
            check("T2 footer reads 'Layout: list (…)'", re.match(r"^Layout: list \([^()]+\) · ", footer) is not None, footer)
            check("T2 footer carries parity 'matches (24 agents)'", "Roster parity: matches (24 agents)" in footer, footer)
            check("T2 footer carries generated time", "generated 2026-11-30T09:00:00Z" in footer, footer)
            check("T2 footer is the last thing on the page", page.evaluate(
                "() => { const all = [...document.querySelector('#root').querySelectorAll('*')]; const last = all[all.length - 1]; return !!last.closest('footer'); }"
            ))
            ctx.close()
            ctx, page = open_page(browser, base, "view=map", chrome_open=True)
            footer = norm(page.locator("footer p").text_content())
            check("map footer reads 'Layout: octilinear (T0)' (harness labels map view T0)", footer.startswith("Layout: octilinear (T0) · Roster parity: matches (24 agents)"), footer)
            check("clean payload (all issue counts zero): footer carries no issue text", "listed in outline" not in footer, footer)
            ctx.close()

            print("Outline (V4): clip pattern, not display:none; same set as the list")
            ctx, page = open_page(browser, base, "view=map")
            ol = page.evaluate(
                """() => { const el = document.querySelector('main section[aria-label="Outline"]');
                  const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
                  return {display: cs.display, w: r.width, h: r.height, clip: cs.clip, clipPath: cs.clipPath, overflow: cs.overflow}; }"""
            )
            check("outline is not display:none", ol["display"] != "none", str(ol))
            check("outline is visually hidden (1px box, clipped)", ol["w"] <= 1.01 and ol["h"] <= 1.01 and ("inset" in ol["clipPath"] or "rect(0" in ol["clip"]), str(ol))
            station_ids_map = set(page.locator('main section[aria-label="Outline"] [role="group"][aria-label]').evaluate_all(
                "els => els.map(e => e.getAttribute('aria-label').split(',')[0]).filter(s => !s.startsWith('Interchange'))"
            ))
            payload_ids = {s["identity"] for r in FIXTURE["routes"] for s in r["stations"]}
            check("outline lists every station (map)", station_ids_map == payload_ids, f"{len(station_ids_map)} vs {len(payload_ids)}")
            hidden_focusable = page.evaluate("() => document.querySelectorAll('main section[aria-label=\"Outline\"] [tabindex=\"0\"]').length")
            check("hidden outline has no keyboard-focusable elements (map view)", hidden_focusable == 0, f"count={hidden_focusable}")
            ctx.close()

            ctx, page = open_page(browser, base, "view=list", chrome_open=True)
            station_ids_list = set(page.locator('section[aria-label="Map as list"] [role="group"][aria-label]').evaluate_all(
                "els => els.map(e => e.getAttribute('aria-label').split(',')[0]).filter(s => !s.startsWith('Interchange'))"
            ))
            check("list shows the same station set as the outline", station_ids_list == payload_ids, f"{len(station_ids_list)} vs {len(payload_ids)}")
            uses_lines = page.locator('section[aria-label="Map as list"] p').all_text_contents()
            uses = [norm(t) for t in uses_lines if norm(t).startswith("uses:")]
            check("list: one 'uses:' line per route (8)", len(uses) == 8, str(uses))
            check("list: each bar shows its users", sum(norm(t).startswith("used by") for t in page.locator('section[aria-label="Map as list"] p').all_text_contents()) == len(FIXTURE["bars"]))
            ctx.close()

            print("Controls, focus and motion")
            # Gate amendment §8.6 item 1 (2026-12-17): the header gains the chrome disclosure control alongside the
            # 3 map controls (Expand all / Collapse all / Infrastructure lens), so the count is 3 -> 4. Read EXPANDED:
            # collapsed, the header carries the disclosure alone (asserted in the Chrome shell block).
            ctx, page = open_page(browser, base, "view=map", chrome_open=True)
            buttons = page.locator("header button")
            check("map header has 4 controls (3 map controls + the chrome disclosure)", buttons.count() == 4, f"count={buttons.count()}")
            sizes = page.locator("header button").evaluate_all("els => els.map(e => { const r = e.getBoundingClientRect(); return [r.width, r.height]; })")
            check("header buttons hit area ≥ 24×24", all(w >= 24 and h >= 24 for w, h in sizes), str(sizes))
            lens = page.get_by_role("button", name=re.compile("Infrastructure lens"))
            check("lens toggle aria-pressed=false initially", lens.get_attribute("aria-pressed") == "false")
            lens.click()
            check("lens toggle flips aria-pressed and word", lens.get_attribute("aria-pressed") == "true" and "on" in lens.text_content(), lens.text_content() or "")
            page.keyboard.press("Tab")
            ctx.close()

            # Chrome expanded: the legend (and with it the only .state-glyph in the list view) is inside the expanded
            # shell, so it must be open before the transition rule can be measured.
            ctx, page = open_page(browser, base, "view=list", chrome_open=True)
            page.keyboard.press("Tab")
            fo = page.evaluate(
                """() => { const cs = getComputedStyle(document.activeElement); return [cs.outlineStyle, cs.outlineWidth, cs.outlineOffset, cs.outlineColor]; }"""
            )
            check("focus ring: 2px solid ink, 2px offset", fo[0] == "solid" and fo[1] == "2px" and fo[2] == "2px" and fo[3] == "rgb(236, 235, 230)", str(fo))
            tr = page.evaluate("() => getComputedStyle(document.querySelector('.state-glyph')).transitionDuration")
            check("state glyph fades in 120ms", tr.startswith("0.12"), tr)
            # No chrome control may carry a transition or an animation (STRATEGY §8.2: expand/collapse is instant).
            # Measured on the computed duration, not on transition-property: the default is `all` with 0s duration.
            check("no chrome control carries a transition or an animation", page.evaluate(
                """() => [...document.querySelectorAll('header button, footer button')].filter(b => {
                  const cs = getComputedStyle(b);
                  const td = cs.transitionDuration.split(',').some(x => parseFloat(x) > 0);
                  const ad = cs.animationDuration.split(',').some(x => parseFloat(x) > 0) && cs.animationName !== 'none';
                  return td || ad;
                }).length"""
            ) == 0)
            page.locator("#route-R1").focus()
            tw = page.evaluate("() => getComputedStyle(document.querySelector('#route-R1 > span:last-child')).fontWeight")
            check("route terminus goes to 600 on focus (§2.3)", tw == "600", tw)
            rw = page.evaluate("() => getComputedStyle(document.querySelector('#route-R1 > span:first-child')).fontWeight")
            check("route numeral stays 600 (§2.3)", rw == "600", rw)
            ctx.close()

            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
            page = ctx.new_page()
            page.goto(f"{base}?view=list&chrome=open", wait_until="load")
            tr = page.evaluate("() => getComputedStyle(document.querySelector('.state-glyph')).transitionDuration")
            check("reduced motion: state fade is instant", tr in ("0s", "0ms"), tr)
            ctx.close()

            for open_chrome in (False, True):
                ctx, page = open_page(browser, base, "view=list", width=390, height=844, chrome_open=open_chrome)
                overflow = page.evaluate("() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]")
                check(f"390px: no horizontal overflow (chrome {'expanded' if open_chrome else 'collapsed'})", overflow[0] <= overflow[1], str(overflow))
                ctx.close()

            for open_chrome in (False, True):
                ctx, page = open_page(browser, base, "view=map", width=390, height=844, chrome_open=open_chrome)
                overflow = page.evaluate("() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]")
                check(f"390px: no horizontal overflow, map view (chrome {'expanded' if open_chrome else 'collapsed'})", overflow[0] <= overflow[1], str(overflow))
                ctx.close()

            print("Fonts")
            ctx, page = open_page(browser, base, "view=map", chrome_open=True)
            faces = page.evaluate("() => [...document.fonts].filter(f => f.family.includes('Public Sans')).map(f => f.status)")
            check("both Public Sans faces (400, 600) loaded from bundle", sorted(faces) == ["loaded", "loaded"], str(faces))
            ctx.close()
            browser.close()
    finally:
        httpd.shutdown()

    failed = [r for r in RESULTS if not r[1]]
    print()
    print(f"test_chrome_text.py: {len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
    if failed:
        print("RESULT: FAIL")
        return 1
    print("RESULT: PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
