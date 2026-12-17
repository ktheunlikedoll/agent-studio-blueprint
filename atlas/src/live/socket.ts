// Read-only herdr socket client. Pure node:net, newline-delimited JSON, one request per connection.
// The ONLY method this module can send is `session.snapshot` (hard-coded below, not a parameter), so no
// caller can make it send focus/start/clear/kill or any other write-shaped request.
// Reads must not mark panes seen (`done` -> `idle` depends on it), so nothing here sends anything else.

import { randomUUID } from "node:crypto";
import net from "node:net";

/** The only herdr method this package sends. */
export const READ_METHOD = "session.snapshot" as const;

/** Hard cap on one reply line. Bounds memory against a misbehaving peer; a real snapshot is far smaller. */
export const MAX_REPLY_CHARS = 8 * 1024 * 1024;

/** Socket-level codes that mean "herdr is not listening": absent, not an error. */
const ABSENT_CODES = new Set(["ENOENT", "ECONNREFUSED"]);

export type RpcFailure =
  | "timeout"
  | "parse"
  | "not-object"
  | "id-mismatch"
  | "herdr-error"
  | "socket-error"
  | "too-large"
  | "closed-without-reply";

export type RpcResult =
  | { kind: "reply"; message: Record<string, unknown> }
  | { kind: "absent" }
  | { kind: "error"; failure: RpcFailure };

/**
 * Socket path discovery, mirroring spike/herdr-probe.ts: the probe takes the socket from argv[2] or
 * `HERDR_SOCKET_PATH`, and exits "no socket configured" when neither is set. An explicit option stands
 * in for argv. Empty string counts as not configured. No default path is guessed (RESEARCH §B.7: the
 * default `~/.config/herdr` socket is unverified), so an unconfigured atlas reads as absent.
 */
export function discoverSocketPath(opts: {
  socketPath?: string;
  env: Readonly<Record<string, string | undefined>>;
}): string | null {
  const candidate = opts.socketPath !== undefined ? opts.socketPath : opts.env.HERDR_SOCKET_PATH;
  return candidate !== undefined && candidate.length > 0 ? candidate : null;
}

/**
 * One `session.snapshot` request on a fresh connection, one reply line back, then the socket is destroyed.
 * Resolves in every case (never rejects); the timer is always cleared and the socket always destroyed.
 */
export function readOnce(socketPath: string, timeoutMs: number, requestId: string = randomUUID()): Promise<RpcResult> {
  return new Promise<RpcResult>((resolve) => {
    let settled = false;
    let buffered = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sock: net.Socket;

    const settle = (result: RpcResult): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      sock.destroy();
      resolve(result);
    };

    try {
      sock = net.createConnection({ path: socketPath });
    } catch {
      resolve({ kind: "error", failure: "socket-error" });
      return;
    }

    timer = setTimeout(() => settle({ kind: "error", failure: "timeout" }), timeoutMs);

    sock.setEncoding("utf8");
    sock.on("connect", () => {
      sock.write(`${JSON.stringify({ id: requestId, method: READ_METHOD, params: {} })}\n`);
    });
    sock.on("data", (chunk: string) => {
      buffered += chunk;
      if (buffered.length > MAX_REPLY_CHARS) {
        settle({ kind: "error", failure: "too-large" });
        return;
      }
      const newline = buffered.indexOf("\n");
      if (newline >= 0) settle(parseReply(buffered.slice(0, newline), requestId));
    });
    sock.on("end", () => {
      if (settled) return;
      settle(buffered.trim().length > 0 ? parseReply(buffered, requestId) : { kind: "error", failure: "closed-without-reply" });
    });
    sock.on("error", (err: NodeJS.ErrnoException) => {
      settle(ABSENT_CODES.has(err.code ?? "") ? { kind: "absent" } : { kind: "error", failure: "socket-error" });
    });
  });
}

/** Correlates by id. Herdr error text is deliberately not carried forward (it can contain owner text). */
function parseReply(line: string, requestId: string): RpcResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { kind: "error", failure: "parse" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { kind: "error", failure: "not-object" };
  }
  const message = parsed as Record<string, unknown>;
  if (message.id !== requestId) return { kind: "error", failure: "id-mismatch" };
  if (message.error !== undefined && message.error !== null) return { kind: "error", failure: "herdr-error" };
  return { kind: "reply", message };
}
