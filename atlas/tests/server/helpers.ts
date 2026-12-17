// Server test helpers. Fixtures and temp copies only; nothing here reads an owner config home.

import { createHash } from "node:crypto";
import http from "node:http";
import { mkdirSync, mkdtempSync, lstatSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { startServer, type RunningServer, type ServeOptions } from "../../src/server/index";
import { createLiveAdapter } from "../../src/live/adapter";

export { REPO, FIXTURES, fixture, tmpCopyOf, copyTree } from "../derive/helpers";

/** Hash of every path, mtime, file content and link text under root. Any write changes it. */
export function treeDigest(root: string): string {
  const h = createHash("sha256");
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      const st = lstatSync(p);
      h.update(relative(root, p));
      h.update(String(st.mtimeMs));
      if (st.isSymbolicLink()) h.update(readlinkSync(p));
      else if (st.isDirectory()) walk(p);
      else h.update(readFileSync(p));
    }
  };
  walk(root);
  return h.digest("hex");
}

export interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface RawRequest {
  method: string;
  path: string;
  headers?: Record<string, string>;
  /** Override the Host header. `null` sends no Host header at all. */
  host?: string | null;
  port: number;
}

/** Plain HTTP/1.1 request that can send any method and any Host header. */
export function rawRequest(r: RawRequest): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(r.headers ?? {}) };
    const opts: http.RequestOptions = {
      host: "127.0.0.1",
      port: r.port,
      method: r.method,
      path: r.path,
      headers,
      agent: false,
    };
    if (r.host === null) {
      opts.setHost = false;
    } else if (r.host !== undefined) {
      headers.host = r.host;
    }
    const req = http.request(opts, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }),
      );
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

export const get = (port: number, path: string, headers?: Record<string, string>) =>
  rawRequest({ method: "GET", path, port, headers });

/** A tiny web bundle in a temp dir: index.html plus two assets. Mirrors the shape Vite emits. */
export function makeWebDist(): string {
  const root = mkdtempSync(join(tmpdir(), "pi-atlas-dist-"));
  mkdirSync(join(root, "assets"), { recursive: true });
  writeFileSync(
    join(root, "index.html"),
    '<!doctype html><html lang="en"><head><link rel="stylesheet" href="/assets/app.css"></head><body><div id="root"></div><script type="module" src="/assets/app.js"></script></body></html>\n',
  );
  writeFileSync(join(root, "assets", "app.js"), "console.log('fixture bundle');\n");
  writeFileSync(join(root, "assets", "app.css"), "body{margin:0}\n");
  return root;
}

export interface TestServer extends RunningServer {
  logs: string[];
}

/**
 * An adapter that can never reach a socket: empty env means discovery finds nothing, so the status is absent.
 * Tests must never inherit the runner's own herdr (HERDR_SOCKET_PATH) through process.env.
 */
export function noHerdrLive(): NonNullable<Exclude<ServeOptions["live"], false | undefined>> {
  return { adapter: createLiveAdapter({ env: {} }) };
}

/** Starts the real server on an ephemeral loopback port. Watcher off unless asked. Live: no herdr (absent). */
export async function startTestServer(configHome: string, extra: Partial<ServeOptions> = {}): Promise<TestServer> {
  const logs: string[] = [];
  const running = await startServer({
    configHome,
    port: 0,
    webDist: extra.webDist === undefined ? makeWebDist() : extra.webDist,
    watch: false,
    live: noHerdrLive(),
    log: (line) => logs.push(line),
    ...extra,
  });
  return Object.assign(running, { logs });
}

export function etagOf(body: RawResponse): string | undefined {
  const v = body.headers.etag;
  return Array.isArray(v) ? v[0] : v;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
