#!/usr/bin/env python3
"""CANONICAL mechanical enforcement of the anti-neon bans (oracle F8, STRATEGY §5.1 AC-5).

Scans web/src (plus tests/visual/harness/src) by default, and any extra paths
given as argv (e.g. the compiled harness dist/app.css). FAILS (exit 1) on:

  * box-shadow, text-shadow, filter, backdrop-filter, mix-blend-mode, and their
    Tailwind class tokens (shadow-*, drop-shadow-*, blur-*, backdrop-*, mix-blend-*)
  * gradient images (linear/radial/conic/repeating-*-gradient), gradient classes
  * SVG blur and filter primitives (<filter>, feGaussianBlur, feDropShadow, …)
  * @keyframes, animation, animate-* ; transition / transition-* / duration-* /
    ease-* / delay-* EXCEPT exactly one allowed declaration
        transition: opacity var(--motion-state) linear;   (120ms state fade)
    plus its reduced-motion override (`transition: none`) inside
    @media (prefers-reduced-motion: reduce)
  * opacity other than the state-glyph rule (0 and 1 only, no translucency)
  * colour literals outside the fourteen token values (six locked + eight route hues, P4 amendment v2) + transparent / currentColor:
    hex, rgb()/rgba()/hsl()/hsla()/hwb()/lab()/lch()/oklab()/oklch()/color(),
    color-mix(), named CSS colours in colour properties, and colour attributes
    (fill/stroke/color/stop-color) in TSX (hue-creep guard W6)
  * radius > 0 (border-radius, rounded-* classes other than rounded-none)
  * uppercase labels (text-transform: uppercase, uppercase class, small-caps)
  * icon fonts, monospace and Inter (font-family / font-mono / font names)
  * prefers-color-scheme (single dark theme), light-theme tokens
  * React Flow CSS imported outside the xyflow cascade layer

VENDOR ALLOWANCE (narrow, documented; compiled output only). React Flow's base.css is imported into the
`xyflow` cascade layer (web/src/styles/app.css). Its text is blanked before scanning ONLY when all of these hold:
  * the fragment sits inside an `@layer xyflow { ... }` block of a compiled CSS file (never in our own layers);
  * the fragment is one of the exact declarations below, and each exact text is confirmed to occur in the
    installed node_modules/@xyflow/react/dist/base.css (a React Flow upgrade that changes them fails loudly).
  Category A (brief-authorised): `--xy-*-default` custom-property fallbacks (colour literals, rgba()). Our
    components layer maps every `--xy-*` variable the canvas uses onto the six tokens; the fallbacks are unused.
  Category B (DEVIATION, escalated): the `.animated` edge animation and its `dashdraw` keyframes. The canvas never
    sets an edge `animated` class (grepped by test_canvas_text.py), so this is dead code in our DOM.
  Category C (DEVIATION, escalated): `.react-flow__attribution a { color: #999 }` (our components layer sets the link
    to ink-2) and the `.react-flow__resize-control.handle` border (NodeResizer is not mounted; our layer sets
    radius 0 and an ink border).
  tests/visual/fixtures/audit-negative/vendor-leak.css proves the allowance never applies outside the xyflow layer.

Usage:
    python3 tests/visual/css_audit.py                 # web/src + harness src
    python3 tests/visual/css_audit.py path/to/dist/app.css [more paths...]

Prints a findings table and the list of allowed transitions. Exit 0 = PASS, 1 = FAIL.
Comments are stripped before matching, so documentation text cannot trip a rule.
"""
from __future__ import annotations

import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))

DEFAULT_PATHS = [
    os.path.join(REPO, "web", "src"),
    os.path.join(HERE, "harness", "src"),
]

SOURCE_EXT = {".css", ".ts", ".tsx", ".js", ".jsx", ".html"}
DIST_EXT = {".css", ".html"}  # compiled bundles: JS internals (React) are not ours to audit

