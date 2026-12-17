// Roster-level live source (src/live/roster.ts). Every run here is synthetic and lives in a tmp dir; the only
// real-machine reads are the liveness facts of this test process (its own pid, its own boot and PID namespace).
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MAX_STATUS_BYTES,
  classifyStep,
  createRosterSource,
  decideStation,
  defaultRunsRoot,
  emptyRosterOverlay,
  joinRoster,
  runsRootFor,
  scanRuns,
  systemRunnerProbe,
  type PidLiveness,
  type RunnerProbe,
  type RunObservation,
} from "../../src/live/roster";

const SCOPE = "pid:[4026531836]";
const BOOT = "5e2ee9d4-synthetic-boot";
const ROSTER = new Set(["studio.alpha", "studio.beta", "minion"]);

let dir: string;
let root: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "atlas-roster-"));
  root = join(dir, "async-subagent-runs");
  mkdirSync(root, { recursive: true });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Probe with this machine's identity and a scripted pid answer. Records every pid it was asked about. */
function fakeProbe(answer: PidLiveness = "alive", over: { scope?: string | undefined; bootId?: string | undefined } = {}) {
  const asked: number[] = [];
  const probe: RunnerProbe & { asked: number[] } = {
    asked,
    scope: () => ("scope" in over ? over.scope : SCOPE),
    bootId: () => ("bootId" in over ? over.bootId : BOOT),
    pid: (pid) => {
      asked.push(pid);
      return answer;
    },
  };
  return probe;
}

/** A run record as the runtime writes it (header fields plus steps). Values are synthetic. */
function writeRun(runId: string, over: Record<string, unknown> = {}): void {
  mkdirSync(join(root, runId), { recursive: true });
  const record = {
    runId,
    mode: "single",
    state: "complete",
    startedAt: 1000,
    pid: 4242,
    pidNamespaceScope: SCOPE,
    bootId: BOOT,
    steps: [{ agent: "studio.alpha", status: "complete", startedAt: 1000 }],
    ...over,
  };
  writeFileSync(join(root, runId, "status.json"), JSON.stringify(record));
}

function step(agent: string, status: string, extra: Record<string, unknown> = {}) {
  return { agent, status, startedAt: 1000, ...extra };
}

describe("runs root: the runtime's own temp-root rule, never the config home", () => {
  it("derives <tmp>/pi-subagents-uid-<uid>/async-subagent-runs from the uid", () => {
    expect(runsRootFor({ env: {}, uid: 1000, tmp: "/synthetic-tmp", username: () => undefined })).toBe(
      join("/synthetic-tmp", "pi-subagents-uid-1000", "async-subagent-runs"),
    );
  });

  it("PI_SUBAGENTS_TEMP_ROOT overrides the temp root (resolved), as the runtime does", () => {
    const got = runsRootFor({ env: { PI_SUBAGENTS_TEMP_ROOT: "  relative-temp  " }, uid: 1000, tmp: "/synthetic-tmp", username: () => undefined });
    expect(got).toBe(join(process.cwd(), "relative-temp", "async-subagent-runs"));
  });

  it("a blank PI_SUBAGENTS_TEMP_ROOT is ignored", () => {
    expect(runsRootFor({ env: { PI_SUBAGENTS_TEMP_ROOT: "   " }, uid: 7, tmp: "/t", username: () => undefined })).toBe(
      join("/t", "pi-subagents-uid-7", "async-subagent-runs"),
    );
  });

  it("without a uid the scope is the user name from the environment, then the lazy username, then shared", () => {
    let asked = 0;
    const lazy = () => {
      asked += 1;
      return "synthetic user";
    };
    expect(runsRootFor({ env: { USER: "dev one" }, uid: undefined, tmp: "/t", username: lazy })).toBe(join("/t", "pi-subagents-user-dev-one", "async-subagent-runs"));
    expect(asked).toBe(0); // the lazy lookup is not called when the environment already names the user
    expect(runsRootFor({ env: {}, uid: undefined, tmp: "/t", username: lazy })).toBe(join("/t", "pi-subagents-user-synthetic-user", "async-subagent-runs"));
    expect(runsRootFor({ env: {}, uid: undefined, tmp: "/t", username: () => undefined })).toBe(join("/t", "pi-subagents-shared", "async-subagent-runs"));
  });

  it("defaultRunsRoot follows PI_SUBAGENTS_TEMP_ROOT from the given environment", () => {
    expect(defaultRunsRoot({ PI_SUBAGENTS_TEMP_ROOT: dir })).toBe(join(dir, "async-subagent-runs"));
  });
});

