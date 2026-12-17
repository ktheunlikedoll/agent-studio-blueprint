import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_TIMEOUT_MS,
  POLL_ABSENT_MS,
  POLL_PRESENT_MS,
  createLiveAdapter,
  type LiveAdapter,
} from "../../src/live/adapter";
import {
  absentSocketPath,
  agentRecord,
  removeDir,
  snapshotReply,
  staleFileAt,
  startMockHerdr,
  tmpDir,
  type MockHerdr,
} from "./helpers";

let dir: string;
let mock: MockHerdr | null = null;

beforeEach(() => {
  dir = tmpDir();
  mock = null;
});

afterEach(async () => {
  if (mock) await mock.close();
  removeDir(dir);
});

/** Adapter bound to the mock socket. Empty env so the runner's own herdr is never consulted. */
function adapterFor(socketPath: string, timeoutMs?: number): LiveAdapter {
  return createLiveAdapter({ socketPath, env: {}, timeoutMs });
}

describe("present: normalized sessions", () => {
  it("returns present with sessions carrying state, cwd, project, sessionPath and label", async () => {
    mock = await startMockHerdr(dir, (req) =>
      snapshotReply(req.id, [
        agentRecord({ pane_id: "w1:p2", agent_status: "working", cwd: "/synthetic/work/beta-lib", agent_session: { kind: "path", value: "/synthetic/sessions/beta.jsonl" } }),
      ]),
    );
    const snap = await adapterFor(mock.socketPath).snapshot();
    expect(snap.status).toBe("present");
    expect(snap.sessions).toEqual([
      {
        id: "w1:p2",
        state: "running",
        cwd: "/synthetic/work/beta-lib",
        project: "beta-lib",
        sessionPath: "/synthetic/sessions/beta.jsonl",
        label: "sessions",
      },
    ]);
    expect(snap.unmatched).toBe(0);
  });

  it("maps done to idle explicitly", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord({ pane_id: "w1:p1", agent_status: "done" })]));
    const snap = await adapterFor(mock.socketPath).snapshot();
    expect(snap.sessions[0]?.state).toBe("idle");
  });

  it("maps blocked to blocked", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord({ pane_id: "w1:p1", agent_status: "blocked" })]));
    expect((await adapterFor(mock.socketPath).snapshot()).sessions[0]?.state).toBe("blocked");
  });

  it("maps working to running", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord({ pane_id: "w1:p1", agent_status: "working" })]));
    expect((await adapterFor(mock.socketPath).snapshot()).sessions[0]?.state).toBe("running");
  });

  it("maps an unknown or unmapped status to unknown, never idle", async () => {
    mock = await startMockHerdr(dir, (req) =>
      snapshotReply(req.id, [
        agentRecord({ pane_id: "w1:p1", agent_status: "unknown" }),
        agentRecord({ pane_id: "w1:p2", agent_status: "weird-future-state" }),
      ]),
    );
    const states = (await adapterFor(mock.socketPath).snapshot()).sessions.map((s) => s.state);
    expect(states).toEqual(["unknown", "unknown"]);
  });

  it("sorts sessions by id so output is deterministic", async () => {
    mock = await startMockHerdr(dir, (req) =>
      snapshotReply(req.id, [agentRecord({ pane_id: "w2:p1" }), agentRecord({ pane_id: "w1:p9" }), agentRecord({ pane_id: "w1:p1" })]),
    );
    const ids = (await adapterFor(mock.socketPath).snapshot()).sessions.map((s) => s.id);
    expect(ids).toEqual(["w1:p1", "w1:p9", "w2:p1"]);
  });

  it("counts non-pi agents and duplicate ids as unmatched, not sessions", async () => {
    mock = await startMockHerdr(dir, (req) =>
      snapshotReply(req.id, [
        agentRecord({ pane_id: "w1:p1" }),
        agentRecord({ pane_id: "w1:p1" }),
        agentRecord({ pane_id: "w1:p3", agent: "claude" }),
      ]),
    );
    const snap = await adapterFor(mock.socketPath).snapshot();
    expect(snap.sessions.map((s) => s.id)).toEqual(["w1:p1"]);
    expect(snap.unmatched).toBe(2);
  });

  it("returns an empty roster-level join: sessions only, no states map or raw statuses", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord()]));
    const snap = (await adapterFor(mock.socketPath).snapshot()) as unknown as Record<string, unknown>;
    expect(Object.keys(snap).sort()).toEqual(["at", "sessions", "status", "unmatched"]);
  });

  it("stamps `at` as an ISO timestamp from the injected clock", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, []));
    const fixed = new Date("2030-01-02T03:04:05.000Z");
    const adapter = createLiveAdapter({ socketPath: mock.socketPath, env: {}, now: () => fixed });
    expect((await adapter.snapshot()).at).toBe("2030-01-02T03:04:05.000Z");
  });
});

describe("absent", () => {
  it("probe on a path with no socket reports absent", async () => {
    expect(await adapterFor(absentSocketPath(dir)).probe()).toBe("absent");
  });

  it("snapshot with no socket returns status absent with empty sessions", async () => {
    const snap = await adapterFor(absentSocketPath(dir)).snapshot();
    expect(snap).toMatchObject({ status: "absent", sessions: [], unmatched: 0 });
  });

  it("a stale socket (connect refused) reads as absent, not error", async () => {
    expect(await adapterFor(staleFileAt(dir)).probe()).toBe("absent");
  });

  it("no socket configured (no option, empty env) reads as absent without connecting", async () => {
    const adapter = createLiveAdapter({ env: {} });
    expect(await adapter.probe()).toBe("absent");
  });

  it("discovers the socket from HERDR_SOCKET_PATH when no explicit path is given", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord({ pane_id: "w1:p1" })]));
    const adapter = createLiveAdapter({ env: { HERDR_SOCKET_PATH: mock.socketPath } });
    expect((await adapter.snapshot()).status).toBe("present");
  });

  it("an explicit socketPath wins over HERDR_SOCKET_PATH", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, []));
    const adapter = createLiveAdapter({ socketPath: mock.socketPath, env: { HERDR_SOCKET_PATH: absentSocketPath(dir) } });
    expect((await adapter.probe())).toBe("present");
  });
});

