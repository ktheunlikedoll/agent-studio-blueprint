#!/usr/bin/env node
/**
 * corvid local patch v2 — pi-subagents async widget FULL suppression
 * (the FIX 2 "native card's normal spot" companion to the corvid pad monitor)
 *
 * WHAT: pi-subagents renders live async (background) subagent status through
 *   TWO widgets in the main window:
 *
 *     1. the `subagent-async` WIDGET (WIDGET_KEY) — the chat-entry status
 *        card (running card, and the finished card it keeps ~10s after a
 *        run completes);
 *     2. the `subagent-fleet-status` WIDGET (FLEET_STATUS_WIDGET_KEY) — the
 *        one-line fleet summary with the "↓/← to inspect" hint (the line
 *        the operator still saw live after the v1 patch: "10.2k window · 18.0k
 *        spent · ↓/← to inspect"), whose ↓/← handler opens the fleet
 *        session picker.
 *
 *   While corvid's pad monitor is showing, BOTH are redundant — the pad
 *   shows agent / model / task / outcome — and the v1 patch (running+queued
 *   jobs filtered out of widget #1 only) proved too narrow: finished jobs
 *   still re-mounted the card above the prompt box for a few seconds (the
 *   completion JUMP-BACK), and widget #2 never was touched.
 *
 * HOW: while corvid's pad monitor is showing it sets
 *   globalThis.__CORVID_PAD_MONITOR = true (same process). This patch:
 *
 *   A. makes __corvidSuppressLiveJobs drop ALL jobs (v1 dropped only
 *      running/queued) at the three subagent-async render-entry points:
 *
 *       1. renderWidget()                 — mount/update/unmount path; with
 *                                           every job suppressed the widget
 *                                           unmounts (setWidget(key, undefined))
 *                                           and STAYS unmounted: the poller
 *                                           (rerenderWidget) re-enters
 *                                           renderWidget on every state
 *                                           change and re-hits the empty
 *                                           unmount path.
 *       2. widgetJobTree()                — the mounted component's own
 *                                           animation re-renders (they bypass
 *                                           renderWidget and draw from the
 *                                           captured jobs).
 *       3. buildSingleLineWidgetLines()   — the collapsed one-line variant,
 *                                           which also bypasses widgetJobTree.
 *
 *   B. gates the fleet-status widget out entirely (three insertion points in
 *      SubagentFleetStatus):
 *
 *       4. refresh()                      — the 500ms poller: with the marker
 *                                           on it clears the widget and never
 *                                           (re)registers it — the poller
 *                                           re-mount is defeated at the source.
 *       5. render()                       — the registered widget's own render
 *                                           closure: returns zero lines even in
 *                                           the window between the marker turning
 *                                           on and the next refresh tick.
 *       6. handleKey()                    — the ↓/← activation: with the marker
 *                                           on the fleet session picker is
 *                                           unreachable (ACCEPTED LOSS — the
 *                                           info lives in the pad monitor,
 *                                           ctrl+o live detail, and the chat
 *                                           result card; the picker also rendered
 *                                           under the corvid rail art, so it was
 *                                           unusable there anyway).
 *
 *   Completed results still reach chat through pi-subagents' own result
 *   delivery (untouched); the completion OUTCOME surfaces on the pad as a
 *   brief flash line instead of the old widget jump-back. Marker false/absent
 *   = upstream behavior, byte-for-byte.
 *
 * WHERE: the BUNDLE chunk that pi actually executes. pi-subagents'
 *   package.json "pi.extensions" points at ./bundle/index.js — the src/ tree
 *   is reference source only, so the patch targets the bundle chunk that
 *   defines renderWidget() (chunk name may change between releases; the
 *   script locates it by content, never by name).
 *
 * RE-APPLY (after every pi-subagents install/update — `pi upgrade`, npm
 *   update, or a corvid-reload that pulls a fresh copy):
 *
 *     node ~/.pi/agent/extensions/corvid/patch-pi-subagents-widget.mjs
 *
 *   The script is IDEMPOTENT and VERSIONED: a v2-patched file is a no-op; a
 *   v1-patched file (running/queued-only filter, no fleet guards) is
 *   UPGRADED in place; an unpatched file gets the full v2 patch. It fails
 *   loudly if an anchor is missing (upstream changed shape — update the
 *   anchors below against the new bundle). Verify with:
 *
 *     grep -c __CORVID_PAD_MONITOR \
 *       ~/.pi/agent/npm/node_modules/pi-subagents/bundle/chunk-*.js
 *
 *   (expect 5 matches in one chunk: the helper's comment + its guard + the
 *   three fleet guards; `grep -c __corvidSuppressLiveJobs` — expect 4:
 *   definition + 3 call sites). Customize the pi-subagents location with
 *   PI_SUBAGENTS_DIR=<path> when it is installed elsewhere.
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const MARKER = "__CORVID_PAD_MONITOR";
/** v2 identity — presence in a chunk means the full-suppression patch (with
 * the fleet guards) is already applied; the upgrade path below detects its
 * absence and lifts an old v1 patch in place. */