# The twenty token values. Nothing else may be a colour literal. The first six are LOCKED (STRATEGY §2.8).
# The eight route hues are the P4 amendment v2 palette (user authority 2026-12-01), FROZEN by the art director and
# measured by tests/visual/colorblind_routes.py; they are the only route colours allowed anywhere under web/src/**.
# The six corvid chrome hexes are the §8.3 amendment A-1/A-2 palette (2026-12-17): seven tokens, six distinct
# values (chip-violet IS robe). They are confined to the CHROME IDENTITY ZONE (header, footer, wordmark,
# character art, tooltip chips) — the map itself carries none of them. Allowlist triple amended together:
# theme.css (@theme static) + this set + contrast_tokens.py CORVID_LOCKED.
TOKEN_HEX = {
    "151514", "eceb e6", "9a9a94", "5fbf86", "e0704f", "34342f",  # locked six
    "4688D9", "AA4666", "C5A1F2", "0B756A", "CECFF1", "7E56A4", "A64842", "AD6C9F",  # route-1 .. route-8
    "313348", "1c1e2e", "ffa200", "4a3125", "24393e", "33393a",  # corvid chrome: robe/chip-violet, robe-shadow, amber, chip-amber, chip-blue, chip-neutral
}
TOKEN_HEX = {h.replace(" ", "").lower() for h in TOKEN_HEX}
ALLOWED_KEYWORDS = {"transparent", "currentcolor", "inherit", "initial", "unset", "none"}

NAMED_COLOURS = {
    "aliceblue", "antiquewhite", "aqua", "aquamarine", "azure", "beige", "bisque", "black", "blanchedalmond",
    "blue", "blueviolet", "brown", "burlywood", "cadetblue", "chartreuse", "chocolate", "coral",
    "cornflowerblue", "cornsilk", "crimson", "cyan", "darkblue", "darkcyan", "darkgoldenrod", "darkgray",
    "darkgreen", "darkgrey", "darkkhaki", "darkmagenta", "darkolivegreen", "darkorange", "darkorchid",
    "darkred", "darksalmon", "darkseagreen", "darkslateblue", "darkslategray", "darkturquoise", "darkviolet",
    "deeppink", "deepskyblue", "dimgray", "dodgerblue", "firebrick", "floralwhite", "forestgreen", "fuchsia",
    "gainsboro", "ghostwhite", "gold", "goldenrod", "gray", "green", "greenyellow", "grey", "honeydew",
    "hotpink", "indianred", "indigo", "ivory", "khaki", "lavender", "lawngreen", "lemonchiffon", "lightblue",
    "lightcoral", "lightcyan", "lightgreen", "lightgray", "lightpink", "lightsalmon", "lightseagreen",
    "lightskyblue", "lightslategray", "lightsteelblue", "lightyellow", "lime", "limegreen", "linen", "magenta",
    "maroon", "mediumaquamarine", "mediumblue", "mediumorchid", "mediumpurple", "mediumseagreen",
    "mediumslateblue", "mediumspringgreen", "mediumturquoise", "mediumvioletred", "midnightblue", "mintcream",
    "mistyrose", "moccasin", "navajowhite", "navy", "oldlace", "olive", "olivedrab", "orange", "orangered",
    "orchid", "palegoldenrod", "palegreen", "paleturquoise", "palevioletred", "papayawhip", "peachpuff", "peru",
    "pink", "plum", "powderblue", "purple", "rebeccapurple", "red", "rosybrown", "royalblue", "saddlebrown",
    "salmon", "sandybrown", "seagreen", "seashell", "sienna", "silver", "skyblue", "slateblue", "slategray",
    "snow", "springgreen", "steelblue", "tan", "teal", "thistle", "tomato", "turquoise", "violet", "wheat",
    "white", "whitesmoke", "yellow", "yellowgreen",
}

COLOUR_FUNCS = re.compile(
    r"\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\s*\(", re.IGNORECASE
)
HEX = re.compile(r"#([0-9a-fA-F]{3,8})\b")
COLOUR_PROPS = re.compile(
    r"(^|[\s;{])(color|background|background-color|border|border-(top|right|bottom|left)(-color)?|"
    r"border-color|outline|outline-color|fill|stroke|text-decoration(-color)?|caret-color|"
    r"column-rule(-color)?|accent-color|stop-color|text-emphasis-color|scrollbar-color)\s*:\s*([^;{}]*)",
    re.IGNORECASE,
)