describe("error", () => {
  it("a server that accepts and never replies times out to error", async () => {
    mock = await startMockHerdr(dir, () => null);
    const started = Date.now();
    const snap = await adapterFor(mock.socketPath, 50).snapshot();
    expect(snap).toMatchObject({ status: "error", sessions: [], unmatched: 0 });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("the default reply deadline is 1000 ms", () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(1000);
  });

  it("probe on a silent server reports error, not absent", async () => {
    mock = await startMockHerdr(dir, () => null);
    expect(await adapterFor(mock.socketPath, 50).probe()).toBe("error");
  });

  it("a garbage reply is a parse error", async () => {
    mock = await startMockHerdr(dir, () => "this is not json");
    expect(await adapterFor(mock.socketPath).probe()).toBe("error");
  });

  it("a mismatched reply id is an error", async () => {
    mock = await startMockHerdr(dir, () => snapshotReply("some-other-id", [agentRecord()]));
    expect((await adapterFor(mock.socketPath).snapshot()).status).toBe("error");
  });

  it("a reply that is not a snapshot is an error", async () => {
    mock = await startMockHerdr(dir, (req) => ({ id: req.id, result: { type: "pong" } }));
    expect((await adapterFor(mock.socketPath).snapshot()).status).toBe("error");
  });

  it("an unsupported protocol integer fails closed to error", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord()], { protocol: 23 }));
    expect((await adapterFor(mock.socketPath).snapshot()).status).toBe("error");
  });

  it("a snapshot without an agents array is an error", async () => {
    mock = await startMockHerdr(dir, (req) => {
      const reply = snapshotReply(req.id, []);
      delete (reply.result as { snapshot: Record<string, unknown> }).snapshot.agents;
      return reply;
    });
    expect((await adapterFor(mock.socketPath).snapshot()).status).toBe("error");
  });

  it("a herdr error reply is an error and carries no herdr text forward", async () => {
    mock = await startMockHerdr(dir, (req) => ({ id: req.id, error: { code: "x", message: "owner text here" } }));
    const snap = await adapterFor(mock.socketPath).snapshot();
    expect(snap.status).toBe("error");
    expect(JSON.stringify(snap)).not.toContain("owner text here");
  });

  it("never throws, even when the reply is malformed", async () => {
    mock = await startMockHerdr(dir, () => "{not json");
    await expect(adapterFor(mock.socketPath).snapshot()).resolves.toMatchObject({ status: "error" });
  });
});

describe("nullability tolerance", () => {
  it("a record missing cwd, agent_session and status is still a session with nulls and unknown", async () => {
    mock = await startMockHerdr(dir, (req) =>
      snapshotReply(req.id, [{ pane_id: "w1:p1", agent: "pi", terminal_id: "t1", workspace_id: "w1", tab_id: "w1:t1", focused: false, revision: 1 }]),
    );
    const snap = await adapterFor(mock.socketPath).snapshot();
    expect(snap.status).toBe("present");
    expect(snap.sessions).toEqual([
      { id: "w1:p1", state: "unknown", cwd: null, project: null, sessionPath: null, label: "sessions" },
    ]);
  });

  it("null cwd, null agent_session value and non-path kind stay null", async () => {
    mock = await startMockHerdr(dir, (req) =>
      snapshotReply(req.id, [
        agentRecord({ pane_id: "w1:p1", cwd: null, agent_session: null }),
        agentRecord({ pane_id: "w1:p2", cwd: "", agent_session: { kind: "uuid", value: "abc" } }),
      ]),
    );
    const [a, b] = (await adapterFor(mock.socketPath).snapshot()).sessions;
    expect(a).toMatchObject({ cwd: null, project: null, sessionPath: null });
    expect(b).toMatchObject({ cwd: null, project: null, sessionPath: null });
  });

  it("a cwd of filesystem root has no project name", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord({ pane_id: "w1:p1", cwd: "/" })]));
    expect((await adapterFor(mock.socketPath).snapshot()).sessions[0]?.project).toBeNull();
  });

  it("a non-object record is counted as unmatched and never throws", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [null, "garbage", 7, agentRecord({ pane_id: "w1:p1" })]));
    const snap = await adapterFor(mock.socketPath).snapshot();
    expect(snap.status).toBe("present");
    expect(snap.sessions.map((s) => s.id)).toEqual(["w1:p1"]);
    expect(snap.unmatched).toBe(3);
  });

  it("falls back to terminal_id when pane_id is absent", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord({ pane_id: undefined, terminal_id: "t-only" })]));
    expect((await adapterFor(mock.socketPath).snapshot()).sessions[0]?.id).toBe("t-only");
  });
});

describe("poll constants", () => {
  it("pins the server-owned cadence", () => {
    expect(POLL_PRESENT_MS).toBe(2000);
    expect(POLL_ABSENT_MS).toBe(30000);
  });
});