const V2_MARK = "corvid patch v2 — full suppression (async card + fleet widget)";

const HELPER_V2 = `// === corvid local patch (pad-monitor native-card suppression) — DO NOT LOSE ON UPDATE ===
// Applied by ~/.pi/agent/extensions/corvid/patch-pi-subagents-widget.mjs
// (see corvid/PI-SUBAGENTS-WIDGET-PATCH.md). ${V2_MARK}
// While corvid's pad monitor is showing (globalThis.${MARKER} === true), ALL
// async jobs are dropped from the subagent-async widget — running, queued AND
// finished (the v1 running/queued-only filter let the finished card re-mount
// above the prompt box for a few seconds: the completion jump-back). The
// fleet-status widget ("↓/← to inspect" hint line + session picker) is gated
// out separately by the SubagentFleetStatus guards this script installs.
// Completed results still reach chat through result delivery (untouched); the
// outcome surfaces on the corvid pad as a brief completion flash. Marker
// false/absent = upstream behavior, byte-for-byte.
function __corvidSuppressLiveJobs(jobs) {
  if (globalThis.${MARKER} !== true || !Array.isArray(jobs)) return jobs;
  return [];
}
`;

const HELPER_V1 = `// === corvid local patch (pad-monitor native-card suppression) — DO NOT LOSE ON UPDATE ===
// Applied by ~/.pi/agent/extensions/corvid/patch-pi-subagents-widget.mjs
// (see corvid/PI-SUBAGENTS-WIDGET-PATCH.md). While corvid's pad monitor is
// showing (globalThis.${MARKER} === true), RUNNING/QUEUED async jobs are
// filtered out of the subagent-async widget: the live card is suppressed
// into the pad; FINISHED jobs still render and completed results still reach
// chat through result delivery (untouched). Marker false/absent = upstream
// behavior, byte-for-byte.
function __corvidSuppressLiveJobs(jobs) {
  if (globalThis.${MARKER} !== true || !Array.isArray(jobs)) return jobs;
  return jobs.filter((job) => job && job.status !== "running" && job.status !== "queued");
}
`;

/** [anchor, replacement] pairs — each must match EXACTLY ONCE per chunk.
 * The replacement is the anchor with the filter line inserted after the
 * function's opening brace. */
const FILTER = "  jobs = __corvidSuppressLiveJobs(jobs);\n";
const ASYNC_ANCHORS = [
	{
		name: "renderWidget (mount/update/unmount path)",
		anchor: 'function renderWidget(ctx, jobs, initiallyCollapsed = false, layout = "adaptive", fleetCommand = false) {\n',
		replacement: 'function renderWidget(ctx, jobs, initiallyCollapsed = false, layout = "adaptive", fleetCommand = false) {\n' + FILTER,
	},
	{
		name: "widgetJobTree (mounted component animation re-renders)",
		anchor: "function widgetJobTree(jobs, now, owners, sessionCwd) {\n",
		replacement: "function widgetJobTree(jobs, now, owners, sessionCwd) {\n" + FILTER,
	},
	{
		name: "buildSingleLineWidgetLines (collapsed one-line variant)",
		anchor: 'function buildSingleLineWidgetLines(jobs, theme, width, frame, elapsedSuffix = "", projectionFor = workflowWidgetProjectionLookup()) {\n',
		replacement: 'function buildSingleLineWidgetLines(jobs, theme, width, frame, elapsedSuffix = "", projectionFor = workflowWidgetProjectionLookup()) {\n' + FILTER,
	},
];

const FLEET_GUARD_REFRESH =
	`    if (this.state.widgetsSuspended) {\n      this.clearWidget();\n      return;\n    }\n`;
const FLEET_GUARD_REFRESH_PATCHED =
	FLEET_GUARD_REFRESH +
	`    if (globalThis.${MARKER} === true) {\n      this.clearWidget();\n      return;\n    }\n`;
const FLEET_GUARD_HANDLEKEY = `  handleKey(data) {\n    if (this.state.widgetsSuspended) return void 0;\n`;
const FLEET_GUARD_HANDLEKEY_PATCHED =
	FLEET_GUARD_HANDLEKEY + `    if (globalThis.${MARKER} === true) return void 0;\n`;
const FLEET_GUARD_RENDER =
	`  render(width, theme) {\n    if (!this.hasInlineSurface() || this.state.widgetsSuspended || this.inspectorOpen || this.state.fleetInspectorOpen) {\n`;
const FLEET_GUARD_RENDER_PATCHED =
	`  render(width, theme) {\n` +
	`    if (globalThis.${MARKER} === true) {\n      this.clearWorkflowCoverage();\n      return [];\n    }\n` +
	`    if (!this.hasInlineSurface() || this.state.widgetsSuspended || this.inspectorOpen || this.state.fleetInspectorOpen) {\n`;