BANNED_PROP_PATTERNS = [
    (re.compile(r"(?<![\w-])box-shadow\s*:", re.I), "box-shadow"),
    (re.compile(r"(?<![\w-])text-shadow\s*:", re.I), "text-shadow"),
    (re.compile(r"(?<![\w-])(-webkit-)?filter\s*:", re.I), "filter"),
    (re.compile(r"backdrop-filter\s*:", re.I), "backdrop-filter"),
    (re.compile(r"mix-blend-mode\s*:", re.I), "mix-blend-mode"),
    (re.compile(r"background-blend-mode\s*:", re.I), "background-blend-mode"),
    (re.compile(r"(?<![\w-])animation(-[\w-]+)?\s*:", re.I), "animation"),
    (re.compile(r"@keyframes\b", re.I), "@keyframes"),
    (re.compile(r"text-transform\s*:\s*uppercase", re.I), "uppercase labels"),
    (re.compile(r"font-variant(-caps)?\s*:\s*small-caps", re.I), "small-caps"),
    (re.compile(r"prefers-color-scheme", re.I), "prefers-color-scheme (single dark theme)"),
    (re.compile(r"(linear|radial|conic|repeating-linear|repeating-radial|repeating-conic)-gradient\s*\(", re.I), "gradient image"),
    (re.compile(r"<filter\b", re.I), "SVG <filter>"),
    (re.compile(r"\bfe(GaussianBlur|DropShadow|Morphology|ColorMatrix|ComponentTransfer|Blend)\b", re.I), "SVG filter primitive"),
    (re.compile(r"\bfilter=\"", re.I), "SVG filter attribute"),
    (re.compile(r"font-family\s*:[^;{}]*\b(Inter|Roboto Mono|JetBrains Mono|Fira Code|Source Code Pro|Menlo|Consolas|Courier|monospace|ui-monospace|SFMono|Material Icons|Font ?Awesome)\b", re.I), "banned font family"),
]

# Tailwind class tokens inside TSX/HTML (class names), checked as whole tokens.
BANNED_CLASS_TOKENS = [
    (re.compile(r"(?<![\w-])(shadow|inset-shadow|drop-shadow|text-shadow)(-[\w\[\]().%:/-]+)?(?![\w-])"), "shadow class"),
    (re.compile(r"(?<![\w-])(blur|backdrop-blur|backdrop-[\w-]+|mix-blend-[\w-]+|bg-blend-[\w-]+)(-[\w\[\]().%:/-]+)?(?![\w-])"), "blur/blend class"),
    (re.compile(r"(?<![\w-])(filter|drop-shadow|grayscale|sepia|invert|saturate|hue-rotate|brightness|contrast)(?![\w-])"), "filter class"),
    (re.compile(r"(?<![\w-])(bg-gradient-to-[a-z]+|from-[\w\[\]#/.-]+|via-[\w\[\]#/.-]+|to-[\w\[\]#/.-]+)(?![\w-])"), "gradient class"),
    (re.compile(r"(?<![\w-])(animate|transition|duration|ease|delay)(-[\w\[\]().%:/-]+)?(?![\w-])"), "animation/transition class"),
    (re.compile(r"(?<![\w-])(rounded)(?![\w-])|(?<![\w-])rounded-(?!none\b)[\w\[\]().%:/-]+(?![\w-])"), "radius class (must be rounded-none)"),
    (re.compile(r"(?<![\w-])uppercase(?![\w-])"), "uppercase class"),
    (re.compile(r"(?<![\w-])font-mono(?![\w-])"), "monospace class"),
    (re.compile(r"(?<![\w-])(ring|ring-[\w\[\]().%:/-]+)(?![\w-])"), "ring class (box-shadow based)"),
    (re.compile(r"(?<![\w-])opacity-[\w\[\]().%/-]+(?![\w-])"), "opacity class (translucency)"),
    (re.compile(r"(?<![\w-])(backdrop|glass)(?![\w-])"), "glass/backdrop class"),
]

ALLOWED_TRANSITION = re.compile(r"^opacity\s+var\(--motion-state\)\s+linear$")


VENDOR_CSS = os.path.join(REPO, "node_modules", "@xyflow", "react", "dist", "base.css")

# Exact vendored declarations allowed inside `@layer xyflow` (categories B and C). Category A is by pattern.
VENDOR_EXACT = {
    "@keyframes dashdraw": "B",
    "animation: dashdraw 0.5s linear infinite;": "B",
    "animation: none;": "B",
    "color: #999;": "C",
    "border: 1px solid #fff;": "C",
    "border-radius: 1px;": "C",
}
VENDOR_DEFAULT_DECL = re.compile(r"--xy-[a-z0-9-]+-default\s*:[^;{}]*;")
VENDOR_CATEGORY_COUNTS: dict[str, int] = {"A": 0, "B": 0, "C": 0}


