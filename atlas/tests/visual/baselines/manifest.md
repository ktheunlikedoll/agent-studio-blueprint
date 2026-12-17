# Visual baselines — chrome (G5), T2 list, and the S7-ART canvas

Captured by `tests/visual/capture.py` (Python Playwright, Chromium) against the harness build in
`tests/visual/harness/dist/` (built from the REAL chrome `web/src/chrome/**` and the REAL canvas
`web/src/canvas/**`, styled by the layer-correct entry `web/src/styles/app.css`).
Fixtures: `tests/visual/fixtures/` (`sample-payload.json` = synthetic T2 chrome fixture;
`payload-full.json` = config-full T0; `payload-full-t1.json` = config-full forced T1 (genuine T1 outcome);
`payload-dense.json` = config-dense T2; `payload-broken.json` =
config-broken T0 with errors and warnings; `payload-synthetic-t1.json` = SYNTHETIC T1, renderer QA only).

These are **sanity captures** (mechanical breakage only). Concept fidelity and aesthetic judgment are the
critic's call. All names in the captures are fictional. Every capture was read at its spec viewport (downscaled
per the studio recipe) and the mechanical breakage fixed before this manifest was written (see the handoff,
`tests/visual/_handoff-s7art-worker.md`).

Reproduce: `cd tests/visual/harness && node build.mjs && cd ../../.. && python3 tests/visual/capture.py`.

## Captures 01–09 (G5 set, regenerated)

| File | Viewport | State | What it shows |
|---|---|---|---|
| `01-default-chrome.png` | 1440×900, full page | `view=map`, sample (T2) payload | 48px header (wordmark, Expand all, Collapse all, Infrastructure lens: off, live status right). Legend, exactly three entries. Map slot shows the no-drawing notice (`NoDrawing`, T2 has no geometry; the list is the view). Omission footer: "Who commands whom" plus the fixture's conditional lines. Footer `Layout: octilinear (T0) · Roster parity: matches (24 agents) · generated …` (the harness labels the sample's map view T0; pinned by the text test). Outline is visually hidden. |
| `02-t2-list.png` | 1440 wide, full page | `view=list` (T2 list, lens off) | Visible list: header (lens toggle only), legend, routes R1–R8. Each header line reads `N stations · k of N running` from `station_count` (v1), then the model-mix line, then `uses: …`. Stations alphabetical, tick (double tick = express), state glyph, identity, `model · state`, provenance line. Interchanges I1–I5 as number and count only. Config-files section, omission footer, footer `Layout: list (arm budget exceeded) …`. |
| `03-forced-colors-list.png` | 1440 wide | `forced-colors: active` on `view=list` | Forced-colours emulation. Structure survives: ticks, state glyphs, rules, text. Chromium replaces the palette, as intended. |
| `04-focus-header.png` | clip 720×120 | Keyboard: first Tab on `view=list` | 2px ink outline, 2px offset, on the "Infrastructure lens: off" toggle. |
| `05-focus-list-row.png` | clip 720×180 | Keyboard: 5th Tab on `view=list` | 2px ink outline, 2px offset, on the `alpha-quill` station group (express, no live data). |
| `06-t2-list-390.png` | 390×844 wide, full page | `view=list`, narrow | Mobile width. No horizontal overflow (`_facts.json` → `mobile_overflow`). |
| `07-t2-list-live-absent.png` | 1440 wide, full page | `view=list&live=absent` | `Herdr: not running`. Every station is the hatched "no live data" glyph and word, never idle. Route lines read `no live data`. |
| `08-t2-list-lens-on.png` | 1440 wide, full page | `view=list&lens=on` | Infrastructure lens on: interchange names and kinds appear (`gamma-lookup (skill)`, `omega-relay (MCP server)`, …). |
| `09-default-omissions-all.png` | 1440×900 | `view=map&counts=all` | Every omission line on at once, with the no-drawing notice in the map slot (sample is T2). |

FIX CYCLE 1 (regenerated set): the route header is five discrete lines (10–16, 19); every footer that carries issues now shows only non-zero counts (13 shows errors, warnings and infos; 15 and 21 show the warning-only form `1 warning (listed in outline)`), and an Infos section appears in the outline when infos exist. Clean payloads (01–09 on the sample) show no issue text.

