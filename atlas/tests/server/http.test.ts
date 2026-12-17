// HTTP contract (STRATEGY §4.11, DoD 4 / AC-4 / AC-10): GET-only routes, 405 on everything else,
// host guard, loopback bind, ETag/304, CSP, no CORS, zero side effects.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { ServeBindError, startServer, type RunningServer } from "../../src/server/index";
import { CSP_HTML, etagMatches, hostAllowed } from "../../src/server/http";
import {
  etagOf,
  fixture,
  get,
  makeWebDist,
  rawRequest,
  startTestServer,
  tmpCopyOf,
  treeDigest,
  type TestServer,
} from "./helpers";

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD", "TRACE"];
const PROBE_PATHS = ["/", "/api/topology", "/api/live", "/assets/x"];

describe("route inventory: GET only, four registered paths", () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer(fixture("config-full"));
  });
  afterAll(async () => {
    await server.close();
  });

  it("serves the four GET paths", async () => {
    expect((await get(server.port, "/")).status).toBe(200);
    expect((await get(server.port, "/api/topology")).status).toBe(200);
    expect((await get(server.port, "/api/live")).status).toBe(200);
    expect((await get(server.port, "/assets/app.js")).status).toBe(200);
  });

  it("answers every other path with 404", async () => {
    for (const path of ["/api/nope", "/index.html", "/api/topology/", "/api", "/assets", "/assets/", "/favicon.ico", "/robots.txt"]) {
      const r = await get(server.port, path);
      expect([path, r.status]).toEqual([path, 404]);
    }
  });

  it("ignores query strings on registered paths", async () => {
    expect((await get(server.port, "/api/topology?x=1")).status).toBe(200);
  });

  it("sends no CORS headers on any response", async () => {
    for (const path of [...PROBE_PATHS, "/nope"]) {
      const r = await get(server.port, path, { Origin: "https://evil.example" });
      expect(Object.keys(r.headers).filter((h) => h.startsWith("access-control-"))).toEqual([]);
    }
  });

  it("the live route serves the live block: no herdr socket reachable means absent, with no sessions", async () => {
    const r = await get(server.port, "/api/live");
    expect(JSON.parse(r.body)).toMatchObject({ status: "absent", states: {}, unmatched: 0, sessions: [] });
  });
});