def _vendor_text_check() -> list[str]:
    """Every exact allowance must occur in the installed base.css; otherwise the allowance is stale."""
    if not os.path.isfile(VENDOR_CSS):
        return [f"vendor base.css not found at {os.path.relpath(VENDOR_CSS, REPO)} (allowance cannot be verified)"]
    with open(VENDOR_CSS, encoding="utf-8") as fh:
        vendor = fh.read()
    return [f"vendor allowance text not in installed base.css: {t!r}" for t in VENDOR_EXACT if t not in vendor]


def blank_vendor_fragments(text: str) -> str:
    """Blank (keeping offsets and newlines) the allowed vendor fragments inside `@layer xyflow { ... }` blocks."""
    out = list(text)
    for m in re.finditer(r"@layer\s+xyflow\s*\{", text):
        depth, i = 1, m.end()
        while i < len(text) and depth:
            depth += {"{": 1, "}": -1}.get(text[i], 0)
            i += 1
        block_start, block_end = m.end(), i

        def blank(span: tuple[int, int], cat: str) -> None:
            a, b = span
            for k in range(a, b):
                if out[k] != "\n":
                    out[k] = " "
            VENDOR_CATEGORY_COUNTS[cat] += 1

        for dm in VENDOR_DEFAULT_DECL.finditer(text, block_start, block_end):
            blank(dm.span(), "A")
        for fragment, cat in VENDOR_EXACT.items():
            for fm in re.finditer(re.escape(fragment), text[block_start:block_end]):
                a = block_start + fm.start()
                blank((a, a + len(fragment)), cat)
    return "".join(out)


def strip_comments(text: str, css: bool) -> str:
    """Replace comments with spaces, preserving newlines so line numbers hold."""

    def blank(m: re.Match) -> str:
        return re.sub(r"[^\n]", " ", m.group(0))

    text = re.sub(r"/\*.*?\*/", blank, text, flags=re.S)
    if not css:
        # TS/JS/TSX line comments: only when at line start or after whitespace, never inside URLs.
        text = re.sub(r"(^|(?<=\s))//[^\n]*", blank, text, flags=re.M)
    return text


def line_of(text: str, pos: int) -> int:
    return text.count("\n", 0, pos) + 1


def css_declarations(text: str):
    """Yield (line, selector_chain, prop, value) with a brace-aware walk."""
    stack: list[str] = []
    buf_start = 0
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == "{":
            header = text[buf_start:i].strip()
            stack.append(header)
            buf_start = i + 1
        elif ch == "}":
            if stack:
                stack.pop()
            buf_start = i + 1
        elif ch == ";":
            segment = text[buf_start:i].strip()
            if ":" in segment and not segment.startswith("@"):
                prop, _, value = segment.partition(":")
                yield (line_of(text, buf_start), tuple(stack), prop.strip().lower(), value.strip())
            buf_start = i + 1
        i += 1


def in_reduced_motion(chain: tuple[str, ...]) -> bool:
    return any("prefers-reduced-motion" in h and "reduce" in h for h in chain)


def in_state_glyph(chain: tuple[str, ...]) -> bool:
    return any("state-glyph" in h for h in chain)