Changes from the G5 set: 01 and 09 replace the G5 harness placeholder ("Canvas slot (harness placeholder …)")
with the no-drawing notice, which carries its own padding (the earlier build let its `py-6` fall outside
the scanned sources). 02–08 read route counts from the v1 `station_count` field; no visual change.

## Captures 10–21 (S7-ART canvas, new)

| File | Viewport | State | What it shows |
|---|---|---|---|
| `10-canvas-t0-collapsed.png` | 1440×900 (page 1440×1107) | `payload=full`, T0, collapsed (default) | Eight route header blocks, FIX CYCLE 1: five discrete lines each on a 16px line box (`R#` 13/600; terminus 13/400, 600 on hover or focus; `N stations` 11/400 ink-2; model-mix line 11/400 ink-2, truncated to the 184px block; live line `no live data` or `N of M running`, 11/400 ink-2). Block 80px tall, centred on its lane, 16px clear of the lane, arms, ticks and labels, and of the next header (`_facts.json` → `route_header_collapsed`). Eight lanes at full length with bars in the default count-only form (`I# · n`). Hop styling (addendum #2): lanes continuous; the crossing mark (arm or bar) breaks with a 6px gap at every crossing. Octilinear arms (45° corners). Controls (zoom and fit only) bottom-right, above the attribution link. Opens at 1:1, top-left anchored (`translate(24px, 24px) scale(1)`): the drawing is wider than the column, so fitView is not used. |
| `11-canvas-t0-expanded-R1-R3.png` | 1440×900 | `open=R1,R3` | Expanded R1 and R3 (26 stations). Route header blocks as in 10. Station labels: identity 12/600 with the state glyph, and line 2 with the state word (`· no live data`). Express double ticks. Two arms run under station labels (pinned residual, see handoff). Other routes unchanged. |
| `12-canvas-t0-lens-on.png` | 1440×900 | `lens=on`, collapsed | Infrastructure lens on: each bar shows its count and, beneath it, `syn-skill-NN · skill` (D-C). Default view (lens off) is count-only. |
| `13-canvas-broken-degraded.png` | 1440×900 | `payload=broken`, T0 with verification errors and warnings | Degraded render exactly as the verification block says (fixture refreshed against the current config-broken): four drawn routes (the empty route is outline-only), footer `Roster parity: not run · 8 errors, 4 warnings, 2 infos (listed in outline)`. Infos render in the outline (FIX CYCLE 1; §3.5 parity). Nothing special-cased. |
| `14-canvas-t1-synthetic-qa.png` | 1440×900 | `payload=synthetic-t1`, expanded R1–R3 | T1 orthogonal path (renderer QA only; NOT a real tier outcome). Arms are 0° and 90° only; bars vertical; express double tick; a list-only station (tick, no label); footer `Layout: orthogonal (forced-t1-qa)`. |
| `15-t2-list-dense.png` | 1440 wide, full page (1440×6373) | `payload=dense`, `view=list` | Real T2 payload (config-dense): eight routes, 82 stations, interchanges I1–I16, warnings at the foot. The canvas is not mounted at T2. |
| `16-canvas-states-on-glyphs.png` | 1440×900 | `states=on`, `open=R1,R2`, HARNESS-ONLY | Glyph coverage: running (ink filled dot), idle (ring), blocked (square, the one hue), unknown (hatch). Route header live line reads `N of M running` (its own line) from the harness map. Real payloads have empty states (D-A). A narrow label shows a truncated model fragment (`fi.· idle`): the layout box is measured for the identity only (escalated). |
| `17-focus-station.png` | clip 260×140 | Keyboard focus on a station (Tab from the route header) | 2px ink ring, 2px offset, on a canvas station group; the provenance tooltip opens on focus. |
| `18-focus-bar.png` | clip 260×140 | Keyboard focus on a bar (`I1`) | 2px ink ring, 2px offset, on the bar group; tooltip `skills/syn-skill-03/SKILL.md`. |
| `19-canvas-t0-390.png` | 390×844 (page 390×1325) | `open=R1`, narrow | Canvas pans horizontally; page does not overflow (`canvas_390.overflow`). Route headers keep their size. Controls bottom-right. |
| `20-tooltip-hover.png` | clip 420×200 | Hover on a station | Provenance tooltip: flat, substrate, rule border, radius 0, no shadow. Content: provenance string, then `model · state`. |
| `21-t2-list-dense-390.png` | 390 wide, full page (390×7039) | `payload=dense`, `view=list`, 390px | Dense T2 list at mobile width. No horizontal overflow (`t2_dense_390_overflow`). |

`_facts.json` FIX CYCLE 1 keys: `route_header_collapsed`, `route_header_all_expanded`, `route_header_broken`, `route_header_t1_synthetic` (block height, width, lines per block, 16px pitch, minimum clearance to lanes, arms, ticks and labels, minimum header-to-header gap, containment in the frame, and the nearest obstacle per route). Measured: 80px × 184px, five lines; clearance 16px (own lane start); gap 16px; all blocks inside the frame.

`_facts.json` holds the measured facts: fonts loaded (both faces), tabular widths (280px at 400 and 600),
overflow at 1440, 390, and forced colours, focus ring computed styles (2px solid ink, 2px offset), the canvas
counts (route headers, stations, bars, edge paths), the states-on glyph counts, and the live header strings.

## Captures 22–23 (HOP-STYLE slice, real-tree T1 tier)

| File | Viewport | State | What it shows |
|---|---|---|---|
| `22-canvas-t1-full-collapsed.png` | 2744×900 viewport (full-page 2744×1122) | `payload=full-t1`, collapsed | The genuine T1 tier (config-full forced T1): eight lanes continuous; vertical bars broken with 6px hop gaps at every lane crossing (I2 gaps at R2–R7); lane-level arms broken where they cross foreign lanes. Legend entry 2 carries the hop clause. Viewport = the full 2696px drawing: the canvas pans internally, so a 1440 viewport would show only the left ~1300px (cycle-1 critic fixNow). |
| `23-canvas-t1-full-expanded.png` | 2744×900 viewport (full-page 2744×1122) | `payload=full-t1`, all routes expanded | The densest hop picture: station arms broken at arm×lane, arm×bar and arm×arm crossings; bars continuous through arm crossings, lanes continuous everywhere. The amendment's legibility shot (critic cycle input). Full drawing width. |
Note: `live_header_variants.unavailable` now reads the fixture's live block, because `unavailable` is not in the
frozen v1 union (the chrome test pins this).

## Cycle 1 — live-feedback (art lane, 2026-12-01): supersessions and new captures

**Read this section first; the rows above are kept as history and some of their wording is superseded here.**

- **Default view is EXPANDED (user amendment, the operator 2026-12-01; STATE.md; supersedes the collapsed default and STRATEGY AC-5).**
  A harness page with no `open` key shows every drawn route expanded. `open=none` is the explicit collapsed state.
  Rows 10 and 22 below therefore pin `open=none`. Rows 11, 16, 19, 20 pin explicit `open=` lists and are unchanged in
  intent. Row 13 (degraded) and 14 (synthetic) now open expanded by default.
- **Full viewport, no page scroll on the map.** The map root fills the viewport (flex column, `min-h-dvh`, full-bleed
  breakout from the 1152px column); the canvas host is `absolute inset-0` in `<main>`; header, legend and footers keep
  their 1152px column. Measured: `default_overflow` (1440) and `canvas_390` show no horizontal overflow; the
  test_canvas_text check pins the host fill and the absence of page scroll at 1440×900.
- **Full-page captures are now viewport-sized on the map view** (the page does not scroll). Captures 22 and 23 keep their
  2744px viewport so the whole 2696px drawing is inside the viewport at the fit zoom (the legibility shot, cycle-1 critic).
- **Initial view is fit-to-content** (`fitToContent`): centred when the drawing fits; when the 0.5 floor binds, anchored
  top-left so the route headers stay on screen (`canvas_default_full.viewport`: `scale(0.51632)`, the fit at 1440×900).
  The 1:1 top-left anchor of the S7 slice is superseded.
- **Grammar (spec `_grammar-spec.md` §1):** stations are OPEN rings (11px outer, 1.5px) on the lane; express stations are a
  double ring (16px outer); interchange bars are 4px (`.canvas-bar`); lanes and arms stay 1.5px. Captures 10, 11, 16, 20, 22,
  23, 24 show the grammar. The "tick" wording in older rows is the superseded §2.3 form.
- **Legend entry 1 (both copies):** "Each circle is an agent; a double circle means it declares spawn capability."
- **Rollovers (spec §3):** station rows (identity 600, model, thinking, spawn capability, [skills/tools/description if
  present], provenance, live word); bar rows (`I<n> · count`, used-by, provenance, name · kind only with the lens on);
  lane hover strip (route line, station and spawn counts, model mix, live line; pointer-only, aria-hidden, not focusable).
  Capture 20 shows the station rollover; the lane strip and lens-on bar rollover were read ad hoc (not in the baseline set).
- **New capture 24 — `24-canvas-t0-default-expanded.png`** (1440×900, `payload=full`, NO open key): the default view, every
  station drawn, fit-to-content at the 0.5 floor (`scale(0.51632)`). Read at 1:1 magnified; chrome in place; no overflow.
- **Label facts (`_facts.json`): `labels_default_full` and `labels_default_full_t1`** record `labels_in_list` (the
  solver's omission count) beside the DOM-measured labelled share in the default view. Measured now: T0 full `labels_in_list`
  2, 53 of 55 labelled (96%); T1 full `labels_in_list` 12, 43 of 55 labelled (78%). HEAD fixtures: T0 full 7, T1 full 12.
  Target 0 with full line-2 model ids (spec §4.4): tech re-measures reserve width.
- **Frame geometry changed with the pitch bump:** `payload-full` and `payload-full-t1` are 2696×992 (was 2696×768). The
  header facts (`route_header_*`) now pass 992 for the 2696-wide drawings (`all_blocks_inside_frame: true`, 48px min gap).
- **Known residuals carried into this cycle (open, not accepted as final):** the pinned arm/label overlap set in
  `test_canvas_text.py` (`KNOWN_ARM_OVERFLOW`) moved from 2 to 5 pairs with the regenerated fixtures and the expanded
  default. The 11px station ring and the 16px express double ring leave 1.0px air (spec §1 arithmetic note).

## Confirm cycle — live-feedback cycle 1, art lane (2026-12-01): pitch 128/200, addendum #3, live adapter

Art lane re-run on the tech commit 94cc0f0 geometry, from a clean `npm run build:web` and a clean harness build, with
`python3 tests/visual/capture.py` regenerating all 24 baselines, `_facts.json` and this manifest. Sanity, not judgment.

**Geometry change (measured, not asserted).** The payload geometry is now `3848 × 992` for both `payload-full` and
`payload-full-t1` (was `2696 × 992`). The header facts (`route_header_*`) use the payload width, not a hard-coded 2696.
DOM-measured in flow px (`_facts.json` → `geometry_pitch`, default expanded view, 55 stations): adjacent stations on a
lane are **200** apart (47 pairs, one value); adjacent lanes are **128** apart (7 pairs, one value). `theme.css`
`--lane-pitch` / `--station-pitch` were `96px` / `136px` (stale; the file's own note said art must sync them). They are
now `128px` / `200px`. No CSS rule reads them, so the change is documentation-true, not visual.

**Label outcome (measured).** `labels_default_full` (T0): `labels_in_list` 0, 55 of 55 labelled in the default view.
`labels_default_full_t1` (T1): `labels_in_list` 0, 55 of 55 labelled. Rendered label-vs-label overlaps: 0. Rendered
label-vs-arm intersections (AC-8): 0; `KNOWN_ARM_OVERFLOW` is empty, pinned by test_canvas_text.py.

**Tooltip, addendum #3 (capture 20, verified by reading the PNG at 2×).** The station rollover on `audit-09` (payload-full)
renders, in order: identity (600), `model fixture-provider/claude-opus-9`, `thinking: high`, `spawn capability: no`,
`skills: syn-skill-11`, `tools: read, grep, find, ls, bash`, the description (`Synthetic fixture agent audit-09.`, ink),
the provenance (`agents/pkgalpha/audit-09.md:name`), and `no live data`. The fixed 200px clip cut the lower rows off, so
capture 20 now clips to the station plus its full rollover (`tooltip_station0_box` 239×162 + 12px margin, 263×204).
Defensive path: rows are dropped when a field is absent or empty (no `skills:` for an empty list, no `tools:` for an
empty string, no description row when absent). Pinned exactly in test_canvas_text.py against `payload-full` (real
station, empty-skills station, empty-tools station) and `payload-synthetic-t1` (no addendum #3 fields at all).

**Roster-level live adapter (real shell, measured ad hoc).** Run against a live `pi-atlas serve --tier t1` (web/dist, real
config, 2026-12-01 run records): `live.states` had 13 entries; 13 of 13 lit stations read their state word
(`running` ×1, `idle` ×12) and the 42 unlit stations read `no live data`; 0 console or page errors; node geometry
identical across a 4.5 s live-cadence interval. Reproduce with `tests/visual/live_serve_check.py` (evidence, not a gate;
the lit identities are printed to the terminal only, not written to any file). The harness has no real-run fixture (a real
roster would commit the operator's agent descriptions into the repo). Harness-side, `states=on` is the synthetic
stand-in: test_canvas_text.py pins that every drawn station reads one of the four words, and that the node, label, station,
bar and edge-path boxes are **identical with and without states** (P3: state never moves geometry).

**Captures changed in this cycle.** Versus the tech baselines at 94cc0f0 (all 24 re-captured; 19 are byte-identical, the five below differ):
- `20-tooltip-hover.png`: clip now covers the whole rollover (263×204, was 420×200 — the old clip truncated it).
- `22-canvas-t1-full-collapsed.png`, `23-canvas-t1-full-expanded.png`: viewport `3896 × 900` (was 2744). The drawing is
  3848 wide and fit-to-content scales it to 0.5655 and centres it, so the whole drawing sits inside the viewport.
- `18-focus-bar.png`: the reveal-on-focus pan can land 18 px apart between runs; the capture now settles 600 ms before
  reading the focused box. Repeated runs now give one stable frame (`c024d354…`).
- `16-canvas-states-on-glyphs.png`: sub-pixel anti-aliasing varies between runs (≈0.3 px-equivalent AE at zero fuzz).
  Not visible at 1:1; recorded, not hidden.

**Read at spec viewport (self-check).** 10 (collapsed, T0): rings on the lane, chrome in place. 11 (R1,R3 expanded): rings,
express double rings (`lead-01`, `label-30`), 4px bars, hop gaps where bars cross lanes; no overlap. 16 (states=on): four
glyphs (filled running, ring idle, square blocked = the one hue, hatch no-live-data); the header live line counts. 20: see
above. 22 / 23 (T1, full drawing): lanes continuous, bars break at lane crossings, arms and bars break where they cross
foreign marks, all station rings and express doubles present. 24 (default T0 expanded, 1440): every station and label drawn,
header column untouched, no page overflow (`default_overflow` 1440 = 1440). Zoom into 23 (4×): a 4px bar meets the lanes
at its endpoints, no misregistration.

**Residual concern (not a regression of this cycle, not changed).** At 1440×900 the default view sits on the **0.5 zoom
floor**: the drawing is 3848 wide, so only about two thirds of it is visible on load (lanes run off the right edge and pan).
At 0.5 the identity text is about 6 px on screen. Both follow from the amended pitch plus the existing 0.5 floor
(`AtlasCanvas.tsx` minZoom/clamp). This is for the critic and art-director to rule on (a lower floor, a scrollable
default, or accepting the pan). Not changed here.

**Gates (this cycle, exit codes):**

| Command | Exit | Result |
|---|---|---|
| `npm run build:web` | 0 | built (vite, 78 modules) |
| `node build.mjs` (tests/visual/harness) | 0 | harness built |
| `python3 tests/visual/capture.py` | 0 | 24 PNGs + `_facts.json` regenerated |
| `python3 tests/visual/test_canvas_text.py` | 0 | 127/127 |
| `python3 tests/visual/test_chrome_text.py` | 0 | 48/48 |
| `python3 tests/visual/contrast_tokens.py` | 0 | all floors met |
| `python3 tests/visual/css_audit.py web/src` | 0 | 0 findings |
| `python3 tests/visual/css_audit.py web/src tests/visual/harness/dist/app.css` | 0 | 0 findings (source and compiled) |
| `python3 tests/visual/css_audit.py tests/visual/fixtures/audit-negative` | 1 | negative control FAILS as required |
| `python3 tests/browser/v0_list.py` | 0 | 117 checks |
| `python3 tests/browser/export_test.py` | 0 | 216 evidence lines, 0 failures |
| `npm test` (vitest) | 1 | 544 passed, 1 skipped, 0 failed; exit 1 from `[vitest-worker]: Timeout calling "onTaskUpdate"` (see below) |

**Known gate issue (tech lane, not an art file).** `vitest run` reports 544 passed / 0 failed but exits 1 with an unhandled
RPC timeout. It reproduces on every full run (3 of 3). The cause is a synchronous CPU block in `tests/layout/tiers.test.ts`:
the forced-T0 config-dense test takes ~34 s and the three-run determinism test ~104 s, which blocks the worker's event loop
past vitest's RPC timeout. The suite's assertions are not failing. Layout-side fix (async or smaller determinism sample) is
tech's; the art lane did not touch vitest.

**Shell bundle audit (not in the gate list; reported).** `css_audit.py` run on the production shell CSS
(`web/dist/assets/*.css`) fails: React Flow's dead `.animated` dashdraw animation appears there with declaration order
`.5s linear infinite dashdraw`, which is not one of the exact vendor strings the allowance matches. The harness-compiled
CSS (Tailwind CLI, no lightningcss) keeps the vendor text and passes. Dead code (`.animated` is never set; test_canvas_text
greps for it), no visual effect, but the shipped bundle fails the anti-motion audit. Art cannot fix this inside the
allowance without weakening the exact-text rule; it is a build-pipeline decision (tech) or an audit decision (art-director).

**Final gate pass (confirm cycle, after the test_canvas_text pins and the theme.css sync; same tree as above).**
`test_canvas_text.py` 127/127 (exit 0); `test_chrome_text.py` 48/48 (exit 0); `contrast_tokens.py` PASS (exit 0);
`css_audit.py web/src tests/visual/harness/dist/app.css` 0 findings (exit 0); negative control exit 1 (FAIL, as required);
`v0_list.py` 117 checks (exit 0); `export_test.py` 216 lines, 0 failures (exit 0). `npm test` / `vitest run`: 544 passed,
0 failed, exit 1 on the `[vitest-worker]: Timeout calling "onTaskUpdate"` error. Re-running `tests/layout/tiers.test.ts`
alone reproduces the same error (16/16 tests pass, error still raised, exit 1), so the observed cause is that file's
long synchronous tests. I did not run HEAD in a clean worktree to prove it pre-existed. The art lane touched no file in
vitest's include set (derive, server, layout, live, export).
Harness `dist/app.css` (14:03) was rebuilt after the `theme.css` token sync (13:59) and carries `--lane-pitch: 128px`.
The token is documentation-true only: no CSS rule or TSX reads `--lane-pitch` or `--station-pitch`.
Live check (`live_serve_check.py`, re-run on a fresh `serve --tier t1`): 13/13 lit words correct, 42 unlit read
`no live data`, 0 console or page errors, node geometry stable across the live cadence, exit 0.

## Route palette — P4 amendment v2 (art lane, 2026-12-01)

**Read this section for the current colour law.** The rows above are history. Where an earlier row says the hue is
reserved for blocked, or that all lines are ink, this section supersedes it.

**Authority.** P4 as amended (user authority, the operator 2026-12-01): hue carries identity AND state. Route lines and their
arms take a per-department colour; interchange bars, stations, labels and the R# identity stay ink. State keeps its
encodings (blocked = block-hue glyph, running = filled ink glyph); no route hue may collide with run or block. The eight
hexes are FROZEN by the art director (`web/src/styles/theme.css`, `@theme static`): R1 `#4688D9`, R2 `#AA4666`,
R3 `#C5A1F2`, R4 `#0B756A`, R5 `#CECFF1`, R6 `#7E56A4`, R7 `#A64842`, R8 `#AD6C9F`.

**What the eye should see (pinned by `tests/visual/test_route_palette.py`, 52 checks on payload-full and payload-full-t1).**
- Each route's lane is its route colour. Each arm is the colour of its owning route (`arms[].from.route`).
- Interchange bars, station rings, bar labels and route headers are ink. The lane hover strip is substrate.
- The legend's fourth entry has one flat 14×6 swatch per drawn route (`data-route-swatch`, aria-hidden), in its route colour,
  followed by the ink `R# terminus` text. Empty routes get no swatch.

**Legend entry 4.** Map view and harness list (chrome `Legend`): `Route colours:` then swatch + `R# terminus` per route, on
one line at 1440 and two at 1024. Served list view (`app/Chrome.tsx`, no colour in the list): the text form
`Route colours: R1 pkgalpha · R2 pkgbeta · … · R8 builtin.`. Entries 1–3 are unchanged.

**Captures regenerated at current geometry (all 24, by `capture.py`).** Read at spec viewport, not only measured:
- `10` (T0 collapsed): lanes in eight distinct route hues; arms in the hue of the route they leave; bars and their labels
  ink; eight-swatch legend on one line. Crop at 1:1 of the interchange region confirms the arm colours.
- `11` (T0, R1 and R3 expanded): R1 arms and lane blue, R3 lavender; station rings and unknown-state glyphs ink; labels ink.
- `22` (T1 collapsed, 3896 wide): lanes and bars as in 10, read at 1:1 crop of the central region. The drawing is small at
  the 1500 px downscale, so it was judged on the crop.
- `23` (T1 expanded, 3896 wide): dense hop picture read at 1:1 crop; every arm in its route hue; bars ink; gaps at crossings
  unchanged from the hop-style slice.
- `24` (T0 default expanded, 1440×900): all eight headers on screen; no clipping; legend on one line; no overflow.
- `01` and `02` legend regions: eight swatches with the route hues; text in ink; entries 1–3 unchanged.

**Measured (`_facts.json`, final run).** No horizontal overflow at 1440 (`default_overflow`), 390 (`canvas_390`) or 1024
(the floor case in test_canvas_text). Route headers are 80 px, five lines, 16 px clearance, 48 px gap, inside the frame
(`route_header_collapsed`). Focus ring is 2 px solid ink on station and bar. State-glyph counts unchanged (running 6,
idle 12, blocked 6, unknown 5). Lens names unchanged.

**Layout consequence (measured, EPISODE-FLEXIBLE).** The fourth legend row costs 24 px of canvas height at 1440×900
(canvas 609 → 585 px). Default 1440 zoom is still at the 0.5 floor, as before (`scale(0.5)`; the old `0.51632` note above
was stale). Vertical centring moves 12 px. The 3896 px T1 shots (22, 23) fit at `scale(0.541)` rather than `0.566`.
At 1024 the legend entry wraps to two lines (40 px); the R8 header stays on screen (measured: bottom 735 px vs canvas
bottom 771 px), which `test_canvas_text` pins.

**Renderer note.** Plain ink text on the substrate in this Chromium build already shows coloured sub-pixel fringes (max
chroma 110, measured on ink-only text with no route colour present). Those fringes on labels are anti-aliasing, not a
fill. DOM computed colour of every label is ink (pinned).

**Forced colours (measured, not changed).** Under `forced-colors: active` the lanes and arms keep their route hue, bars
and rings take the forced light colour, and the legend swatch backgrounds are forced to black (the swatches disappear).
The `R# terminus` text remains, so identity still does not rest on colour. Keeping the swatches visible would need
`forced-color-adjust: none`, which is a forced-colours decision and is not made here (escalated in the handoff).

**Gate results (final tree).** tsc (app and visual) 0; harness build 0; `build:web` 0; `css_audit web/src dist/app.css` 0 findings;
negative control (`audit-negative`, now with `route-offpalette.css`) 1; `contrast_tokens.py` 0 (six locked rows unchanged, eight route rows
at the 3.0 floor: 5.03 / 3.29 / 8.49 / 3.28 / 12.02 / 3.27 / 3.16 / 4.72); `colorblind_routes.py` 0 (adjacent min 24.6,
global min 10.6 protanopia, reserved margin min 15.9); `test_chrome_text.py` 51/51; `test_canvas_text.py` 127/127 (unchanged);
`test_route_palette.py` 52/52; `v0_list.py` 119 checks; `export_test.py` 226 evidence lines, 0 failures; `capture.py` 0;
`npm test` 544 passed, 1 skipped, exit 1 from the known `onTaskUpdate` vitest-worker timeout (see the earlier section).
The `web/dist` shell bundle still reports the pre-existing React Flow `dashdraw` findings (section above); no colour findings.

**Known residuals (route palette).**
- R5 `#CECFF1` is close to ink `#ECEBE6`: ΔE2000 17.6 under normal trichromacy (contrast 1.27:1 between them). Lanes are
  1.5 px and bars 4 px, so the bar weight carries the difference. Frozen by the art director; flagged for the critic.
- Forced colours hide the swatches (text remains); see above.