describe("classifyStep: the locked state table", () => {
  it("running step under a running run with a live runner: running; needs_attention makes it blocked", () => {
    const alive = () => "alive" as const;
    expect(classifyStep({ runState: "running", stepStatus: "running", activityState: null }, alive)).toBe("running");
    expect(classifyStep({ runState: "running", stepStatus: "running", activityState: "active_long_running" }, alive)).toBe("running");
    expect(classifyStep({ runState: "running", stepStatus: "running", activityState: "needs_attention" }, alive)).toBe("blocked");
  });

  it("a running step whose runner is dead or unverifiable is unknown, never running", () => {
    expect(classifyStep({ runState: "running", stepStatus: "running", activityState: null }, () => "dead")).toBe("unknown");
    expect(classifyStep({ runState: "running", stepStatus: "running", activityState: null }, () => "unknown")).toBe("unknown");
  });

  it("a running step under a run that has already ended is stale: unknown", () => {
    expect(classifyStep({ runState: "complete", stepStatus: "running", activityState: null }, () => "alive")).toBe("unknown");
  });

  it("complete, completed and stopped are idle; failed and anything else are unknown", () => {
    const never = () => {
      throw new Error("liveness must not be asked for a terminal step");
    };
    for (const status of ["complete", "completed", "stopped"]) {
      expect(classifyStep({ runState: "complete", stepStatus: status, activityState: null }, never)).toBe("idle");
    }
    for (const status of ["failed", "pending", "weird-future-status"]) {
      expect(classifyStep({ runState: "failed", stepStatus: status, activityState: null }, never)).toBe("unknown");
    }
  });

  it("liveness is probed only for a step that claims to be running", () => {
    let calls = 0;
    const counted = () => {
      calls += 1;
      return "alive" as const;
    };
    classifyStep({ runState: "complete", stepStatus: "complete", activityState: null }, counted);
    expect(calls).toBe(0);
    classifyStep({ runState: "running", stepStatus: "running", activityState: null }, counted);
    expect(calls).toBe(1);
  });
});

