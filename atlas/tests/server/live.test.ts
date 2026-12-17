// Live in serve (S7-tech, D-A). Integration against the mock herdr socket from tests/live/helpers. Synthetic values
// only; the owner's herdr is never reached (every adapter here names an explicit socket path or an empty env).
// Proves: sessions map to states, no raw cwd/sessionPath in any served body, absent/error statuses, unmatched count,
// geometry byte-identical while live state changes, and the poll loop talks only to the socket.

import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createLiveAdapter } from "../../src/live/adapter";
import type { Payload } from "../../src/shared/payload";
import { absentSocketPath, agentRecord, removeDir, snapshotReply, startMockHerdr, staleFileAt, tmpDir, type MockHerdr, type WireRequest } from "../live/helpers";
import { get, sleep, startTestServer, tmpCopyOf, treeDigest, type TestServer } from "./helpers";

const SYNTHETIC_CWD_FRAGMENT = "/synthetic/";
const FORBIDDEN_KEYS = ["cwd", "sessionPath", "foreground_cwd"];

let dir: string;
let mock: MockHerdr | null = null;
let server: TestServer | null = null;
const roots: string[] = [];

beforeEach(() => {
  dir = tmpDir();
  mock = null;
  server = null;
});

afterEach(async () => {
  if (server) await server.close();
  if (mock) await mock.close();
  removeDir(dir);
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** Mutable synthetic herdr state. Tests change `agents` and the next poll picks it up. */
function herdrState() {
  const state: { agents: Record<string, unknown>[]; replyOverride: string | ((req: WireRequest) => unknown) | null } = {
    agents: [
      agentRecord({ pane_id: "w1:p1", agent_status: "working", cwd: "/synthetic/work/alpha-app", agent_session: { kind: "path", value: "/synthetic/sessions/alpha-1.jsonl" } }),
      agentRecord({ pane_id: "w1:p2", agent_status: "idle", cwd: "/synthetic/work/beta-lib", agent_session: { kind: "path", value: "/synthetic/sessions/beta-2.jsonl" } }),
      agentRecord({ terminal_id: "t-other", agent: "claude", pane_id: "w1:p9", agent_status: "working", cwd: "/synthetic/work/gamma-tool" }),
    ],
    replyOverride: null,
  };
  return state;
}

async function startMock(state: ReturnType<typeof herdrState>): Promise<MockHerdr> {
  return startMockHerdr(dir, (req: WireRequest) => {
    if (typeof state.replyOverride === "function") return state.replyOverride(req);
    if (state.replyOverride !== null) return state.replyOverride;
    return snapshotReply(req.id, state.agents);
  });
}

function liveServer(socketPath: string, presentMs = 50, absentMs = 50): Promise<TestServer> {
  const root = tmpCopyOf("config-min");
  roots.push(root.root);
  return startTestServer(root.home, {
    watch: false,
    live: { adapter: createLiveAdapter({ socketPath, env: {} }), presentMs, absentMs },
  }).then((s) => {
    server = s;
    return s;
  });
}

async function waitFor<T>(read: () => Promise<T>, done: (v: T) => boolean, timeoutMs = 3000): Promise<T> {
  const started = Date.now();
  let last = await read();
  while (!done(last)) {
    if (Date.now() - started > timeoutMs) throw new Error("condition not met in time");
    await sleep(25);
    last = await read();
  }
  return last;
}

async function liveBlock(s: TestServer) {
  return JSON.parse((await get(s.port, "/api/live")).body) as Payload["live"];
}

describe("present: sessions with mapped states", () => {
  it("maps working to running and idle to idle, carries project basename, and counts the non-pi record as unmatched", async () => {
    const state = herdrState();
    mock = await startMock(state);
    const s = await liveServer(mock.socketPath);
    const live = await liveBlock(s);
    expect(live.status).toBe("present");
    expect(live.states).toEqual({});
    expect(live.unmatched).toBe(1);
    expect(live.sessions).toEqual([
      { id: "w1:p1", project: "alpha-app", state: "running", label: "sessions" },
      { id: "w1:p2", project: "beta-lib", state: "idle", label: "sessions" },
    ]);
  });

  it("the topology payload carries the same live block as /api/live", async () => {
    const state = herdrState();
    mock = await startMock(state);
    const s = await liveServer(mock.socketPath);
    const topo = JSON.parse((await get(s.port, "/api/topology")).body) as Payload;
    expect(topo.live).toEqual(await liveBlock(s));
  });

  it("no raw cwd, session path or synthetic cwd fragment appears in any served body (owner-data rule)", async () => {
    const state = herdrState();
    mock = await startMock(state);
    const s = await liveServer(mock.socketPath);
    for (const path of ["/api/live", "/api/topology"]) {
      const body = (await get(s.port, path)).body;
      expect(body).not.toContain(SYNTHETIC_CWD_FRAGMENT);
      expect(body).not.toContain("alpha-1.jsonl");
      expect(body).not.toContain("gamma-tool");
      for (const key of FORBIDDEN_KEYS) expect(body).not.toContain(`"${key}"`);
    }
  });
});

describe("absent, error and unmatched statuses", () => {
  it("no socket at the configured path: status absent, no sessions", async () => {
    const s = await liveServer(absentSocketPath(dir));
    const live = await liveBlock(s);
    expect(live).toMatchObject({ status: "absent", at: expect.any(String), sessions: [], unmatched: 0, states: {} });
  });

  it("a stale file at the socket path is connection-refused, which is absent (not an error)", async () => {
    const s = await liveServer(staleFileAt(dir));
    expect((await liveBlock(s)).status).toBe("absent");
  });

  it("a garbage reply is an error status: no sessions, header-ready (never healthy)", async () => {
    const state = herdrState();
    state.replyOverride = "this is not json";
    mock = await startMock(state);
    const s = await liveServer(mock.socketPath);
    const live = await liveBlock(s);
    expect(live.status).toBe("error");
    expect(live.sessions).toEqual([]);
  });

  it("a snapshot with the wrong protocol is an error status", async () => {
    const state = herdrState();
    state.replyOverride = (req) => ({ id: req.id, result: { type: "session_snapshot", snapshot: { protocol: 999, agents: [] } } });
    mock = await startMock(state);
    const s = await liveServer(mock.socketPath);
    expect((await liveBlock(s)).status).toBe("error");
  });
});

describe("live changes never move geometry (P3)", () => {
  it("states change on the next poll; the geometry JSON and every layout field stay byte-identical", async () => {
    const state = herdrState();
    mock = await startMock(state);
    const s = await liveServer(mock.socketPath, 50, 50);
    const first = JSON.parse((await get(s.port, "/api/topology")).body) as Payload;
    const etagBefore = s.state.current.etag;
    expect(first.meta.tier).toBe("T0");
    const geoBefore = JSON.stringify({ geometry: first.geometry, arms: first.arms, lanes: first.routes.map((r) => [r.lane, r.header, r.hops_station, r.hops_lane]), ticks: first.routes.flatMap((r) => r.stations.map((st) => [st.tick, st.label])) });

    state.agents[0] = agentRecord({ pane_id: "w1:p1", agent_status: "blocked", cwd: "/synthetic/work/alpha-app", agent_session: { kind: "path", value: "/synthetic/sessions/alpha-1.jsonl" } });
    state.agents.splice(1, 1); // beta leaves

    const updated = await waitFor(
      async () => (await get(s.port, "/api/topology", { "If-None-Match": etagBefore })).status,
      (status) => status === 200,
    );
    expect(updated).toBe(200);
    const second = JSON.parse((await get(s.port, "/api/topology")).body) as Payload;

    expect(second.live.sessions).toEqual([{ id: "w1:p1", project: "alpha-app", state: "blocked", label: "sessions" }]);
    expect(second.meta.hash_full).toBe(first.meta.hash_full);
    expect(second.meta.hash_struct).toBe(first.meta.hash_struct);
    const geoAfter = JSON.stringify({ geometry: second.geometry, arms: second.arms, lanes: second.routes.map((r) => [r.lane, r.header, r.hops_station, r.hops_lane]), ticks: second.routes.flatMap((r) => r.stations.map((st) => [st.tick, st.label])) });
    expect(geoAfter).toBe(geoBefore);
  });

  it("a live-only change is a new validator, so a 304 client is never left with stale live", async () => {
    const state = herdrState();
    mock = await startMock(state);
    const s = await liveServer(mock.socketPath, 50, 50);
    const etag = s.state.current.etag;
    expect((await get(s.port, "/api/topology", { "If-None-Match": etag })).status).toBe(304);
    state.agents[1] = agentRecord({ pane_id: "w1:p2", agent_status: "working", cwd: "/synthetic/work/beta-lib" });
    await waitFor(
      async () => (await get(s.port, "/api/topology", { "If-None-Match": etag })).status,
      (status) => status === 200,
    );
    expect(s.state.current.etag).not.toBe(etag);
  });
});

describe("steady herdr keeps its validator (browser poll answers 304)", () => {
  it("many polls with unchanged content: the ETag is stable, the conditional GET is 304, and `at` does not move", async () => {
    const state = herdrState();
    mock = await startMock(state);
    const s = await liveServer(mock.socketPath, 20, 20);
    const etag = s.state.current.etag;
    const at = (await liveBlock(s)).at;
    await sleep(250);
    expect(mock.requests.length).toBeGreaterThan(5);
    expect(s.state.current.etag).toBe(etag);
    expect((await liveBlock(s)).at).toBe(at);
    expect((await get(s.port, "/api/topology", { "If-None-Match": etag })).status).toBe(304);
  });
});

describe("the poll loop touches only the socket, never the config home", () => {
  it("many polls: every request is session.snapshot, and the config-home digest is unchanged", async () => {
    const state = herdrState();
    mock = await startMock(state);
    const root = tmpCopyOf("config-full");
    roots.push(root.root);
    const digest = treeDigest(root.home);
    server = await startTestServer(root.home, {
      watch: false,
      live: { adapter: createLiveAdapter({ socketPath: mock.socketPath, env: {} }), presentMs: 20, absentMs: 20 },
    });
    await sleep(300);
    expect(mock.requests.length).toBeGreaterThan(3);
    expect(mock.requests.every((r) => r.method === "session.snapshot")).toBe(true);
    expect(treeDigest(root.home)).toBe(digest);
  });

  it("close() stops the loop: no further requests reach the socket after shutdown", async () => {
    const state = herdrState();
    mock = await startMock(state);
    const s = await liveServer(mock.socketPath, 20, 20);
    await sleep(120);
    await s.close();
    server = null;
    const settled = mock.requests.length;
    await sleep(200);
    expect(mock.requests.length).toBe(settled);
  });
});
