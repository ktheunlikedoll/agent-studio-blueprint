// Read-only guarantees: the adapter's surface, the single wire request, and the no-owner-data rule.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from "vitest";
import * as adapterModule from "../../src/live/adapter";
import { createLiveAdapter, type LiveAdapter } from "../../src/live/adapter";
import { agentRecord, OWNER_HOME_PREFIX, removeDir, snapshotReply, startMockHerdr, tmpDir, type MockHerdr } from "./helpers";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const LIVE_SRC = join(REPO, "src", "live");
const LIVE_TESTS = join(REPO, "tests", "live");
const WRITE_SHAPED = /write|focus|start|kill|clear|send|post|put|patch|delete|set|remove|create\w*Pane|\bsave\b/i;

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

function filesIn(path: string): string[] {
  return readdirSync(path).flatMap((name) => {
    const full = join(path, name);
    return statSync(full).isDirectory() ? filesIn(full) : [full];
  });
}

describe("read-only type and surface", () => {
  it("LiveAdapter has exactly probe and snapshot as members (type level)", () => {
    expectTypeOf<keyof LiveAdapter>().toEqualTypeOf<"probe" | "snapshot">();
  });

  it("the adapter object has exactly probe and snapshot at runtime", () => {
    const adapter = createLiveAdapter({ socketPath: join(dir, "x.sock"), env: {} });
    expect(Object.keys(adapter).sort()).toEqual(["probe", "snapshot"]);
  });

  it("no exported name in src/live is write-shaped", () => {
    const exported = Object.keys(adapterModule);
    expect(exported.filter((n) => WRITE_SHAPED.test(n))).toEqual([]);
  });

  it("no exported name across all src/live modules is write-shaped", () => {
    const names = filesIn(LIVE_SRC)
      .filter((f) => f.endsWith(".ts"))
      .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/export\s+(?:async\s+)?(?:const|function|class|interface|type)\s+(\w+)/g)].map((m) => m[1]!));
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => WRITE_SHAPED.test(n))).toEqual([]);
  });

  it("the socket layer never names a herdr write method", () => {
    const src = readFileSync(join(LIVE_SRC, "socket.ts"), "utf8");
    for (const word of ["pane.focus", "agent.focus", "agent.start", "agent.view", "pane.report", "pane.kill", "session.clear"]) {
      expect(src).not.toContain(word);
    }
  });
});

describe("single read-only wire request", () => {
  it("probe sends exactly one message, method session.snapshot", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, [agentRecord({ pane_id: "w1:p1" })]));
    await createLiveAdapter({ socketPath: mock.socketPath, env: {} }).probe();
    expect(mock.rawLines).toHaveLength(1);
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]).toMatchObject({ method: "session.snapshot", params: {} });
  });

  it("snapshot sends exactly one message, method session.snapshot", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, []));
    await createLiveAdapter({ socketPath: mock.socketPath, env: {} }).snapshot();
    expect(mock.requests.map((r) => r.method)).toEqual(["session.snapshot"]);
  });

  it("the request id is unique per call", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, []));
    const adapter = createLiveAdapter({ socketPath: mock.socketPath, env: {} });
    await adapter.snapshot();
    await adapter.snapshot();
    const [a, b] = mock.requests.map((r) => r.id);
    expect(typeof a).toBe("string");
    expect(a).not.toBe(b);
  });

  it("closes its connection after the reply (single-shot)", async () => {
    mock = await startMockHerdr(dir, (req) => snapshotReply(req.id, []));
    await createLiveAdapter({ socketPath: mock.socketPath, env: {} }).snapshot();
    await waitFor(() => mock!.openConnections() === 0);
    expect(mock.openConnections()).toBe(0);
  });

  it("a timed-out call still closes its connection and sends nothing else", async () => {
    mock = await startMockHerdr(dir, () => null);
    await createLiveAdapter({ socketPath: mock.socketPath, env: {}, timeoutMs: 50 }).snapshot();
    await waitFor(() => mock!.openConnections() === 0);
    expect(mock.openConnections()).toBe(0);
    expect(mock.requests).toHaveLength(1);
  });
});

describe("no owner data in committed code", () => {
  it("src/live and tests/live contain no absolute owner-home paths", () => {
    const files = [...filesIn(LIVE_SRC), ...filesIn(LIVE_TESTS)].filter((f) => /\.(ts|md|json)$/.test(f));
    const offenders = files.filter((f) => readFileSync(f, "utf8").includes(OWNER_HOME_PREFIX));
    expect(offenders).toEqual([]);
  });
});

async function waitFor(check: () => boolean, ms = 1000): Promise<void> {
  const until = Date.now() + ms;
  while (!check() && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
}