/** The SubagentFleetStatus guards — same chunk as renderWidget (fleet-status
 * is bundled alongside the async renderer). Each must match EXACTLY ONCE. */
const FLEET_ANCHORS = [
	{
		name: "SubagentFleetStatus.refresh (the 500ms poller — clear + never re-register)",
		anchor: FLEET_GUARD_REFRESH,
		replacement: FLEET_GUARD_REFRESH_PATCHED,
	},
	{
		name: "SubagentFleetStatus.handleKey (the ↓/← session-picker activation)",
		anchor: FLEET_GUARD_HANDLEKEY,
		replacement: FLEET_GUARD_HANDLEKEY_PATCHED,
	},
	{
		name: "SubagentFleetStatus.render (the registered widget's render closure)",
		anchor: FLEET_GUARD_RENDER,
		replacement: FLEET_GUARD_RENDER_PATCHED,
	},
];

const root = process.env.PI_SUBAGENTS_DIR?.trim() || join(homedir(), ".pi/agent/npm/node_modules/pi-subagents");
const bundleDir = join(root, "bundle");

let files;
try {
	files = readdirSync(bundleDir).filter((f) => f.endsWith(".js"));
} catch (error) {
	console.error(`patch-pi-subagents-widget: cannot read ${bundleDir}: ${error?.message ?? error}`);
	console.error("Set PI_SUBAGENTS_DIR if pi-subagents lives elsewhere.");
	process.exit(1);
}

const targets = [];
for (const file of files) {
	const path = join(bundleDir, file);
	const content = readFileSync(path, "utf8");
	if (content.includes("function renderWidget(")) targets.push({ path, content });
}

if (targets.length === 0) {
	console.error(`patch-pi-subagents-widget: no bundle chunk defines renderWidget() in ${bundleDir}`);
	console.error("pi-subagents changed shape — locate the widget renderer and update this script's anchors.");
	process.exit(1);
}
if (targets.length > 1) {
	console.error(`patch-pi-subagents-widget: renderWidget() found in ${targets.length} chunks; expected one. Aborting.`);
	process.exit(1);
}

const { path, content } = targets[0];

const countOccurrences = (haystack, needle) => haystack.split(needle).length - 1;

/** Apply [anchor, replacement] pairs, failing loudly unless each matches exactly once. */
const applyAnchors = (text, anchors) => {
	let out = text;
	for (const { name, anchor, replacement } of anchors) {
		const count = countOccurrences(out, anchor);
		if (count !== 1) {
			console.error(`patch-pi-subagents-widget: anchor for ${name} matched ${count} times (expected 1) in ${path}.`);
			console.error("Upstream changed shape — update the ANCHORS in patch-pi-subagents-widget.mjs against the new bundle.");
			process.exit(1);
		}
		out = out.replace(anchor, replacement);
	}
	return out;
};

if (content.includes(V2_MARK)) {
	console.log(`patch-pi-subagents-widget: ${path} is already patched (v2 marker present) — nothing to do.`);
	process.exit(0);
}

let patched = content;
let upgradedFromV1 = false;

if (content.includes(MARKER)) {
	// v1 patch present: lift it to v2 in place — swap the helper (the
	// running/queued-only filter becomes full suppression) and add the fleet
	// guards. The three async filter call sites stay as they are.
	const v1Count = countOccurrences(patched, HELPER_V1);
	if (v1Count !== 1) {
		console.error(`patch-pi-subagents-widget: v1 helper block matched ${v1Count} times (expected 1) in ${path}.`);
		console.error("The v1 patch text drifted — reinstall pi-subagents (fresh bundle) and re-run this script.");
		process.exit(1);
	}
	patched = patched.replace(HELPER_V1, HELPER_V2);
	upgradedFromV1 = true;
} else {
	// fresh apply: helper immediately before renderWidget (its first consumer)
	const renderAnchor = ASYNC_ANCHORS[0].anchor;
	patched = applyAnchors(patched, ASYNC_ANCHORS);
	patched = patched.replace(renderAnchor, `${HELPER_V2}${renderAnchor}`);
}

// the fleet guards apply on BOTH paths (fresh + upgrade)
patched = applyAnchors(patched, FLEET_ANCHORS);

writeFileSync(path, patched);
console.log(`patch-pi-subagents-widget: ${upgradedFromV1 ? "upgraded v1 → v2 in" : "patched (v2)"} ${path}`);
if (!upgradedFromV1) console.log("  - __corvidSuppressLiveJobs helper inserted before renderWidget");
for (const { name } of ASYNC_ANCHORS) console.log(`  - ${upgradedFromV1 ? "already filtered" : "live-job filter active"} in ${name}`);
for (const { name } of FLEET_ANCHORS) console.log(`  - fleet guard active in ${name}`);
console.log(`  - gated on globalThis.${MARKER} === true (set by the corvid pad monitor)`);
console.log("  - re-apply after every pi-subagents update: node ~/.pi/agent/extensions/corvid/patch-pi-subagents-widget.mjs");
