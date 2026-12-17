// HTTP surface (STRATEGY §4.11). stdlib only. GET-only; everything else is refused.
//
//   Order of checks: Host guard (403) -> method guard (405, any path) -> route table (404).
//   GET /                 SPA HTML (CSP header)
//   GET /api/topology     payload JSON, ETag = H_full, If-None-Match -> 304
//   GET /api/live         live block (D-A herdr overlay; the same block the topology payload carries)
//   GET /assets/<file>    static bundle files from the web dist
//
// No CORS headers. 405 responses carry no body and no side effect. Nothing is written.

import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { PayloadState } from "./state";

// Serve CSP (STRATEGY §4.11). Styles allow unsafe-inline (React Flow sets inline transforms). font-src data:
// covers the bundled Public Sans faces, which Vite inlines into the bundle as data: URIs — the same inlined-font
// posture the offline export CSP (EXPORT_CSP, font-src data:) already ratifies. Scripts stay 'self' only.
export const CSP_HTML = "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

const SEGMENT = /^[A-Za-z0-9._-]+$/;

export interface HandlerOptions {
  state: PayloadState;
  /** Absolute path of the web dist, or null when no bundle is available. */
  webDist: string | null;
  /** The bound port (read per request: an ephemeral bind is only known after listen). */
  port: () => number;
}

/** Host header is `127.0.0.1` or `localhost`, optionally with the bound port. Anything else is a DNS-rebinding candidate. */
export function hostAllowed(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader) return false;
  const m = /^(127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/.exec(hostHeader);
  if (!m) return false;
  return m[2] === undefined || Number(m[2]) === port;
}

function sendEmpty(res: ServerResponse, status: number, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "X-Content-Type-Options": "nosniff", ...headers });
  res.end();
}

function sendText(res: ServerResponse, status: number, text: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(text);
}

/** True when an If-None-Match header names the given strong ETag (or `*`). */
export function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(",")
    .map((t) => t.trim().replace(/^W\//, ""))
    .some((t) => t === "*" || t === etag);
}

export function createHandler(opts: HandlerOptions) {
  return function handle(req: IncomingMessage, res: ServerResponse): void {
    // 1. Host guard. Runs before anything else, for every method and path.
    if (!hostAllowed(req.headers.host, opts.port())) {
      req.resume();
      sendText(res, 403, "forbidden\n");
      return;
    }

    // 2. Method guard. Only GET is registered. Drain any body so the socket stays clean.
    if (req.method !== "GET") {
      req.resume();
      sendEmpty(res, 405, { Allow: "GET" });
      return;
    }

    // 3. Route table. Query strings are ignored; no other normalisation.
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/") {
      void serveIndex(res, opts);
      return;
    }
    if (path === "/api/topology") {
      serveTopology(req, res, opts.state);
      return;
    }
    if (path === "/api/live") {
      const live = opts.state.current.payload.live;
      sendJson(res, 200, JSON.stringify(live), { "Cache-Control": "no-cache" });
      return;
    }
    if (path.startsWith("/assets/")) {
      void serveAsset(res, path.slice("/assets/".length), opts.webDist);
      return;
    }
    sendText(res, 404, "not found\n");
  };
}

function sendJson(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(body);
}

function serveTopology(req: IncomingMessage, res: ServerResponse, state: PayloadState): void {
  const snap = state.current;
  const headers = { ETag: snap.etag, "Cache-Control": "no-cache" };
  if (etagMatches(req.headers["if-none-match"], snap.etag)) {
    sendEmpty(res, 304, headers);
    return;
  }
  sendJson(res, 200, snap.body, headers);
}

async function serveIndex(res: ServerResponse, opts: HandlerOptions): Promise<void> {
  if (!opts.webDist) {
    sendText(res, 503, "web bundle not built (run: npm run build:web)\n");
    return;
  }
  try {
    const html = await readFile(join(opts.webDist, "index.html"));
    res.writeHead(200, {
      "Content-Type": CONTENT_TYPES[".html"],
      "Content-Security-Policy": CSP_HTML,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(html);
  } catch {
    sendText(res, 503, "web bundle not built (run: npm run build:web)\n");
  }
}

async function serveAsset(res: ServerResponse, rest: string, webDist: string | null): Promise<void> {
  if (!webDist) {
    sendText(res, 404, "not found\n");
    return;
  }
  let segments: string[];
  try {
    segments = decodeURIComponent(rest).split("/");
  } catch {
    sendText(res, 400, "bad request\n");
    return;
  }
  if (segments.length === 0 || !segments.every((s) => SEGMENT.test(s) && s !== "." && s !== "..")) {
    sendText(res, 404, "not found\n");
    return;
  }
  const base = resolve(webDist, "assets");
  const file = resolve(base, ...segments);
  if (!file.startsWith(base + sep)) {
    sendText(res, 404, "not found\n");
    return;
  }
  try {
    const st = await stat(file);
    if (!st.isFile()) throw new Error("not a file");
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": String(body.length),
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
  } catch {
    sendText(res, 404, "not found\n");
  }
}