def scan_file(path: str, rel: str, findings: list, transitions: list, compiled: bool = False) -> None:
    ext = os.path.splitext(path)[1].lower()
    with open(path, encoding="utf-8", errors="replace") as fh:
        raw = fh.read()
    is_css = ext == ".css"
    if compiled and is_css:
        raw = blank_vendor_fragments(raw)
    text = strip_comments(raw, css=is_css or ext == ".html")

    def add(line: int, rule: str, excerpt: str) -> None:
        findings.append((rel, line, rule, excerpt.strip()[:100]))

    # Regex rules over the whole text.
    for rx, rule in BANNED_PROP_PATTERNS:
        for m in rx.finditer(text):
            add(line_of(text, m.start()), rule, m.group(0) + " ...")

    if ext in {".ts", ".tsx", ".js", ".jsx", ".html"}:
        # Class tokens: only string contents of class attributes / className / cn() / clsx() lines.
        for m in re.finditer(r"(?:className|class)\s*=\s*(?:\{)?\s*([\"'`])(.*?)\1", text, flags=re.S):
            for rx, rule in BANNED_CLASS_TOKENS:
                for hit in rx.finditer(m.group(2)):
                    add(line_of(text, m.start()), rule, hit.group(0))
        for line_m in re.finditer(r"^.*\b(cn|clsx|cva)\(.*$", text, flags=re.M):
            for lit in re.finditer(r"([\"'`])([^\"'`]*)\1", line_m.group(0)):
                for rx, rule in BANNED_CLASS_TOKENS:
                    for hit in rx.finditer(lit.group(2)):
                        add(line_of(text, line_m.start()), rule, hit.group(0))

    # @supports prologues are feature queries (Tailwind emits one for @property
    # fallbacks, e.g. "color:rgb(from red r g b)"). They paint nothing: blank them
    # for the colour checks only, keeping line numbers.
    colour_text = re.sub(r"@supports[^{]*", lambda m: re.sub(r"[^\n]", " ", m.group(0)), text)

    # Colour literals: hex and functional notations (any file type).
    for m in HEX.finditer(colour_text):
        lit = m.group(1).lower()
        if lit not in TOKEN_HEX:
            add(line_of(text, m.start()), "colour literal outside token set (W6 hue creep)", m.group(0))
    for m in COLOUR_FUNCS.finditer(colour_text):
        add(line_of(text, m.start()), "colour function (translucent or non-token)", m.group(0))

    # Named colours inside colour-bearing declarations (CSS) and colour attributes (TSX).
    if is_css:
        for line, chain, prop, value in css_declarations(text):
            if prop in {"color", "background", "background-color", "border", "border-color", "border-top",
                        "border-bottom", "border-left", "border-right", "outline", "outline-color", "fill",
                        "stroke", "caret-color", "accent-color", "stop-color", "text-decoration-color",
                        "column-rule", "column-rule-color", "scrollbar-color"}:
                for word in re.findall(r"[A-Za-z][A-Za-z-]*", value):
                    w = word.lower()
                    if w in NAMED_COLOURS and w not in ALLOWED_KEYWORDS:
                        add(line, "named colour in colour property (W6)", f"{prop}: {value}")

            # Forbidden property -> forbidden value combos.
            if prop == "border-radius" and re.search(r"[1-9]", value):
                add(line, "radius > 0", f"border-radius: {value}")
            if prop == "border-radius" and value.strip() not in {"0", "0px"}:
                add(line, "radius must be 0", f"border-radius: {value}")
            if prop in {"border-top-left-radius", "border-top-right-radius", "border-bottom-left-radius", "border-bottom-right-radius"} and value.strip() not in {"0", "0px"}:
                add(line, "radius must be 0", f"{prop}: {value}")
            if prop == "opacity" and in_state_glyph(chain) and value.strip() in {"0", "1"}:
                continue
            if prop == "opacity":
                add(line, "opacity other than state-glyph 0/1 (translucency)", f"opacity: {value}")
            if prop in {"transition", "transition-property", "transition-duration", "transition-timing-function", "transition-delay", "transition-behavior"} or prop.startswith("transition-"):
                if prop == "transition" and ALLOWED_TRANSITION.match(value) and in_state_glyph(chain) and not in_reduced_motion(chain):
                    transitions.append((rel, line, f"{prop}: {value}"))
                elif prop == "transition" and value.strip() == "none" and in_reduced_motion(chain):
                    transitions.append((rel, line, f"{prop}: none (reduced-motion override)"))
                else:
                    add(line, "transition other than the one 120ms state fade", f"{prop}: {value}")
            if prop in {"animation", "animation-name", "animation-duration"} or prop.startswith("animation-"):
                add(line, "animation", f"{prop}: {value}")
            if prop == "font-family" and not re.search(r"Public Sans", value) and not re.search(r"sans-serif|system-ui|ui-sans-serif|var\(--font-sans\)", value):
                add(line, "font-family outside the one grotesque", f"font-family: {value}")

        # @font-face: only Public Sans may be declared.
        for m in re.finditer(r"@font-face\s*\{([^}]*)\}", text):
            fam = re.search(r"font-family\s*:\s*([^;]+);", m.group(1))
            if not fam or "Public Sans" not in fam.group(1):
                add(line_of(text, m.start()), "@font-face other than Public Sans (icon or foreign font)", m.group(0)[:80])

        # React Flow CSS must sit in the xyflow cascade layer.
        for m in re.finditer(r"@import\s+[^;]*(@xyflow|react-flow)[^;]*;", text):
            if "layer(xyflow)" not in m.group(0):
                add(line_of(text, m.start()), "React Flow CSS outside the xyflow layer", m.group(0)[:100])

    if ext in {".ts", ".tsx", ".js", ".jsx", ".html"}:
        # Colour attributes in JSX/SVG markup.
        for m in re.finditer(r"\b(fill|stroke|color|stopColor|stop-color|stroke-dasharray)\s*=\s*\"([^\"]*)\"", text):
            value = m.group(2).strip()
            if value in {"currentColor", "none", "currentcolor"} or value.startswith("url(#") or value.startswith("var(--"):
                continue
            if m.group(1) in {"stroke-dasharray"}:
                continue
            add(line_of(text, m.start()), "colour attribute outside token set (W6)", m.group(0))
        for m in re.finditer(r"\b(fill|stroke|color)\s*:\s*['\"]([^'\"]*)['\"]", text):
            value = m.group(2).strip()
            if value in {"currentColor", "none", "currentcolor"} or value.startswith("var(--") or value.startswith("url(#"):
                continue
            add(line_of(text, m.start()), "colour style outside token set (W6)", m.group(0))


