# ELEMENT-CLASS VISUAL GRAMMAR — SPEC (art lane, live-feedback cycle 1, 2026-12-01)

**Owner:** studio.art-director. **Authority:** the operator's cycle-1 instruction — "each element visually distinct
and easier to understand"; a SHAPE/WEIGHT grammar within the ink-only doctrine. **P4/D-D LOCKED:** hue stays
state-only (blocked glyph only). This grammar spends **shape and stroke weight, never hue.**

## 0. The concept this serves (STRATEGY §2, verbatim principles)

The engine as a schematic network: each department is a numbered route, each agent a station on it, and anything
shared between departments is an interchange where routes visibly cross.

- **P1. Proof before picture.** Grammar adds no content — it styles exactly what the payload already proves.
- **P2. A line is never a command.** Unchanged; the hop still shows pass-through.
- **P3. Structure is not state.** Grammar marks structure only; state stays glyph+word.
- **P4. Ink, not hue.** Every distinction below is silhouette/weight, printable in grayscale.
- **P5. Schematic, not geographic.** No geometry change of any kind — positions, paths, hops are payload-frozen.

## 1. Spec table (element → form → why)

| Element | Form | Stroke | Supersedes | Why (silhouette rationale) |
|---|---|---|---|---|
| **Route lane** | continuous horizontal line, full route extent — unchanged | 1.5px | — | The route exists end-to-end; continuity IS its meaning (§2.3). Already distinct by length/alignment. |
| **Station** | **open circle (ring), 11px outer diameter, 1.5px ring, centred on the lane** — replaces the 16px perpendicular tick | 1.5px | §2.3 "one tick" | Aicher's station mark (Munich 1972) over Beck's tick, for one measurable reason: **in T1 bars are vertical**, and a vertical 16px tick is near-silhouette-identical to a bar's stroke. A closed round form is a unique class on this map. Ring stays OPEN so it can never be mistaken for the running state's filled dot (P3). |
| **Express station** | **concentric double ring** — the station ring plus one outer concentric ring (18px outer, 2.0px air between rings) | 1.5px both | §2.3 "double tick, two ticks 4px apart" | Same form family, one added ring: spawn capability reads as an attribute of the same object, not a different object. Rejected ring+centre-dot (collides with the running glyph's silhouette); rejected size-only scaling (too weak in grayscale print). Not a roundel (no bar, no lettering — §2.9 ban untouched). |
| **Interchange bar** | the transfer segment (45° at T0 / vertical at T1) drawn as a **4px heavy stroke**; number · count numerals unchanged | **4px** | §2.8 "one stroke value" (single class only) | The heaviest mark on the map for the highest-connectivity object. Silhouette-unmistakable against every 1.5px mark in both tiers; makes the interchange read as the crossing-point object the concept turns on. Disclosed EPISODE-FLEXIBLE; the user's cycle-1 ask explicitly authorises weight. |
| **Route header / terminus block** | five-line text block at the lane's left end — unchanged | text | — | Distinct class by typography alone. |
| **Live-state glyphs** | filled dot / hollow ring / filled square / hatched square, in labels and legend only — unchanged | unchanged | — | P3/D-D: state is glyph+word, hue on blocked glyph only. |

**Arithmetic note — DECIDED (art-director, 2026-12-01): option C.** An 11px station ring (outer radius
5.5) inside a 16px express outer ring (outer radius 8), both at 1.5px stroke, leaves **1.0px** of air, not the ≥2px
this table asks for. The two constraints cannot both hold inside the 16×16 box. Measured at 1:1 (capture 11), the
express mark reads as one heavier ring rather than two. Options considered: (A) keep 11px/16px, air 1.0px;
(B) station 10px / express 16px, air 1.5px; (C) station 11px / express 18px outer, air 2.0px. C is SHIPPED: at 1.0px
air the two rings merged into one heavier ring at 1:1 and the express silhouette was lost. C preserves the
idle-ring separation (see below).

**Grayscale-print test (the gate):** at 1:1 in pure grayscale, every class must be identifiable from shape
alone: heavy short stroke = interchange; open ring on a line = station; double ring = spawn-capable station;
long thin continuous line = route; thin gapped line = usage arm; text block = route header. No class shares a
silhouette with another at the same size (scrutinised: station ring vs the 8px idle-state ring in labels —
ring is on the lane and 11px; idle glyph is 8px and inline in text). Visual note (capture 16): the idle hollow
ring in a label and the station ring on a lane are both open circles; position separates them in practice, but
the shape-only test is tight. Flagged, not closed.

## 2. Where the grammar renders (single grammar, every surface)

- Canvas stations/bars: `web/src/canvas/nodes.tsx` + a new `StationMark` in `web/src/chrome/Glyphs.tsx`.
- Outline + T2 list: same `StationMark` (the outline is the canvas's reference copy — one grammar, not two).
- Legend entry 1 copy follows the form: "Each circle is an agent; a double circle means it declares spawn
  capability." (The two load-bearing sentences are untouched.)

## 3. Tooltip expansion (richer rollovers — same slice)

Tooltip styling stays inside the ratified rules: substrate bg, rule border, radius 0, no shadow, text-12/11,
ink/ink-2 only. Field coverage is **defensive to missing fields** (tech's addendum #3 may add skills/tools/
description; render only what the payload carries):

| Element | Rows |
|---|---|
| Station | identity (600) · `model X` / `model unset` · `thinking: <v>` · spawn capability yes/no · **[if present]** skills / tools / description · provenance · live-state word |
| Bar | lens off: `I<n> · count` · `used by N agents in M departments` · provenance. Lens on adds: name · kind (D-C preserved — critic cycle-0 fixNow) |
| Lane | pointer-only hover strip, aria-hidden, no new tab stop: `R<n> · <terminus> (<kind>)` · `N stations · M spawn capable` · model-mix line · live line — duplicates drawn content only |

The drawn bar label stays `I<n> · count` (LOCKED). Bar name/kind are gated behind the Infrastructure lens in
the tooltip exactly as on the map, so D-C is preserved with no user authority needed.

**Interaction contract (§3.5 — critic cycle-0 fixNow):** station and bar tooltips use the existing primitive
unchanged — open on hover AND focus, Escape-dismissible, hover-persistent, ≥24×24 hit areas. The lane strip is
deliberately NOT focusable (a new tab stop would change the pinned §3.6 keyboard model) and is aria-hidden:
its entire content is already drawn in the route header block and carried by the outline, so the keyboard/AT
path is the header button + outline and the no-hover-only-content rule holds.

## 4. Label visibility — FIRST-CLASS GOAL of this cycle (owner steering, 2026-12-01)

User report from the live map: "not able to see all agents / labels not rendering." The owner's steering
quoted the label solver omitting **23 of 55 station labels** (`labels_in_list: 23`). That figure is NOT in any
frozen fixture (see 4.1). The goal stands regardless: every agent visible with its label.

**4.1 Measured counts (the art lane's record; `labels_in_list` = stations the solver could not label, list only).**

| Fixture | Tier | Stations | `labels_in_list` at HEAD | `labels_in_list` regenerated (pitch bump) | Labelled share (regenerated) |
|---|---|---:|---:|---:|---:|
| `payload-full.json` (captures 10/11/12/16/24) | T0 | 55 | **7** | **2** | 53 / 55 (96%) |
| `payload-full-t1.json` (captures 22/23) | T1 | 55 | 12 | 12 | 43 / 55 (78%) |
| `payload-synthetic-t1.json` | T1 QA | 6 | 1 | 1 | 5 / 6 |
| `payload-dense.json` | T2 at HEAD → T1 now | 66 | 0 (T2: no geometry) | 39 | 27 / 66 |

**Discrepancy to resolve (orchestrator):** the steering figure **23 of 55** is in no fixture state the art lane can
reach: HEAD measures 7 (T0) and 12 (T1); the regenerated fixtures measure 2 and 12. The orchestrator should name the
payload behind "23" so the before-count is taken against the same source. The after-count, measured live in the
default view, is recorded in `_facts.json` under `labels_default_full` / `labels_default_full_t1`.

**4.2 Default view — SETTLED by user amendment (the operator, 2026-12-01, STATE.md; supersedes the collapsed default
and STRATEGY AC-5).** The map opens with **every drawn route expanded**. A user who sees the collapsed map sees no
agent labels; the expanded default is the first-screen answer to "see all agents". Collapse-all stays available and
persists (`#open=none`). The art lane's canvas and tests follow the amendment; the shell default lives in
`web/src/app/hash-state.ts` (copy/contract owner: art lane, disclosed).

**4.3 Fit and floor.** The initial view is fit-to-content (`AtlasCanvas.fitToContent`). When the drawing fits at
its zoom it is centred. When the 0.5 floor binds (the real tree at a typical viewport), the view anchors top-left so the
route headers stay on screen and pan/zoom reaches the rest. At the floor the labels are about 6px on screen; that is a
known legibility cost of showing the whole map, and the zoom control is the answer, not a smaller floor.

**4.4 Target and remedies.** The target is `labels_in_list = 0` with FULL line-2 model ids (no abbreviation). Label fit
is decided by the layout solver (`src/layout/**`, tech-owned, which re-measures reserve width at the widened geometry).
The canvas draws only what the payload carries (P1). Abbreviation of model ids is NOT part of this cycle. If the solver
cannot reach 0 at the widened pitch, the remedies below are for critic and orchestrator review (not yet decided):
  1. **Placement variants** — the solver already picks above/below; a third variant (label on the lane's opposite
     side per station where arms allow) is a solver request, not a canvas change.
  2. **Abbreviation with full value preserved** — identity abbreviations on the map, full value always in the tooltip
     AND the outline (§3.5 outline-equals-canvas holds). Needs a payload/contract decision. Not in this cycle.
  3. **Two-line label blocks at the wider pitch** — only if the solver's box model supports it.
  Until labels reach 0, list-only stations are drawn as marks without labels, their identity is one hover/focus
  away, and they are fully named in the outline.

## 5. Provenance of this spec

Critic cycle 0 (spec review) returned two fixNows, both folded in: bar name/kind gated behind the
Infrastructure lens (D-C), and the §3.5 interaction contract for the lane strip. Spec text is the art lane's
own work (corrected wholesale 2026-12-01 after three failed partial edits corrupted the file mid-drafting).
Cycle-1 steering (2026-12-01): §4 label-visibility goal; §4.2 default settled by the user amendment; §1 arithmetic
note added at build.
