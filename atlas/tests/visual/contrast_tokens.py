#!/usr/bin/env python3
"""WCAG 2.x contrast over the dark token table (STRATEGY §2.8, §3.5). Tool-measured.

* Reads the colour tokens from web/src/styles/theme.css and checks they equal the
  LOCKED values (drift fails the run). The eight route tokens (--color-route-1..8, P4 amendment v2,
  FROZEN) are checked the same way against ROUTE_LOCKED.
* Relative luminance per WCAG 2.x (sRGB linearisation, 0.2126 / 0.7152 / 0.0722).
* Floors vs substrate:
    text      ink, ink-2, run, block   >= 4.5 : 1
    non-text  ink, block               >= 3.0 : 1   (also reported: ink-2, run)
    decorative rule                    documented; asserted BELOW 3:1 (exempt, never carries meaning)
* CORVID chrome tokens (STRATEGY §8.3 amendment A-1/A-2, 2026-12-17) are drift-checked against CORVID_LOCKED and
  measured in their own sections: amber is the single text-grade accent (>= 4.5 vs substrate); robe, robe-shadow and
  the four tooltip chip fills are SURFACES ONLY — asserted BELOW 3:1 so they can never be promoted to text; chip
  TEXT must be ink (>= 4.5 on every chip fill, section 3).
* Prints the full table with tool-measured ratios next to the hand-calculated §2.8 figures.

Exit 0 = all floors met, 1 = a floor missed or token drift.
"""
from __future__ import annotations

import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
THEME = os.path.join(REPO, "web", "src", "styles", "theme.css")

LOCKED = {  # STRATEGY §2.8 — LOCKED values
    "substrate": "#151514",
    "ink": "#ECEBE6",
    "ink-2": "#9A9A94",
    "run": "#5FBF86",
    "block": "#E0704F",
    "rule": "#34342F",
}
HAND_CALC = {"ink": 15.3, "ink-2": 6.4, "run": 8.1, "block": 5.7, "rule": 1.5}  # §2.8 table

# ROUTE PALETTE (P4 amendment v2, user authority 2026-12-01): FROZEN by the art director. Route lines and arms are
# non-text marks, so each carries the 3.0:1 non-text floor against the substrate (WCAG 1.4.11). Identity is never
# colour-alone (the ink R# numerals and terminus text carry it). Dimension checks: tests/visual/colorblind_routes.py.
ROUTE_LOCKED = {
    "route-1": "#4688D9",
    "route-2": "#AA4666",
    "route-3": "#C5A1F2",
    "route-4": "#0B756A",
    "route-5": "#CECFF1",
    "route-6": "#7E56A4",
    "route-7": "#A64842",
    "route-8": "#AD6C9F",
}

# CORVID chrome palette (STRATEGY §8.3 amendment A-1/A-2, 2026-12-17): seven tokens, six distinct hexes (chip-violet
# IS robe by design). Amended in the same breath as web/src/styles/theme.css and tests/visual/css_audit.py TOKEN_HEX.
# Confined to the CHROME IDENTITY ZONE (header, footer, wordmark, character art, tooltip chips) — never the map.
CORVID_LOCKED = {
    "amber": "#FFA200",        # the single corvid accent: wordmark O, active disclosure, character art — TEXT GRADE
    "robe": "#313348",         # corvid identity surface (wordmark top) — SURFACE ONLY, never text
    "robe-shadow": "#1C1E2E",  # deeper corvid identity surface (wordmark bottom) — SURFACE ONLY, never text
    "chip-amber": "#4A3125",   # tooltip chip fill: delegation / subagent / MCP
    "chip-blue": "#24393E",    # tooltip chip fill: web / reference
    "chip-neutral": "#33393A", # tooltip chip fill: fallback (unclassified)
    "chip-violet": "#313348",  # tooltip chip fill: memory / goal (equals robe)
}
# Chip TEXT must be ink. Measured: ink is >= 9.8:1 on all four fills. ink-2 is NOT sanctioned on a chip fill — it
# measures 4.15-4.37:1 (below the 4.5 text floor) and is reported here only to keep that visible.
CHIP_FILLS = ("chip-amber", "chip-blue", "chip-neutral", "chip-violet")
CHIP_TEXT = "#ECEBE6"  # ink
CHIP_TEXT_FLOOR = 4.5


def srgb_to_linear(c8: int) -> float:
    c = c8 / 255.0
    return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4


def luminance(hex_colour: str) -> float:
    h = hex_colour.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) for i in (0, 2, 4))
    return 0.2126 * srgb_to_linear(r) + 0.7152 * srgb_to_linear(g) + 0.0722 * srgb_to_linear(b)


def contrast(a: str, b: str) -> float:
    la, lb = luminance(a), luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def read_theme_tokens() -> dict[str, str]:
    with open(THEME, encoding="utf-8") as fh:
        css = fh.read()
    found = {}
    for name, value in re.findall(r"--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b", css):
        found[name] = value.upper()
    return found