describe("liveness: mirrors pi-subagents' checkRecordedPidLiveness", () => {
  it("a recorded boot id from an earlier boot is dead, and the pid is never probed", () => {
    writeRun("r1", { state: "running", steps: [step("studio.alpha", "running", { activityState: null })], bootId: "old-boot" });
    const probe = fakeProbe("alive");
    const scan = scanRuns(root, probe);
    expect(scan.observations[0]!.state).toBe("unknown");
    expect(probe.asked).toEqual([]);
  });

  it("a recorded PID namespace that differs from ours is unknown unless the probe says dead", () => {
    writeRun("r1", { state: "running", steps: [step("studio.alpha", "running")], pidNamespaceScope: "pid:[1]" });
    expect(scanRuns(root, fakeProbe("alive")).observations[0]!.state).toBe("running");
    expect(scanRuns(root, fakeProbe("dead")).observations[0]!.state).toBe("unknown");
    expect(scanRuns(root, fakeProbe("unknown")).observations[0]!.state).toBe("unknown");
  });

  it("a run that recorded no PID namespace is probed as-is", () => {
    writeRun("r1", { state: "running", steps: [step("studio.alpha", "running")], pidNamespaceScope: undefined });
    expect(scanRuns(root, fakeProbe("alive", { scope: undefined })).observations[0]!.state).toBe("running");
  });

  it("a pid that is not a positive integer is unknown and is never probed (signal 0 to pid 0 would hit a group)", () => {
    for (const pid of [0, -1, 1.5, "4242", null]) {
      writeRun("r1", { state: "running", steps: [step("studio.alpha", "running")], pid });
      const probe = fakeProbe("alive");
      expect(scanRuns(root, probe).observations[0]!.state).toBe("unknown");
      expect(probe.asked).toEqual([]);
    }
  });

  it("the real probe sees this process as alive, and a reaped child as dead", async () => {
    const real = systemRunnerProbe();
    expect(real.pid(process.pid, true)).toBe("alive");

    const child: ChildProcess = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    const childPid = await new Promise<number>((resolve, reject) => {
      child.once("spawn", () => resolve(child.pid!));
      child.once("error", reject);
    });
    expect(real.pid(childPid, false)).toBe("alive");
    await new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.kill("SIGKILL");
    });
    expect(real.pid(childPid, false)).toBe("dead");
  });

  it("a live runner on this machine reads running end to end, through the real probe", () => {
    const real = systemRunnerProbe();
    writeRun("r1", {
      state: "running",
      pid: process.pid,
      pidNamespaceScope: real.scope(),
      bootId: real.bootId(),
      steps: [step("studio.alpha", "running", { activityState: "needs_attention" })],
    });
    expect(scanRuns(root, real).observations).toEqual([expect.objectContaining({ agent: "studio.alpha", state: "blocked", live: true })]);
  });
});

describe("absent, empty and corrupt roots never throw", () => {
  it("a missing runs root is the empty scan and the empty overlay", () => {
    const missing = join(dir, "no-such-root");
    expect(scanRuns(missing, fakeProbe())).toEqual({ observations: [], skipped: 0 });
    const source = createRosterSource({ runsRoot: missing, stationIds: () => [...ROSTER], probe: fakeProbe() });
    expect(source.read()).toEqual(emptyRosterOverlay());
  });

  it("an empty runs root is the empty overlay", () => {
    expect(createRosterSource({ runsRoot: root, stationIds: () => [...ROSTER], probe: fakeProbe() }).read()).toEqual(emptyRosterOverlay());
  });

  it("a runs root that is a plain file is the empty overlay, not an error", () => {
    const file = join(dir, "a-file");
    writeFileSync(file, "x");
    expect(createRosterSource({ runsRoot: file, stationIds: () => [...ROSTER], probe: fakeProbe() }).read()).toEqual(emptyRosterOverlay());
  });

  it("a corrupt status.json is skipped and counted; the other runs still count", () => {
    writeRun("good");
    mkdirSync(join(root, "bad"));
    writeFileSync(join(root, "bad", "status.json"), "{ not json");
    const scan = scanRuns(root, fakeProbe());
    expect(scan.skipped).toBe(1);
    expect(scan.observations.map((o) => o.runId)).toEqual(["good"]);
  });

  it("a status that is not an object, or names another run, is skipped", () => {
    mkdirSync(join(root, "array"));
    writeFileSync(join(root, "array", "status.json"), "[]");
    writeRun("mismatch", { runId: "someone-else" });
    writeRun("ok");
    const scan = scanRuns(root, fakeProbe());
    expect(scan.skipped).toBe(2);
    expect(scan.observations.map((o) => o.runId)).toEqual(["ok"]);
  });

  it("a run directory with no status.json (launch in progress) is skipped and counted", () => {
    mkdirSync(join(root, "launching"));
    writeFileSync(join(root, "launching", "mission.json"), "{}");
    expect(scanRuns(root, fakeProbe())).toEqual({ observations: [], skipped: 1 });
  });

  it("a status.json that is a directory is skipped, not read", () => {
    mkdirSync(join(root, "odd", "status.json"), { recursive: true });
    expect(scanRuns(root, fakeProbe()).skipped).toBe(1);
  });

  it("a run with no steps, or steps that are not a list, is skipped", () => {
    writeRun("empty", { steps: [] });
    writeRun("notlist", { steps: "studio.alpha" });
    expect(scanRuns(root, fakeProbe())).toEqual({ observations: [], skipped: 2 });
  });

  it("a step with no usable agent or status is skipped and counted; its siblings still count", () => {
    writeRun("mixed", { steps: [step("studio.alpha", "complete"), { status: "complete" }, { agent: "", status: "complete" }, step("studio.beta", "failed")] });
    const scan = scanRuns(root, fakeProbe());
    expect(scan.skipped).toBe(2);
    expect(scan.observations.map((o) => `${o.agent}:${o.state}`)).toEqual(["studio.alpha:idle", "studio.beta:unknown"]);
  });

  it("an oversized status.json is skipped without being parsed", () => {
    writeRun("huge");
    truncateSync(join(root, "huge", "status.json"), MAX_STATUS_BYTES + 1);
    expect(scanRuns(root, fakeProbe())).toEqual({ observations: [], skipped: 1 });
  });

  it("dot-prefixed entries are the runtime's bookkeeping, not runs: neither read nor counted; root files are ignored", () => {
    mkdirSync(join(root, ".active-runs"));
    writeFileSync(join(root, ".active-runs", "junk"), "");
    mkdirSync(join(root, ".terminal-runs"));
    writeFileSync(join(root, "stray-file"), "x");
    expect(scanRuns(root, fakeProbe())).toEqual({ observations: [], skipped: 0 });
  });
});