describe("method probe: every non-GET is 405 with no body and no side effect", () => {
  let server: TestServer;
  let home: string;
  let root: string;
  beforeAll(async () => {
    const copy = tmpCopyOf("config-full");
    root = copy.root;
    home = copy.home;
    server = await startTestServer(home);
  });
  afterAll(async () => {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("POST, PUT, PATCH, DELETE, OPTIONS, HEAD, TRACE on /, /api/topology, /api/live, /assets/x are 405", async () => {
    const digestBefore = treeDigest(home);
    const etagBefore = server.state.current.etag;
    const results: string[] = [];
    for (const method of WRITE_METHODS) {
      for (const path of PROBE_PATHS) {
        const r = await rawRequest({ method, path, port: server.port, headers: { "Content-Type": "application/json" } });
        if (r.status !== 405) results.push(`${method} ${path} -> ${r.status}`);
        if (r.body.length > 0) results.push(`${method} ${path} wrote a body`);
        if (r.headers.allow !== "GET") results.push(`${method} ${path} Allow=${String(r.headers.allow)}`);
      }
    }
    expect(results).toEqual([]);
    expect(treeDigest(home)).toBe(digestBefore);
    expect(server.state.current.etag).toBe(etagBefore);
  });

  it("a POST with a body on an unknown path is still 405, and the body is not parsed or stored", async () => {
    const digestBefore = treeDigest(home);
    const r = await rawRequest({
      method: "POST",
      path: "/api/whatever",
      port: server.port,
      headers: { "Content-Type": "application/json", "Content-Length": "13" },
    });
    expect(r.status).toBe(405);
    expect(treeDigest(home)).toBe(digestBefore);
  });

  it("405 is returned before any route is tried, so a write to a missing path is never a 404", async () => {
    const r = await rawRequest({ method: "DELETE", path: "/no/such/path", port: server.port });
    expect(r.status).toBe(405);
  });
});

describe("host guard: 127.0.0.1 and localhost only (DNS-rebinding block)", () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer(fixture("config-min"));
  });
  afterAll(async () => {
    await server.close();
  });

  it("rejects Host: evil.example with 403 and no payload", async () => {
    const r = await rawRequest({ method: "GET", path: "/api/topology", port: server.port, host: "evil.example" });
    expect(r.status).toBe(403);
    expect(r.body).not.toContain("meta");
  });

  it("rejects rebinding hosts on every method (guard runs first)", async () => {
    for (const method of ["GET", "POST", "OPTIONS"]) {
      const r = await rawRequest({ method, path: "/", port: server.port, host: "rebind.example:" + server.port });
      expect([method, r.status]).toEqual([method, 403]);
    }
  });

  it("rejects a wrong port on a loopback name, and a missing Host header", async () => {
    expect((await rawRequest({ method: "GET", path: "/", port: server.port, host: `127.0.0.1:${server.port + 1}` })).status).toBe(403);
    // Node's HTTP/1.1 parser refuses a request with no Host header with 400 before our handler runs.
    // Either refusal is acceptable: nothing is served.
    expect([400, 403]).toContain((await rawRequest({ method: "GET", path: "/", port: server.port, host: null })).status);
  });

  it("accepts 127.0.0.1 and localhost, with or without the bound port", async () => {
    for (const host of ["127.0.0.1", `127.0.0.1:${server.port}`, "localhost", `localhost:${server.port}`]) {
      const r = await rawRequest({ method: "GET", path: "/api/topology", port: server.port, host });
      expect([host, r.status]).toEqual([host, 200]);
    }
  });

  it("hostAllowed is strict: no suffix or prefix tricks", () => {
    expect(hostAllowed("127.0.0.1.evil.example", 7529)).toBe(false);
    expect(hostAllowed("evil-localhost", 7529)).toBe(false);
    expect(hostAllowed("localhost:7530", 7529)).toBe(false);
    expect(hostAllowed("127.0.0.1:7529", 7529)).toBe(true);
    expect(hostAllowed(undefined, 7529)).toBe(false);
  });
});

describe("bind guard: loopback only", () => {
  it("refuses a non-loopback host at the API level", async () => {
    await expect(startServer({ configHome: fixture("config-min"), host: "0.0.0.0", port: 0, watch: false })).rejects.toBeInstanceOf(ServeBindError);
    await expect(startServer({ configHome: fixture("config-min"), host: "localhost", port: 0, watch: false })).rejects.toBeInstanceOf(ServeBindError);
    await expect(startServer({ configHome: fixture("config-min"), host: "::", port: 0, watch: false })).rejects.toBeInstanceOf(ServeBindError);
  });

  it("binds 127.0.0.1 and nothing else", async () => {
    const server = await startTestServer(fixture("config-min"));
    try {
      expect(server.boundAddress).toBe("127.0.0.1");
      expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    } finally {
      await server.close();
    }
  });

  it("a port already in use rejects with EADDRINUSE (no silent fallback)", async () => {
    const first = await startTestServer(fixture("config-min"));
    try {
      await expect(startTestServer(fixture("config-min"), { port: first.port })).rejects.toMatchObject({ code: "EADDRINUSE" });
    } finally {
      await first.close();
    }
  });
});

