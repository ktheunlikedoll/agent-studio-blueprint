// Serve-side composition (src/live/serve.ts): the herdr sessions block and the roster overlay side by side.
// Mock socket for herdr; a tmp runs root for the roster; a fake probe so no real process is consulted.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { composeServeLive } from "../../src/live/compose";
import { createServeLiveAdapter } from "../../src/live/serve";
import type { RunnerProbe } from "../../src/live/roster";
import { absentSocketPath, agentRecord, removeDir, snapshotReply, startMockHerdr, tmpDir, type MockHerdr } from "./helpers";

const SCOPE = "pid:[4026531836]";
const BOOT = "synthetic-boot";
const probe: RunnerProbe = { scope: () => SCOPE, bootId: () => BOOT, pid: () => "alive" };

let dir: string;
let runs: string;
let mock: MockHerdr | null = null;

beforeEach(() => {
  dir = tmpDir();
  runs = join(dir, "runs");
  mkdirSync(runs, { recursive: true });
  mock = null;
});

afterEach(async () => {
  if (mock) await mock.close();
  removeDir(dir);
});

/** One synthetic run whose step is running under a live runner, so it reads `running`. */
function liveRun(agent: string): void {
  const runId = `run-${agent}`;
  mkdirSync(join(runs, runId), { recursive: true });
  writeFileSync(
    join(runs, runId, "status.json"),
    JSON.stringify({ runId, state: "running", pid: 4242, pidNamespaceScope: SCOPE, bootId: BOOT, startedAt: 10, steps: [{ agent, status: "running", startedAt: 10 }] }),
  );
}

describe("createServeLiveAdapter without a roster is the herdr adapter", () => {
  it("has no roster key on the snapshot, and the herdr block is unchanged", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord({ pane_id: "w1:p1", agent_status: "working" })]));
    const snap = await createServeLiveAdapter({ socketPath: mock.socketPath, env: {} }).snapshot();
    expect("roster" in snap).toBe(false);
    expect(snap.status).toBe("present");
    expect(snap.sessions.map((s) => s.id)).toEqual(["w1:p1"]);
  });

  it("probe is the herdr probe", async () => {
    expect(await createServeLiveAdapter({ socketPath: absentSocketPath(dir), env: {} }).probe()).toBe("absent");
  });
});

describe("createServeLiveAdapter with a roster: the overlay composes WITH the herdr block", () => {
  it("herdr absent: status stays absent and no session appears, while roster stations go live", async () => {
    liveRun("studio.alpha");
    const adapter = createServeLiveAdapter({ socketPath: absentSocketPath(dir), env: {}, runsRoot: runs, probe, stationIds: () => ["studio.alpha", "studio.beta"] });
    const live = composeServeLive(await adapter.snapshot());
    expect(live.status).toBe("absent");
    expect(live.sessions).toEqual([]);
    expect(live.states).toEqual({ "studio.alpha": "running" });
    expect(live.unmatched).toBe(0);
  });

  it("herdr present: the sessions block is exactly the herdr-only block, and roster states ride alongside it", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord({ pane_id: "w1:p2", agent_status: "done", cwd: "/synthetic/work/beta-lib" })]));
    liveRun("minion");
    const herdrOnly = composeServeLive(await createServeLiveAdapter({ socketPath: mock.socketPath, env: {} }).snapshot());
    const both = composeServeLive(
      await createServeLiveAdapter({ socketPath: mock.socketPath, env: {}, runsRoot: runs, probe, stationIds: () => ["minion"] }).snapshot(),
    );
    expect(both.status).toBe("present");
    expect(both.sessions).toEqual(herdrOnly.sessions);
    expect(both.sessions).toEqual([{ id: "w1:p2", project: "beta-lib", state: "idle", label: "sessions" }]);
    expect(both.states).toEqual({ minion: "running" });
  });

  it("the station ids are read on every sample, so a changed roster is followed", async () => {
    liveRun("studio.beta");
    let ids = ["studio.alpha"];
    const adapter = createServeLiveAdapter({ socketPath: absentSocketPath(dir), env: {}, runsRoot: runs, probe, stationIds: () => ids });
    expect(composeServeLive(await adapter.snapshot()).states).toEqual({});
    ids = ["studio.alpha", "studio.beta"];
    expect(composeServeLive(await adapter.snapshot()).states).toEqual({ "studio.beta": "running" });
  });

  it("an unreadable station list gives herdr-only behaviour, never an error", async () => {
    liveRun("minion");
    const adapter = createServeLiveAdapter({
      socketPath: absentSocketPath(dir),
      env: {},
      runsRoot: runs,
      probe,
      stationIds: () => {
        throw new Error("synthetic: no payload yet");
      },
    });
    const live = composeServeLive(await adapter.snapshot());
    expect(live.states).toEqual({});
    expect(live.status).toBe("absent");
  });

  it("a missing runs root is the empty overlay: the herdr block is unaffected", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord({ pane_id: "w1:p1" })]));
    const live = composeServeLive(
      await createServeLiveAdapter({ socketPath: mock.socketPath, env: {}, runsRoot: join(dir, "no-such-runs"), probe, stationIds: () => ["minion"] }).snapshot(),
    );
    expect(live.states).toEqual({});
    expect(live.unmatched).toBe(0);
    expect(live.sessions).toHaveLength(1);
  });

  it("the adapter object is still exactly probe and snapshot", () => {
    const adapter = createServeLiveAdapter({ socketPath: absentSocketPath(dir), env: {}, runsRoot: runs, probe, stationIds: () => [] });
    expect(Object.keys(adapter).sort()).toEqual(["probe", "snapshot"]);
  });
});