describe("the join: exact runtime id, never a guess", () => {
  it("an artifact name joins a station only when it equals the station id", () => {
    writeRun("r1", { steps: [step("studio.alpha", "complete")] });
    writeRun("r2", { steps: [step("alpha", "complete")] }); // bare name: not a roster id, so unmatched
    writeRun("r3", { steps: [step("studio.alpha#2", "complete")] }); // collision suffix is never an artifact name
    const overlay = joinRoster(scanRuns(root, fakeProbe()), ROSTER);
    expect(overlay.states).toEqual({ "studio.alpha": "idle" });
    expect(overlay.unmatched).toBe(2);
  });

  it("a `#n` collision station only ever joins by its own exact id", () => {
    writeRun("r1", { steps: [step("studio.alpha", "complete")] });
    const overlay = joinRoster(scanRuns(root, fakeProbe()), new Set(["studio.alpha", "studio.alpha#2"]));
    expect(overlay.states).toEqual({ "studio.alpha": "idle" });
    expect(overlay.unmatched).toBe(0);
  });

  it("an agent not in the roster goes to unmatched and gets no state", () => {
    writeRun("r1", { steps: [step("nobody.here", "running")] });
    expect(joinRoster(scanRuns(root, fakeProbe()), ROSTER)).toEqual({ states: {}, unmatched: 1 });
  });

  it("unmatched is the skipped runs and steps plus the steps naming no roster station", () => {
    mkdirSync(join(root, "no-status"));
    writeRun("empty", { steps: [] });
    writeRun("r1", { steps: [step("studio.alpha", "complete"), step("nobody", "complete")] });
    expect(joinRoster(scanRuns(root, fakeProbe()), ROSTER)).toEqual({ states: { "studio.alpha": "idle" }, unmatched: 3 });
  });

  it("a multi-step run attributes each step to its own agent", () => {
    writeRun("wf", { mode: "workflow", state: "failed", steps: [step("studio.alpha", "completed"), step("studio.beta", "failed")] });
    expect(joinRoster(scanRuns(root, fakeProbe()), ROSTER).states).toEqual({ "studio.alpha": "idle", "studio.beta": "unknown" });
  });
});

