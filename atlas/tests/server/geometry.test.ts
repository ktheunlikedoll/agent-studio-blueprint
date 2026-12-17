// Geometry in serve (S7-tech, stable-position law STRATEGY §4.7). Temp copies only; fixtures are never edited.
// Proves: (1) serve carries the layout tier ladder output, (2) a model/thinking-only edit re-derives but does NOT
// re-layout and the geometry JSON is byte-identical, (3) an H_struct change re-lays out, (4) a layout throw
// degrades to the list payload and never crashes the server.

import { afterAll, describe, expect, it } from "vitest";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deriveTopology } from "../../src/derive/index";
import { layoutTopologyAsync, type LayoutResult } from "../../src/layout/index";
import type { Payload } from "../../src/shared/payload";
import { fixture, get, sleep, startTestServer, tmpCopyOf, treeDigest, type TestServer } from "./helpers";

const cleanup: (() => void)[] = [];
afterAll(() => {
  for (const fn of cleanup) fn();
});

/** Every field that carries geometry: byte-stable under a model-only edit. Live and model fields are excluded by design. */
function geometryJson(p: Payload): string {
  return JSON.stringify({
    geometry: p.geometry,
    arms: p.arms,
    routes: p.routes.map((r) => ({
      id: r.id,
      lane: r.lane,
      header: r.header,
      hops_station: r.hops_station,
      hops_lane: r.hops_lane,
      arms_lane: r.arms_lane,
      stations: r.stations.map((s) => ({ id: s.id, tick: s.tick, label: s.label, list_only: s.list_only, arms_station: s.arms_station })),
    })),
    bars: p.bars.map((b) => ({ id: b.id, segment: b.segment, label: b.label, arms: b.arms })),
  });
}

async function servedTopology(server: TestServer): Promise<{ payload: Payload; etag: string }> {
  const r = await get(server.port, "/api/topology");
  return { payload: JSON.parse(r.body) as Payload, etag: r.headers.etag as string };
}

/** A layout spy that delegates to the real tier ladder and counts calls. */
function countingLayout() {
  const calls: string[] = [];
  const fn = async (topology: Parameters<typeof layoutTopologyAsync>[0]) => {
    calls.push("layout");
    return layoutTopologyAsync(topology);
  };
  return { fn, calls };
}

describe("serve carries geometry from the tier ladder", () => {
  it("config-min (T0): /api/topology has geometry, tier T0, reason null, and equals a direct layout of the same topology", async () => {
    const server = await startTestServer(fixture("config-min"));
    try {
      const { payload } = await servedTopology(server);
      const direct: LayoutResult = await layoutTopologyAsync(deriveTopology(fixture("config-min")).topology);
      expect(direct.tier).toBe("T0");
      expect(payload.meta.tier).toBe("T0");
      expect(payload.meta.tier_reason).toBeNull();
      expect(payload.geometry).not.toBeNull();
      expect(payload.geometry).toEqual(direct.payload.geometry);
      expect(payload.arms).toEqual(direct.payload.arms); // config-min has no shared resources, so no arms
      expect(payload.routes.every((r) => r.empty || r.lane !== null)).toBe(true);
      expect(payload.routes.flatMap((r) => r.stations).every((s) => s.tick !== null)).toBe(true);
    } finally {
      await server.close();
    }
  });

  it("config-full: the tier is whatever the deterministic ladder yields; the outcome is T0 (trunk sharing default, E1)", async () => {
    const server = await startTestServer(fixture("config-full"));
    try {
      const { payload } = await servedTopology(server);
      const direct = await layoutTopologyAsync(deriveTopology(fixture("config-full")).topology);
      expect(payload.meta.tier).toBe(direct.tier);
      expect(payload.meta.tier_reason).toBe(direct.reason);
      // Measured value (tests/layout/e1-measurement.md): T0 honoured, 22/22 station and lane arms routed.
      expect(payload.meta.tier).toBe("T0");
      expect(payload.meta.tier_reason).toBeNull();
      expect(payload.geometry).not.toBeNull();
    } finally {
      await server.close();
    }
  }, 30_000);
});