def main() -> int:
    failures: list[str] = []

    tokens = read_theme_tokens()
    print("1. Token drift check (web/src/styles/theme.css @theme vs LOCKED §2.8)")
    for name, locked in LOCKED.items():
        got = tokens.get(name)
        status = "ok" if got == locked.upper() else "DRIFT"
        print(f"   {name:<10} locked {locked:<8} theme {got or '(missing)':<8} {status}")
        if got != locked.upper():
            failures.append(f"token drift: {name} theme={got} locked={locked}")
    for name, locked in ROUTE_LOCKED.items():
        got = tokens.get(name)
        status = "ok" if got == locked.upper() else "DRIFT"
        print(f"   {name:<10} locked {locked:<8} theme {got or '(missing)':<8} {status}")
        if got != locked.upper():
            failures.append(f"route token drift: {name} theme={got} locked={locked}")
    for name, locked in CORVID_LOCKED.items():
        got = tokens.get(name)
        status = "ok" if got == locked.upper() else "DRIFT"
        print(f"   {name:<12} locked {locked:<8} theme {got or '(missing)':<8} {status}")
        if got != locked.upper():
            failures.append(f"corvid token drift: {name} theme={got} locked={locked}")
    print()

    sub = LOCKED["substrate"]
    rows = [
        # name, role, colour, floor (None = documented exempt), kind
        ("ink", "text: identity, route numerals, lines, ticks, focus", LOCKED["ink"], 4.5, "text"),
        ("ink", "non-text: lines, ticks, bars, focus ring", LOCKED["ink"], 3.0, "non-text"),
        ("ink-2", "text: model line, counts, omissions, legend", LOCKED["ink-2"], 4.5, "text"),
        ("ink-2", "non-text (reported): idle ring, unknown hatch", LOCKED["ink-2"], 3.0, "non-text"),
        ("run", "text: defined token, not spent in chrome", LOCKED["run"], 4.5, "text"),
        ("run", "non-text (reported): defined token", LOCKED["run"], 3.0, "non-text"),
        ("block", "text: defined for blocked (chrome puts hue on the glyph only)", LOCKED["block"], 4.5, "text"),
        ("block", "non-text: blocked glyph", LOCKED["block"], 3.0, "non-text"),
        ("rule", "decorative separators: EXEMPT, asserted below 3:1", LOCKED["rule"], None, "decorative"),
    ]
    # Route palette (P4 v2): department lines and arms are non-text marks; floor 3.0 against the substrate.
    route_rows = [
        (name, f"non-text: route {name[-1]} lane and arms (department identity; P4 v2)", hex_, 3.0, "non-text")
        for name, hex_ in ROUTE_LOCKED.items()
    ]
    # CORVID chrome (A-1/A-2): amber is text-grade; robe / robe-shadow / chip fills are surfaces — asserted BELOW 3:1
    # against the substrate so they can never be promoted to text. Chip TEXT is measured separately in section 3.
    corvid_rows = [
        ("amber", "text: the single corvid accent (wordmark O, active disclosure, character art)", CORVID_LOCKED["amber"], 4.5, "text"),
        ("robe", "surface-only: corvid identity surface — EXEMPT from text floors, asserted below 3:1", CORVID_LOCKED["robe"], None, "surface"),
        ("robe-shadow", "surface-only: deeper corvid identity surface — EXEMPT, asserted below 3:1", CORVID_LOCKED["robe-shadow"], None, "surface"),
    ] + [
        (name, f"surface-only: tooltip chip fill — text is ink (section 3); asserted below 3:1", CORVID_LOCKED[name], None, "surface")
        for name in CHIP_FILLS
    ]
    rows = rows + route_rows + corvid_rows

    print(f"2. Contrast against substrate {sub} (WCAG 2.x, tool-measured)")
    print(f"   {'token':<12} {'role':<58} {'hex':<8} {'measured':>9} {'§2.8':>6} {'floor':>6}  result")
    print("   " + "-" * 114)
    for name, role, colour, floor, kind in rows:
        ratio = contrast(colour, sub)
        hand = HAND_CALC.get(name)
        hand_s = f"{hand:.1f}" if hand is not None else "-"
        if floor is None:
            ok = ratio < 3.0
            result = "exempt (asserted < 3:1)" if ok else "FAIL (must stay decorative / surface-only)"
            floor_s = "-"
        else:
            ok = ratio >= floor
            result = "pass" if ok else "FAIL"
            floor_s = f"{floor:.1f}"
        if not ok:
            failures.append(f"{name} {kind} {ratio:.2f} vs floor {floor if floor is not None else '< 3.0 (exempt)'}")
        print(f"   {name:<12} {role:<58} {colour:<8} {ratio:>9.2f} {hand_s:>6} {floor_s:>6}  {result}")
    print()

    print("3. Corvid chip text floors (ink on every chip fill; STRATEGY §8.3 A-1/A-2)")
    print(f"   {'chip fill':<12} {'hex':<8} {'ink':>3} {'measured':>9} {'floor':>6}  result   | {'ink-2 (NOT sanctioned)':<22}")
    print("   " + "-" * 96)
    for name in CHIP_FILLS:
        fill = CORVID_LOCKED[name]
        ratio = contrast(CHIP_TEXT, fill)
        ok = ratio >= CHIP_TEXT_FLOOR
        if not ok:
            failures.append(f"chip text: ink on {name} {ratio:.2f} vs floor {CHIP_TEXT_FLOOR}")
        ink2 = contrast(LOCKED["ink-2"], fill)
        print(
            f"   {name:<12} {fill:<8} {CHIP_TEXT:<8} {ratio:>9.2f} {CHIP_TEXT_FLOOR:>6.1f}  "
            f"{'pass' if ok else 'FAIL':<7}  | {ink2:>6.2f} ({'below 4.5' if ink2 < CHIP_TEXT_FLOOR else 'ok'})"
        )
    print("   Chip text is ink only: ink-2 measures below the 4.5 text floor on all four fills and is not sanctioned.")
    print()
    print("   Hand-calculated §2.8 figures are ±0.1 (STRATEGY). The measured column is the one that counts.")
    print("   Run is defined but unused in chrome (D-D: hue only on blocked). See tests/visual/_handoff-g5.md.")
    print()
    if failures:
        print("RESULT: FAIL")
        for f in failures:
            print("  -", f)
        return 1
    print("RESULT: PASS (all floors met; rule / corvid surfaces asserted below 3:1; chip text floors met)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