describe("decideStation: live beats finished; the newest decides; ties are deterministic", () => {
  const obs = (over: Partial<RunObservation>): RunObservation => ({ agent: "studio.alpha", runId: "r", state: "idle", live: false, startedAt: 0, ...over });

  it("a live run beats a newer finished run", () => {
    expect(decideStation([obs({ state: "running", live: true, startedAt: 100 }), obs({ state: "idle", startedAt: 200 })])).toBe("running");
  });

  it("among live runs the newest decides", () => {
    expect(decideStation([obs({ state: "running", live: true, startedAt: 100 }), obs({ state: "blocked", live: true, startedAt: 300 })])).toBe("blocked");
  });

  it("with no live run, the newest finished run decides", () => {
    expect(decideStation([obs({ state: "idle", startedAt: 100 }), obs({ state: "unknown", startedAt: 200 })])).toBe("unknown");
  });

  it("equal start times break on runId, so the result never depends on directory order", () => {
    const a = obs({ runId: "a", state: "idle", startedAt: 5 });
    const z = obs({ runId: "z", state: "unknown", startedAt: 5 });
    expect(decideStation([a, z])).toBe("idle");
    expect(decideStation([z, a])).toBe("idle");
  });
});

describe("determinism and the overlay's contents", () => {
  it("the same filesystem state gives the same overlay, whatever order the runs were created in", () => {
    writeRun("b-run", { startedAt: 500, steps: [step("studio.beta", "complete", { startedAt: 500 })] });
    writeRun("a-run", { startedAt: 100, steps: [step("studio.alpha", "failed", { startedAt: 100 })] });
    writeRun("c-run", { startedAt: 900, steps: [step("minion", "stopped", { startedAt: 900 })] });
    const first = joinRoster(scanRuns(root, fakeProbe()), ROSTER);
    const second = joinRoster(scanRuns(root, fakeProbe()), ROSTER);
    expect(second).toEqual(first);
    expect(Object.keys(first.states)).toEqual(["minion", "studio.alpha", "studio.beta"]);
  });

  it("the overlay carries only station ids and states: no cwd, prompt, output or session text from the record", () => {
    const marker = "SYNTHETIC-OWNER-MARKER";
    writeRun("r1", {
      cwd: `/synthetic/${marker}`,
      recentOutput: [marker],
      steps: [step("studio.alpha", "complete", { description: marker, sessionFile: `/synthetic/${marker}.jsonl`, currentToolArgs: marker })],
    });
    const overlay = createRosterSource({ runsRoot: root, stationIds: () => [...ROSTER], probe: fakeProbe() }).read();
    expect(JSON.stringify(overlay)).not.toContain(marker);
    expect(overlay).toEqual({ states: { "studio.alpha": "idle" }, unmatched: 0 });
  });
});

describe("createRosterSource: station ids follow the topology on every read", () => {
  it("reads the station ids on every sample, so a re-derive is followed", () => {
    writeRun("r1", { steps: [step("studio.beta", "complete")] });
    let ids = ["studio.alpha"];
    let reads = 0;
    const source = createRosterSource({
      runsRoot: root,
      probe: fakeProbe(),
      stationIds: () => {
        reads += 1;
        return ids;
      },
    });
    expect(source.read()).toEqual({ states: {}, unmatched: 1 });
    ids = ["studio.alpha", "studio.beta"];
    expect(source.read()).toEqual({ states: { "studio.beta": "idle" }, unmatched: 0 });
    expect(reads).toBe(2);
  });

  it("when the station ids cannot be read, the overlay is empty and nothing throws", () => {
    writeRun("r1");
    const source = createRosterSource({
      runsRoot: root,
      probe: fakeProbe(),
      stationIds: () => {
        throw new Error("synthetic: no payload yet");
      },
    });
    expect(source.read()).toEqual(emptyRosterOverlay());
  });
});
