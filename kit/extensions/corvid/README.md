# corvid — a TUI character extension for Pi

A directory extension for the Pi coding agent's TUI: a hand-drawn pixel-art
character ("odin the wanderer", 50×38), a pixel wordmark, a reserved side-rail
editor with a live agent pad, tool-call chips, and a resource summary. It is
rendering-only — tool behaviour, routing and policies are untouched.

It ships in the kit and loads automatically once `kit/` is copied into your Pi
agent home (`~/.pi/agent/extensions/corvid/`). Start a new session or run
`/reload` to apply.

## What it paints

| Surface | What it does |
| --- | --- |
| **Header** | Replaces the default header with the 50×38 character (half-block pixel art → 19 terminal lines) and the pixel wordmark line under it. |
| **Indicator** | Adds an `odin` static-frame mode to the working indicator (`/motion` switches: `pulse`, `orbit`, `wave`, `shimmer`, `odin`, `none`, `default`). |
| **Rail editor** | Reserves a 20-column gutter with a wrapped editor, a bottom-anchored non-capturing art overlay (never covers Pi's own dialogs) and a padded footer. |
| **Pad agent monitor** | While busy, relocates status (spinner, elapsed, activity, tokens, cost, thinking, subagent detail) into the rail's pad rows, including background-run awareness. |
| **Subagent fleet** | Shows running subagents organised under their manager in up to four pad columns. |
| **Footer** | Installed pi version + resource summary + true session price — the orchestrator's usage plus every spawned subagent's usage (`_meta.json` totals) summed, refreshed cheaply with a short cache. |
| **Tool chips** | Rounded glass-style chip renderers for built-in tools (read/write/edit/bash) plus a neutral fallback so every tool reads consistently. |
| **Resources** | Compact `corvid: odin · N skills · N prompts · N ext` status summary and `/corvid-resources` detail listing. |

## Commands

| Command | Effect |
| --- | --- |
| `/corvid` | Status/info (the character applies automatically on session start). |
| `/corvid-footer` | Toggle the rail (gutter + overlay + padded footer). Off is plain mode: unwrapped editor, stock footer. |
| `/corvid-reload` | Re-read the rail artboard PNG after editing it. |
| `/motion` | Switch the working-indicator sprite mode. |
| `/corvid-resources` | Full resource detail: context files, skills, prompts, extensions. |

## Palette and art

The art is painted from a fixed seven-colour palette at exact palette values,
and the palette (+ white-pixel count) laws are asserted in `odin-art.ts`:
header 9 whites, rail 9 whites, indicator 0 whites. **One** paint input is
overridable — `robe` (default `#662D91`); its shadow is derived from it, so
the pair always moves together. `setOdinThemeColors({ robe })` is the
programmatic override hook.

- Frozen grids live in `odin-art.ts` (the source of record).
- `assets/manual/odin-rail.png` (20×20) is loaded at runtime when present and
  validated against the palette law; an absent or invalid file falls back to a
  placeholder rail. The other frozen artboard PNGs are provenance copies.
- **Optional theme.** The extension pairs with the `glass` theme shipped at
  `kit/themes/glass.json` — set `"theme": "glass"` in `settings.json` for the
  intended look. Other themes still work (paint resolves through theme tokens).

## Optional: pi-subagents widget patch

`patch-pi-subagents-widget.mjs` (see `PI-SUBAGENTS-WIDGET-PATCH.md`) patches the
pi-subagents bundle so the native subagent cards stay out of the way while the
fleet pad is up. It is optional and **must be re-applied after a pi-subagents
update**. Without it the extension works; the native cards simply still render.

## Verify

```bash
node --experimental-strip-types test/harness.ts
```

The harness runs 800+ checks over the frozen grids/palette laws, header and
wordmark, rail layout, pad monitor, fleet layout and edit round-trips. It needs
a Pi install for its `@earendil-works/*` imports (resolved from your agent
home); the deployed-bundle section skips automatically when the optional
pi-subagents patch is not installed.

## Not bundled

The authoring side is excluded to keep this kit runnable and small: the art
exploration assets, the derivation scripts (`odin-derive.mjs`,
`derive-sprite.py`, `gallery-gen.mjs`, `odin-dissolve.mjs`, `vendor-dither.mjs`
and the vendored dither core), the live-TUI repro harness, and the preview
captures. The frozen grids and provenance artboard PNGs are sufficient to run
and re-theme the extension.