describe("ETag and conditional GET", () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer(fixture("config-min"));
  });
  afterAll(async () => {
    await server.close();
  });

  it("first GET is 200 with a strong ETag: H_full plus the live digest (live changes must reach 304 clients)", async () => {
    const r = await get(server.port, "/api/topology");
    expect(r.status).toBe(200);
    const etag = etagOf(r);
    expect(etag).toBe(server.state.current.etag);
    expect(etag).toMatch(new RegExp(`^"${server.state.current.payload.meta.hash_full}\\.[0-9a-f]{16}"$`));
    expect(r.headers["cache-control"]).toBe("no-cache");
    expect(r.headers["content-type"]).toMatch(/^application\/json/);
  });

  it("matching If-None-Match is 304 with no body", async () => {
    const first = await get(server.port, "/api/topology");
    const etag = etagOf(first)!;
    const r = await get(server.port, "/api/topology", { "If-None-Match": etag });
    expect(r.status).toBe(304);
    expect(r.body).toBe("");
    expect(etagOf(r)).toBe(etag);
  });

  it("a non-matching, weak-prefixed, list, or wildcard validator is handled", async () => {
    const etag = etagOf(await get(server.port, "/api/topology"))!;
    expect((await get(server.port, "/api/topology", { "If-None-Match": '"stale"' })).status).toBe(200);
    expect((await get(server.port, "/api/topology", { "If-None-Match": `W/${etag}` })).status).toBe(304);
    expect((await get(server.port, "/api/topology", { "If-None-Match": `"x", ${etag}` })).status).toBe(304);
    expect((await get(server.port, "/api/topology", { "If-None-Match": "*" })).status).toBe(304);
  });

  it("etagMatches is a pure helper with the same rules", () => {
    expect(etagMatches(undefined, '"a"')).toBe(false);
    expect(etagMatches('"a"', '"a"')).toBe(true);
    expect(etagMatches('"b", "a"', '"a"')).toBe(true);
  });
});

describe("HTML response, bundle serving and degrade", () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer(fixture("config-min"));
  });
  afterAll(async () => {
    await server.close();
  });

  it("GET / is HTML with the CSP header (default-src self; style-src self + unsafe-inline)", async () => {
    const r = await get(server.port, "/");
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toMatch(/^text\/html/);
    expect(r.headers["content-security-policy"]).toBe(CSP_HTML);
    expect(CSP_HTML).toBe("default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:");
    expect(r.body).toContain("<html");
  });

  it("assets are served with content types and nosniff", async () => {
    const js = await get(server.port, "/assets/app.js");
    expect(js.headers["content-type"]).toMatch(/^text\/javascript/);
    expect(js.headers["x-content-type-options"]).toBe("nosniff");
    const css = await get(server.port, "/assets/app.css");
    expect(css.headers["content-type"]).toMatch(/^text\/css/);
  });

  it("traversal and encoded traversal never leave the assets directory", async () => {
    for (const path of ["/assets/../index.html", "/assets/..%2Findex.html", "/assets/%2e%2e/index.html", "/assets/%2E%2E%2Fpackage.json", "/assets/a%5Cb", "/assets/%E0%A4%A"]) {
      const r = await get(server.port, path);
      expect([path, [400, 404].includes(r.status)]).toEqual([path, true]);
      expect(r.body).not.toContain("<html");
    }
  });

  it("an asset directory is not a file (404)", async () => {
    expect((await get(server.port, "/assets/x")).status).toBe(404);
  });

  it("missing bundle degrades to 503 for the page; the API still serves", async () => {
    const bare = await startTestServer(fixture("config-min"), { webDist: "/nonexistent-pi-atlas-dist" });
    try {
      expect((await get(bare.port, "/")).status).toBe(503);
      expect((await get(bare.port, "/assets/app.js")).status).toBe(404);
      expect((await get(bare.port, "/api/topology")).status).toBe(200);
    } finally {
      await bare.close();
    }
  });

  it("a configured web dist is the one served (no implicit fallback to another directory)", async () => {
    const dist = makeWebDist();
    const other = await startTestServer(fixture("config-min"), { webDist: dist });
    try {
      expect((await get(other.port, "/")).body).toContain('src="/assets/app.js"');
    } finally {
      await other.close();
    }
  });
});

describe("startup and shutdown", () => {
  it("an unusable config home fails the initial derive (no server starts)", async () => {
    await expect(startTestServer("/nonexistent-pi-atlas-home-xyz")).rejects.toMatchObject({ name: "ConfigHomeError" });
  });

  it("close() releases the port and stops answering", async () => {
    const server: RunningServer = await startTestServer(fixture("config-min"));
    const port = server.port;
    await server.close();
    await expect(get(port, "/api/topology")).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });

  it("config-broken still serves: validation errors never block the server", async () => {
    const server = await startTestServer(fixture("config-broken"));
    try {
      const r = await get(server.port, "/api/topology");
      expect(r.status).toBe(200);
      const payload = JSON.parse(r.body);
      expect(payload.verification.errors.length).toBeGreaterThan(0);
    } finally {
      await server.close();
    }
  });
});
