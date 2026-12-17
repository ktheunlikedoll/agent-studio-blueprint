// Watcher (STRATEGY §4.11), degrade (AC-6) and zero-write (AC-4). Temp copies only: the watcher test
// edits and then restores a copied agent file, so the fixtures themselves are never modified.

import { afterAll, describe, expect, it } from "vitest";
import { readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Payload } from "../../src/shared/payload";
import { fixture, get, rawRequest, sleep, startTestServer, tmpCopyOf, treeDigest, type TestServer } from "./helpers";

const MODEL_LINE = "model: fixture-provider/claude-opus-9";
const OTHER_MODEL = "model: fixture-provider/claude-haiku-2";

async function waitForEtagChange(port: number, oldEtag: string, timeoutMs: number): Promise<{ payload: Payload; etag: string; elapsedMs: number }> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const r = await get(port, "/api/topology", { "If-None-Match": oldEtag });
    if (r.status === 200) {
      return { payload: JSON.parse(r.body) as Payload, etag: r.headers.etag as string, elapsedMs: Date.now() - started };
    }
    await sleep(50);
  }
  throw new Error(`no payload change within ${timeoutMs}ms`);
}

describe("watcher: re-derive on change, debounced, H_struct decides the layout signal", () => {
  const cleanup: (() => void)[] = [];
  afterAll(() => {
    for (const fn of cleanup) fn();
  });

  it("a model-only edit changes H_full, keeps H_struct, and shows in the station (then restore round-trips)", async () => {
    const copy = tmpCopyOf("config-full");
    cleanup.push(() => rmSync(copy.root, { recursive: true, force: true }));
    const file = join(copy.home, "agents", "pkgalpha", "lead-01.md");
    const original = readFileSync(file, "utf8");
    expect(original).toContain(MODEL_LINE);

    const server: TestServer = await startTestServer(copy.home, { watch: true, debounceMs: 300 });
    try {
      const before = server.state.current.payload;
      const etagBefore = server.state.current.etag;

      writeFileSync(file, original.replace(MODEL_LINE, OTHER_MODEL));
      const changed = await waitForEtagChange(server.port, etagBefore, 4000);
      expect(changed.payload.meta.hash_full).not.toBe(before.meta.hash_full);
      expect(changed.payload.meta.hash_struct).toBe(before.meta.hash_struct);
      expect(changed.elapsedMs).toBeGreaterThanOrEqual(250);
      expect(changed.elapsedMs).toBeLessThan(3000);
      const station = changed.payload.routes.flatMap((r) => r.stations).find((s) => s.id === "pkgalpha.lead-01");
      expect(station?.model).toBe("fixture-provider/claude-haiku-2");
      expect(server.logs.some((l) => l.startsWith("payload updated: H_struct same"))).toBe(true);

      writeFileSync(file, original);
      const restored = await waitForEtagChange(server.port, changed.etag, 4000);
      expect(restored.payload.meta.hash_full).toBe(before.meta.hash_full);
      expect(restored.payload.meta.hash_struct).toBe(before.meta.hash_struct);
    } finally {
      await server.close();
    }
  }, 20_000);

  it("adding an agent changes H_struct, and the new agent appears with no map-side edit", async () => {
    const copy = tmpCopyOf("config-min");
    cleanup.push(() => rmSync(copy.root, { recursive: true, force: true }));
    const server = await startTestServer(copy.home, { watch: true, debounceMs: 300 });
    try {
      const before = server.state.current.payload;
      const newDir = join(copy.home, "agents", "pkgalpha");
      mkdirSync(newDir, { recursive: true });
      writeFileSync(
        join(newDir, "added-two.md"),
        "---\nname: added-two\npackage: pkgalpha\ndescription: Synthetic added agent.\nmodel: fixture-provider/claude-sonnet-1\nthinking: low\ntools: read\n---\n\nBody.\n",
      );
      const changed = await waitForEtagChange(server.port, server.state.current.etag, 4000);
      expect(changed.payload.meta.hash_struct).not.toBe(before.meta.hash_struct);
      const route = changed.payload.routes.find((r) => r.terminus === "pkgalpha")!;
      expect(route.stations.map((s) => s.identity)).toContain("added-two");
      expect(route.station_count).toBe(2);
      expect(server.logs.some((l) => l.startsWith("payload updated: H_struct changed"))).toBe(true);
    } finally {
      await server.close();
    }
  }, 20_000);

  it("a failed re-derive keeps the last good payload, logs the error, and the server keeps answering", async () => {
    const copy = tmpCopyOf("config-min");
    cleanup.push(() => rmSync(copy.root, { recursive: true, force: true }));
    const server = await startTestServer(copy.home, { watch: false });
    try {
      const etag = server.state.current.etag;
      const body = JSON.stringify(server.state.current.payload);
      rmSync(copy.home, { recursive: true, force: true });
      await server.refresh();
      expect(server.logs.some((l) => l.startsWith("payload kept (last good): re-derive failed"))).toBe(true);
      const r = await get(server.port, "/api/topology");
      expect(r.status).toBe(200);
      expect(r.headers.etag).toBe(etag);
      expect(r.body).toBe(body);
      expect((await get(server.port, "/api/live")).status).toBe(200);
    } finally {
      await server.close();
    }
  });

  it("a watcher that is off never re-derives", async () => {
    const copy = tmpCopyOf("config-min");
    cleanup.push(() => rmSync(copy.root, { recursive: true, force: true }));
    const server = await startTestServer(copy.home, { watch: false, debounceMs: 50 });
    try {
      const etag = server.state.current.etag;
      writeFileSync(join(copy.home, "agents", "root-one.md"), readFileSync(join(copy.home, "agents", "root-one.md"), "utf8").replace("model:", "model: x-changed-"));
      await sleep(600);
      expect(server.state.current.etag).toBe(etag);
    } finally {
      await server.close();
    }
  });
});

describe("zero writes (AC-4): a serve session and page-style fetches leave the config home unchanged", () => {
  it("tree digest (paths, mtimes, contents) is identical before, during and after a session", async () => {
    const copy = tmpCopyOf("config-full");
    const before = treeDigest(copy.home);
    const fixtureBefore = treeDigest(fixture("config-full"));
    const server = await startTestServer(copy.home, { watch: true, debounceMs: 100 });
    try {
      expect(treeDigest(copy.home)).toBe(before);
      for (const path of ["/", "/api/topology", "/api/live", "/assets/app.js", "/assets/app.css", "/api/topology"]) {
        expect((await get(server.port, path)).status).toBeLessThan(500);
      }
      for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"]) {
        await rawRequest({ method, path: "/api/topology", port: server.port });
      }
      await sleep(600);
      expect(treeDigest(copy.home)).toBe(before);
      expect(server.logs.filter((l) => l.startsWith("payload updated"))).toEqual([]);
    } finally {
      await server.close();
    }
    expect(treeDigest(copy.home)).toBe(before);
    expect(treeDigest(fixture("config-full"))).toBe(fixtureBefore);
    rmSync(copy.root, { recursive: true, force: true });
  }, 20_000);
});
