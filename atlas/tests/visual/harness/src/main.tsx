/*
 * Visual harness (tests/visual, art-owned). Mounts the REAL chrome and the REAL canvas on fixture payloads.
 * Harness-only: nothing here is shipped, and the shell (web/src/app/**, tech-owned) does not use it.
 *
 * Query parameters (all optional):
 *   payload=sample|full|full-t1|dense|broken|synthetic-t1   default sample (synthetic chrome fixture, T2)
 *   view=map|list                 default map (MapFrame: header, legend, canvas slot, footers)
 *   open=R1,R3                    routes expanded on load (map view). DEFAULT (no key) = every drawn route expanded
 *                                 (live-feedback cycle 1, user amendment). open=none = collapsed.
 *   chrome=open|closed            chrome shell (header + footer) EXPANDED on load when `chrome=open`.
 *                                 DEFAULT (no key, or any other value) = COLLAPSED, matching
 *                                 web/src/app/hash-state.ts (STRATEGY §8.2, 2026-12-17). The harness mirrors the
 *                                 hash key by hand: only `chrome=open` opens, exactly as only `chrome=open` is ever
 *                                 serialised. Both states are reachable by URL, which is how capture.py shoots them.
 *   lens=on|off                   Infrastructure lens, default off
 *   live=absent|present|error|snapshot   live block (sample uses its own variants)
 *   counts=fixture|zero|all       omission counts: as fixture, all 0, or all 1
 *   states=on                     HARNESS-ONLY glyph QA: a synthetic states map over the canvas payload
 *                                 (running / idle / blocked / unknown). Real payloads have empty states (D-A).
 */
import { createRoot } from "react-dom/client";
import { useState } from "react";
import sample from "../../fixtures/sample-payload.json";
import full from "../../fixtures/payload-full.json";
import fullT1 from "../../fixtures/payload-full-t1.json";
import dense from "../../fixtures/payload-dense.json";
import broken from "../../fixtures/payload-broken.json";
import syntheticT1 from "../../fixtures/payload-synthetic-t1.json";
import { MapFrame, T2List, type ChromePayload, type PayloadLive, type PayloadOmissions, type StationState, type Tier } from "../../../../web/src/chrome";
import { AtlasCanvas, NoDrawing } from "../../../../web/src/canvas";

const params = new URLSearchParams(window.location.search);
const view = params.get("view") === "list" ? "list" : "map";
const liveParam = params.get("live");
const countsParam = params.get("counts") ?? "fixture";
const lensStart = params.get("lens") === "on";
// Mirrors hash-state.ts parseHash: `chrome` is true ONLY for the exact value `open`. Absent, `closed`, empty and
// anything unknown stay collapsed — the default.
const chromeStart = params.get("chrome") === "open";
const statesOn = params.get("states") === "on";
const openParam = params.get("open");
const payloadName = params.get("payload") ?? "sample";

type Fixture = ChromePayload & { live_variants?: Record<string, PayloadLive> };
const FIXTURES: Record<string, Fixture> = {
  sample: sample as unknown as Fixture,
  full: full as unknown as Fixture,
  "full-t1": fullT1 as unknown as Fixture,
  dense: dense as unknown as Fixture,
  broken: broken as unknown as Fixture,
  "synthetic-t1": syntheticT1 as unknown as Fixture,
};
const base: Fixture = FIXTURES[payloadName] ?? FIXTURES.sample;

function liveFor(name: string | null): PayloadLive {
  if (base.live_variants && name && base.live_variants[name]) return base.live_variants[name];
  if (name === "snapshot") return { status: "snapshot", at: "2026-11-30T08:59:58Z", states: {}, unmatched: 0 };
  if (name === "absent" || name === "error") return { status: name, at: null, states: {}, unmatched: 0 };
  if (name === "present") return { status: "present", at: null, states: {}, unmatched: 0 };
  return base.live;
}

function buildPayload(): ChromePayload {
  let live = liveFor(liveParam);
  if (statesOn) live = { ...live, status: "present", states: {} };
  let omissions: PayloadOmissions = base.omissions;
  if (countsParam === "zero") {
    omissions = Object.fromEntries(
      Object.entries(base.omissions).map(([k, v]) => [k, typeof v === "boolean" ? v : 0]),
    ) as unknown as PayloadOmissions;
  } else if (countsParam === "all") {
    omissions = Object.fromEntries(
      Object.entries(base.omissions).map(([k, v]) => [k, typeof v === "boolean" ? v : 1]),
    ) as unknown as PayloadOmissions;
  }
  return { ...base, live, omissions };
}

/** Synthetic glyph-QA states: four of every five stations get a state; the rest stay absent (= unknown). */
function syntheticStates(p: ChromePayload): Record<string, StationState> {
  const order: StationState[] = ["running", "idle", "blocked", "idle", "unknown"];
  const out: Record<string, StationState> = {};
  let i = 0;
  for (const r of [...p.routes].sort((a, b) => a.order - b.order)) {
    for (const s of r.stations) {
      const st = order[i % order.length];
      if (st !== "unknown") out[s.id] = st;
      i++;
    }
  }
  return out;
}

function Harness() {
  const data = buildPayload();
  const [lensOn, setLensOn] = useState(lensStart);
  const [chromeOpen, setChromeOpen] = useState(chromeStart);
  const [expanded, setExpanded] = useState<string[]>(() => {
    // Mirrors web/src/app/hash-state.ts: no `open` key = every drawn route; `open=none` = collapsed.
    if (openParam === null) return data.routes.filter((r) => !r.empty && r.lane !== null && r.header !== null).map((r) => r.id);
    return openParam === "none" ? [] : openParam.split(",").filter(Boolean);
  });
  const toggleLens = () => setLensOn((v) => !v);
  const toggleChrome = () => setChromeOpen((v) => !v);
  const toggleRoute = (id: string) => setExpanded((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const routeIds = data.routes.filter((r) => !r.empty && r.stations.length > 0).map((r) => r.id);
  const expandAll = () => setExpanded(routeIds);
  const collapseAll = () => setExpanded([]);

  if (view === "list") {
    return <T2List payload={data} lensOn={lensOn} onToggleLens={toggleLens} chromeOpen={chromeOpen} onToggleChrome={toggleChrome} />;
  }

  // The sample is the G5 chrome fixture (T2, no geometry). Its map view keeps the G5 harness label (T0), which the
  // text test pins. Every other payload is labelled with its own tier, and its own reason when degraded.
  const isSample = payloadName === "sample";
  const mapTier: Tier = isSample ? "T0" : data.meta.tier;
  const mapReason = mapTier === "T0" ? null : data.meta.tier_reason;

  return (
    <MapFrame
      payload={data}
      tier={mapTier}
      tierReason={mapReason}
      lensOn={lensOn}
      onToggleLens={toggleLens}
      onExpandAll={expandAll}
      onCollapseAll={collapseAll}
      chromeOpen={chromeOpen}
      onToggleChrome={toggleChrome}
      canvas={
        data.geometry ? (
          <AtlasCanvas
            payload={data}
            expandedRoutes={expanded}
            onToggleRoute={toggleRoute}
            lensOn={lensOn}
            chromeOpen={chromeOpen}
            statesOverride={statesOn ? syntheticStates(data) : undefined}
          />
        ) : (
          <NoDrawing />
        )
      }
    />
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<Harness />);
}
