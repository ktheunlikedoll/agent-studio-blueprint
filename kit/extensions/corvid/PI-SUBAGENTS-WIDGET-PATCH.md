# corvid local patch — pi-subagents async widget FULL suppression

**Date:** 2026-12-15 (v2 same day) · **pi-subagents version at patch time:** 0.90.0 · **Status:** applied (v2)

**2026-12-21 — pi-subagents 0.91.0 update (re-anchored + automated re-apply):**
the 0.91.0 bundle changed three signatures, so the 0.90.0 anchors missed and the
update silently reverted the patch (async card + fleet hint reappeared —
observed live). Fixed:
- anchors updated to the 0.91.0 shapes: `renderWidget(ctx, jobs, initiallyCollapsed = false, layout = "adaptive", fleetCommand = false)`,
  `widgetJobTree(jobs, now, owners, sessionCwd)`,
  `buildSingleLineWidgetLines(jobs, theme, width, frame, elapsedSuffix = "", projectionFor = workflowWidgetProjectionLookup())`
  (the three fleet-status guards matched unchanged); applied to `chunk-3X4GNRN5.js`.
- **Wire the patcher into your post-update hook** (after the glass patch, non-fatal) —
  it then re-applies automatically and the "REQUIRED after every update" step is no
  longer a human-only chore.
- **corvid session_start warns** (`ctx.ui.notify`, warning) when the installed
  bundle no longer carries `__CORVID_PAD_MONITOR` (pi-subagents moved: set
  `PI_SUBAGENTS_DIR` if not at the default path).

## Why

the operator's live evidence (screenshot 2026-12-15, `~/Pictures/Screenshots/Screenshot_20261215_095211.png`):
while an ASYNC BACKGROUND subagent runs, pi-subagents renders its live status
card in the chat area (the `subagent-async` **widget** — title
`async subagent · background`, the `⠸ reviser [fresh] · running (model ·
thinking) · N turns · N tool uses · ctx …` line, `task: …`, `⎿ active now`,
`Press ctrl+o for live detail`, the `output: …` path) while the corvid odin
pad monitor sat BLANK — the pad's busy gate was host-busy, and with a
background subagent the host is idle.

Two-part fix:

1. **Pad monitor lights up during background runs** — corvid tracks async runs
   itself (pi-subagents' process event bus `subagent:async-started` /
   `subagent:async-complete` / `subagent:process-terminal` + a 1s-throttled
   `status.json` refresh) and renders whenever the host is busy OR background
   runs exist. That part lives entirely in `~/.pi/agent/extensions/corvid.ts`.