def collect(paths: list[str], exts: set[str], dist_mode: bool) -> list[tuple[str, str]]:
    files: list[tuple[str, str]] = []
    for base in paths:
        if os.path.isfile(base):
            files.append((base, os.path.relpath(base, REPO)))
            continue
        for root, dirs, names in os.walk(base):
            dirs[:] = [d for d in dirs if d not in {"node_modules", "dist", ".git"} or (dist_mode and d == "dist")]
            for name in names:
                if os.path.splitext(name)[1].lower() in exts:
                    full = os.path.join(root, name)
                    files.append((full, os.path.relpath(full, REPO)))
    return sorted(set(files))


def main(argv: list[str]) -> int:
    findings: list[tuple[str, int, str, str]] = []
    transitions: list[tuple[str, int, str]] = []

    # Default sources, plus any extra paths. Extra paths under a "dist" directory are
    # compiled bundles: only CSS/HTML are audited there (bundled JS is not ours).
    # Files are deduplicated, so a path given twice is scanned once.
    files: dict[str, str] = {}
    for full, rel in collect(DEFAULT_PATHS, SOURCE_EXT, dist_mode=False):
        files[full] = rel
    extra_files: list[tuple[str, str]] = []
    for arg in argv:
        absolute = os.path.abspath(arg)
        is_dist = "dist" in os.path.normpath(absolute).split(os.sep)
        for full, rel in collect([absolute], DIST_EXT if is_dist else SOURCE_EXT, dist_mode=False):
            files[full] = rel
            extra_files.append((full, rel))

    stale = _vendor_text_check()
    for msg in stale:
        findings.append(("vendor allowance", 0, msg, ""))
    compiled_paths = {full for full, _ in extra_files if "dist" in os.path.normpath(full).split(os.sep)}
    for full, rel in sorted(files.items(), key=lambda kv: kv[1]):
        scan_file(full, rel, findings, transitions, compiled=full in compiled_paths)

    # Exactly one allowed opacity transition (plus its reduced-motion override) in the sources.
    fades = [t for t in transitions if "reduced-motion" not in t[2]]
    src_fades = [t for t in fades if t[0].startswith("web")]
    if len(src_fades) != 1:
        findings.append(("web/src", 0, f"expected exactly 1 state-fade transition, found {len(src_fades)}", ""))

    print("css_audit.py — anti-neon ban audit (oracle F8 / STRATEGY AC-5)")
    print(f"scanned: {len(files)} unique file(s) (default: web/src + harness src; argv: {', '.join(argv) or 'none'})")
    print()
    print("Vendor allowance (React Flow base.css, inside @layer xyflow of compiled CSS only):")
    print(f"  A --xy-*-default fallbacks blanked: {VENDOR_CATEGORY_COUNTS['A']} (brief-authorised)")
    print(f"  B dead .animated edge animation + dashdraw keyframes blanked: {VENDOR_CATEGORY_COUNTS['B']} (escalated)")
    print(f"  C vendor link colour / resize-handle border blanked: {VENDOR_CATEGORY_COUNTS['C']} (escalated)")
    print()
    print("Allowed transitions found (must be exactly one fade):")
    for rel, line, value in transitions:
        print(f"  {rel}:{line}  {value}")
    print()
    if findings:
        print(f"FINDINGS ({len(findings)}):")
        print(f"  {'file':<52} {'line':>5}  {'rule':<60} excerpt")
        for rel, line, rule, excerpt in findings:
            print(f"  {rel:<52} {line:>5}  {rule:<60} {excerpt}")
        print()
        print("RESULT: FAIL")
        return 1
    print("RESULT: PASS (0 findings)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