describe("stable-position law in serve: model-only edits never re-layout", () => {
  it("a model + thinking edit: H_full changes, H_struct and the layout run count do not, geometry JSON is byte-identical", async () => {
    const copy = tmpCopyOf("config-min");
    cleanup.push(() => rmSync(copy.root, { recursive: true, force: true }));
    const layout = countingLayout();
    const server = await startTestServer(copy.home, { layout: layout.fn });
    try {
      const before = (await servedTopology(server)).payload;
      expect(layout.calls.length).toBe(1);
      const geoBefore = geometryJson(before);
      const file = join(copy.home, "agents", "root-one.md");
      const original = readFileSync(file, "utf8");
      writeFileSync(file, original.replace("model: fixture-provider/glm-3-flash", "model: fixture-provider/glm-stable-swap").replace(/^thinking: .*$/m, "thinking: high"));

      await server.refresh();
      const after = (await servedTopology(server)).payload;

      expect(after.meta.hash_full).not.toBe(before.meta.hash_full);
      expect(after.meta.hash_struct).toBe(before.meta.hash_struct);
      expect(layout.calls.length).toBe(1); // no re-layout on a model/thinking-only change
      expect(geometryJson(after)).toBe(geometryJson(before));
      expect(after.routes.flatMap((r) => r.stations).find((s) => s.id === "root-one")?.model).toBe("fixture-provider/glm-stable-swap");
      expect(server.logs.some((l) => l.startsWith("payload updated: H_struct same"))).toBe(true);
    } finally {
      await server.close();
    }
  });

  it("the same model-only edit through the real watcher: geometry byte-identical, no layout run", async () => {
    const copy = tmpCopyOf("config-min");
    cleanup.push(() => rmSync(copy.root, { recursive: true, force: true }));
    const layout = countingLayout();
    const server = await startTestServer(copy.home, { layout: layout.fn, watch: true, debounceMs: 100 });
    try {
      const before = (await servedTopology(server)).payload;
      const etagBefore = server.state.current.etag;
      const file = join(copy.home, "agents", "root-one.md");
      const original = readFileSync(file, "utf8");
      writeFileSync(file, original.replace("model: fixture-provider/glm-3-flash", "model: fixture-provider/glm-watch-swap"));

      let after: Payload | null = null;
      for (let i = 0; i < 80 && after === null; i++) {
        const r = await get(server.port, "/api/topology", { "If-None-Match": etagBefore });
        if (r.status === 200) after = JSON.parse(r.body) as Payload;
        else await sleep(50);
      }
      expect(after).not.toBeNull();
      expect(after!.meta.hash_struct).toBe(before.meta.hash_struct);
      expect(layout.calls.length).toBe(1);
      expect(geometryJson(after!)).toBe(geometryJson(before));
    } finally {
      await server.close();
    }
  }, 20_000);

  it("an H_struct change (a new agent) re-lays out; the served geometry equals a fresh layout of the new topology", async () => {
    const copy = tmpCopyOf("config-min");
    cleanup.push(() => rmSync(copy.root, { recursive: true, force: true }));
    const layout = countingLayout();
    const server = await startTestServer(copy.home, { layout: layout.fn });
    try {
      expect(layout.calls.length).toBe(1);
      const hStructBefore = server.state.current.payload.meta.hash_struct;
      writeFileSync(
        join(copy.home, "agents", "root-two.md"),
        "---\nname: root-two\ndescription: Synthetic added root agent.\nmodel: fixture-provider/glm-3-flash\nthinking: low\ntools: read\n---\n\nBody.\n",
      );
      await server.refresh();
      const served = (await servedTopology(server)).payload;
      const fresh = await layoutTopologyAsync(deriveTopology(copy.home).topology);

      expect(layout.calls.length).toBe(2);
      expect(served.meta.hash_struct).not.toBe(hStructBefore);
      expect(served.meta.tier).toBe(fresh.tier);
      expect(served.meta.tier_reason).toBe(fresh.reason);
      expect(served.geometry).toEqual(fresh.payload.geometry);
      expect(served.routes.flatMap((r) => r.stations).map((s) => s.id)).toContain("root-two");
    } finally {
      await server.close();
    }
  });

  it("a failing layout degrades to the list payload (T2, layout-error) and the server keeps serving", async () => {
    const server = await startTestServer(fixture("config-min"), {
      layout: async () => {
        throw new Error("synthetic layout failure");
      },
    });
    try {
      const r = await get(server.port, "/api/topology");
      expect(r.status).toBe(200);
      const payload = JSON.parse(r.body) as Payload;
      expect(payload.meta.tier).toBe("T2");
      expect(payload.meta.tier_reason).toBe("layout-error");
      expect(payload.geometry).toBeNull();
      expect(payload.routes.length).toBeGreaterThan(0);
      expect(server.logs.some((l) => l.startsWith("layout failed (synthetic layout failure)"))).toBe(true);
    } finally {
      await server.close();
    }
  });

  it("serving with layout never writes to the config home", async () => {
    const copy = tmpCopyOf("config-min");
    cleanup.push(() => rmSync(copy.root, { recursive: true, force: true }));
    const before = treeDigest(copy.home);
    const server = await startTestServer(copy.home);
    try {
      expect((await get(server.port, "/api/topology")).status).toBe(200);
    } finally {
      await server.close();
    }
    expect(treeDigest(copy.home)).toBe(before);
  });
});
