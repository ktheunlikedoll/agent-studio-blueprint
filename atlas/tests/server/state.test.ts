// PayloadState (S7-tech): live applied around cached geometry, the composite ETag, and the refresh contract.
// Fixtures and temp copies only.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { layoutTopologyAsync, type LayoutResult } from "../../src/layout/index";
import { PayloadState } from "../../src/server/state";
import { absentLive, type PayloadLive } from "../../src/shared/payload";
import { fixture, tmpCopyOf } from "./helpers";

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

const PRESENT: PayloadLive = {
  status: "present",
  at: "2026-12-01T00:00:00.000Z",
  states: {},
  unmatched: 0,
  sessions: [{ id: "w1:p1", project: "alpha-app", state: "running", label: "sessions" }],
};

/** Layout spy: delegates to the real ladder and counts runs. */
function counting() {
  let calls = 0;
  return {
    fn: (topology: Parameters<typeof layoutTopologyAsync>[0]): Promise<LayoutResult> => {
      calls += 1;
      return layoutTopologyAsync(topology);
    },
    count: () => calls,
  };
}

describe("setLive: live is applied at build time, layout is never re-run", () => {
  it("a live change rebuilds the snapshot with the same geometry and the same generated_at; no layout run", async () => {
    const layout = counting();
    const state = new PayloadState(fixture("config-min"), { layout: layout.fn, now: () => new Date("2026-01-01T00:00:00.000Z") });
    await state.init();
    expect(layout.count()).toBe(1);
    const before = state.current;
    const etagBefore = before.etag;

    expect(state.setLive(PRESENT)).toBe(true);
    const after = state.current;
    expect(layout.count()).toBe(1);
    expect(after.payload.live.status).toBe("present");
    expect(after.payload.live.sessions).toEqual(PRESENT.sessions);
    expect(after.payload.meta.generated_at).toBe(before.payload.meta.generated_at);
    expect(after.payload.geometry).toEqual(before.payload.geometry);
    expect(after.payload.meta.hash_full).toBe(before.payload.meta.hash_full);
    expect(after.etag).not.toBe(etagBefore);
  });

  it("the same live block twice is not a change (no new validator, no churn)", async () => {
    const state = new PayloadState(fixture("config-min"), {});
    await state.init();
    expect(state.setLive(PRESENT)).toBe(true);
    const etag = state.current.etag;
    expect(state.setLive({ ...PRESENT, sessions: [...(PRESENT.sessions ?? [])] })).toBe(false);
    expect(state.current.etag).toBe(etag);
  });

  it("an observation with the same content but a later time is a no-op: `at` keeps the time of the change", async () => {
    const state = new PayloadState(fixture("config-min"), {});
    await state.init();
    expect(state.setLive(PRESENT)).toBe(true);
    const etag = state.current.etag;
    expect(state.setLive({ ...PRESENT, at: "2026-12-01T00:00:09.000Z" })).toBe(false);
    expect(state.current.payload.live.at).toBe(PRESENT.at);
    expect(state.current.etag).toBe(etag);
  });

  it("the first observation is always applied, even when it reads absent", async () => {
    const state = new PayloadState(fixture("config-min"), {});
    await state.init();
    const absentAt = { ...absentLive(), at: "2026-12-01T00:00:00.000Z" };
    expect(state.setLive(absentAt)).toBe(true);
    expect(state.current.payload.live.at).toBe(absentAt.at);
  });

  it("back to the absent stub restores the original validator", async () => {
    const state = new PayloadState(fixture("config-min"), {});
    await state.init();
    const original = state.current.etag;
    state.setLive(PRESENT);
    state.setLive(absentLive());
    expect(state.current.etag).toBe(original);
  });

  it("a live block set before the first derive is applied by that derive", async () => {
    const state = new PayloadState(fixture("config-min"), {});
    expect(state.setLive(PRESENT)).toBe(false); // nothing to change yet
    await state.init();
    expect(state.current.payload.live.status).toBe("present");
  });
});

describe("refresh: unchanged H_full keeps the snapshot (generated_at included)", () => {
  it("a refresh with no change keeps the same snapshot object and reports changed:false", async () => {
    const state = new PayloadState(fixture("config-min"), {});
    await state.init();
    const snap = state.current;
    const outcome = await state.refresh();
    expect(outcome).toEqual({ ok: true, changed: false });
    expect(state.current).toBe(snap);
  });

  it("a live change followed by an unchanged refresh keeps the generated_at of the last real derive", async () => {
    const copy = tmpCopyOf("config-min");
    roots.push(copy.root);
    let clock = new Date("2026-01-01T00:00:00.000Z");
    const state = new PayloadState(copy.home, { now: () => clock });
    await state.init();
    const generated = state.current.payload.meta.generated_at;
    state.setLive(PRESENT);
    clock = new Date("2026-01-02T00:00:00.000Z");
    await state.refresh();
    expect(await state.refresh()).toEqual({ ok: true, changed: false });
    expect(state.current.payload.meta.generated_at).toBe(generated);
  });

  it("a model-only refresh that changes H_full keeps the cached layout (the tier and geometry are the same object)", async () => {
    const copy = tmpCopyOf("config-min");
    roots.push(copy.root);
    const layout = counting();
    const state = new PayloadState(copy.home, { layout: layout.fn });
    await state.init();
    const geometry = state.current.payload.geometry;
    const file = join(copy.home, "agents", "root-one.md");
    writeFileSync(file, readFileSync(file, "utf8").replace("model: fixture-provider/glm-3-flash", "model: fixture-provider/glm-state-swap"));
    const outcome = await state.refresh();
    expect(outcome).toMatchObject({ ok: true, changed: true, hStructChanged: false });
    expect(layout.count()).toBe(1);
    expect(state.current.payload.geometry).toEqual(geometry);
  });

  it("a failed refresh keeps the last good snapshot and reports the error (never throws)", async () => {
    const copy = tmpCopyOf("config-min");
    roots.push(copy.root);
    const state = new PayloadState(copy.home, {});
    await state.init();
    const snap = state.current;
    rmSync(copy.home, { recursive: true, force: true });
    const outcome = await state.refresh();
    expect(outcome.ok).toBe(false);
    expect(state.current).toBe(snap);
  });
});