2. **The native card's normal spot is the pad** — while the pad monitor is
   showing, the redundant live widget card is suppressed. pi-subagents 0.90.0
   has no config flag scoped to this (only static `asyncWidget: false`, which
   kills the widget unconditionally — including the finished-run rows — and
   has no corvid gating) and no renderer hook, so a **minimal documented local
   patch** is the clean path (explicitly sanctioned: pi-subagents is our own
   engine's dependency).

## v2 (same day, the operator's live follow-up reports)

The v1 patch (running/queued jobs filtered out of the `subagent-async` widget
only) proved too narrow. Two live issues:

- **Completion jump-back:** when a run COMPLETED, the finished job passed the
  v1 filter, so the widget RE-MOUNTED above the prompt box (the widget slot),
  showed the completed card for the ~10s pi-subagents retains finished jobs,
  then disappeared. the operator: no jump-back, period.
- **The hint line never was the async widget:** the
  `↓ 10.2k window · 18.0k spent · ↓/← to inspect` line is the
  `subagent-fleet-status` widget's inactive one-line summary — a SECOND
  widget (`FLEET_STATUS_WIDGET_KEY`, `SubagentFleetStatus`, its own 500ms
  `setInterval` poller) the v1 patch never touched. Its ↓/← handler opens the
  fleet session picker, which rendered starting at column 0 UNDER the corvid
  rail overlay's 20 columns — cut off, unusable.

## What exactly is patched (v2)

One file, located by content (never by chunk name — chunk names change
between releases):

```
~/.pi/agent/npm/node_modules/pi-subagents/bundle/chunk-*.js   (the one defining renderWidget())
```

pi-subagents' `package.json` → `pi.extensions` points at `./bundle/index.js`,
so the **bundle is what pi actually executes**; the `src/` tree is reference
source and is deliberately left untouched.

### A. The `subagent-async` widget — full suppression

The inserted helper:

```js
function __corvidSuppressLiveJobs(jobs) {
  if (globalThis.__CORVID_PAD_MONITOR !== true || !Array.isArray(jobs)) return jobs;
  return [];
}
```

(v1 filtered only `running`/`queued`; v2 drops ALL jobs.) Each of the three
render-entry points begins with `jobs = __corvidSuppressLiveJobs(jobs);`:

| Site | Path (0.90.0 source) | Why |
| --- | --- | --- |
| `renderWidget()` | `src/tui/render.js` | mount/update/unmount path; with every job suppressed the widget unmounts (`setWidget(WIDGET_KEY, undefined)`) and STAYS unmounted — the poller (`rerenderWidget`, fires on every async-job state change) re-enters `renderWidget` and re-hits the empty unmount path |
| `widgetJobTree()` | same | the mounted widget component's own animation re-renders bypass `renderWidget` and draw from the captured `jobs` — the tree builder is the shared choke point |
| `buildSingleLineWidgetLines()` | same | the collapsed one-line variant also bypasses `widgetJobTree` |

### B. The `subagent-fleet-status` widget — gated out entirely

Three guards inside `SubagentFleetStatus`, each
`if (globalThis.__CORVID_PAD_MONITOR === true) …`:

| Site | Path (0.90.0 source) | Why |
| --- | --- | --- |
| `refresh()` | `src/tui/fleet-status.js` | the 500ms poller: clears the widget and never (re)registers it — the poller re-mount is defeated at the source |
| `render()` | same | the registered widget's render closure returns zero lines even in the window between the marker turning on and the next refresh tick (kills the `↓/← to inspect` hint line) |
| `handleKey()` | same | the ↓/← activation: with the marker on, the fleet session picker is unreachable |

**ACCEPTED LOSS (2026-12-15):** the ↓/← session picker is gone while the pad
monitor shows. Its information lives in the pad monitor (agent · model ·
task · completion flash), ctrl+o live detail, and the chat result card on
completion. The picker was NOT relocated — it rendered at column 0 under the
rail overlay's 20 columns, i.e. cut off by the rail art, so it was unusable
in rail mode anyway.

**Result delivery is untouched:** completed results still reach chat through
pi-subagents' own result delivery. The completion OUTCOME surfaces on the pad
as a brief flash line (corvid's `CompletionFlashMonitorState`):
`✓ minion — done · 4 turns · 44k ctx` for ~4s, then clean glass. No
jump-back anywhere.

- **Marker false/absent** (corvid off, plain mode, rail disabled, monitor
  idle) → upstream behavior, byte-for-byte — BOTH widgets render as upstream.

## Re-applying (REQUIRED after every pi-subagents install/update)

Any `pi upgrade`, `npm update pi-subagents`, or fresh install overwrites the
bundle and silently re-enables the widgets. After every update run:

```sh
node ~/.pi/agent/extensions/corvid/patch-pi-subagents-widget.mjs
```

The script is **idempotent AND versioned**: a v2-patched file is a no-op; a
v1-patched file (running/queued-only filter, no fleet guards) is upgraded in
place; an unpatched file gets the full v2 patch. It locates the renderWidget
chunk by content, verifies each anchor matches exactly once, and **fails
loudly** if upstream changed shape (then update the anchor arrays in the
script against the new bundle). Set `PI_SUBAGENTS_DIR=<path>` if pi-subagents
is installed somewhere other than
`~/.pi/agent/npm/node_modules/pi-subagents`.

Verify:

```sh
grep -lc __CORVID_PAD_MONITOR ~/.pi/agent/npm/node_modules/pi-subagents/bundle/chunk-*.js
# one chunk lists; inside it:
grep -c __CORVID_PAD_MONITOR      <chunk>   # expect 5 (helper comment + guard + 3 fleet guards)
grep -c __corvidSuppressLiveJobs  <chunk>   # expect 4 (definition + 3 call sites)
grep -c "corvid patch v2"         <chunk>   # expect 1 (the version marker)
node --check                      <chunk>   # syntax OK
```

## Removing

Reinstall pi-subagents (`npm update pi-subagents` in
`~/.pi/agent/npm/node_modules` re-fetches the package), or hand-revert the
three `jobs = __corvidSuppressLiveJobs(jobs);` lines, the helper block, and
the three fleet guards. Corvid behaves fine without the patch — the pad still
lights up; only the duplicate live card in chat remains (upstream behavior).
