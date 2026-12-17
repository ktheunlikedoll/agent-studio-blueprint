// Live test helpers. Everything runs against a mock unix socket in a tmp dir with synthetic values.
// Nothing here connects to the owner's herdr: every test passes an explicit socketPath and an empty env.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface WireRequest {
  id: unknown;
  method: unknown;
  params: unknown;
}

export interface MockHerdr {
  socketPath: string;
  /** Every complete request line the mock received, parsed. */
  requests: WireRequest[];
  /** Raw newline-terminated lines received, verbatim. */
  rawLines: string[];
  /** Connections currently open to the mock. */
  openConnections(): number;
  close(): Promise<void>;
}

/**
 * The respond callback returns:
 *   - an object: written as one JSON line (the caller echoes req.id to pass correlation)
 *   - a string: written verbatim, newline appended (for garbage / malformed replies)
 *   - null: stay silent (for timeout tests)
 */
export type Responder = (req: WireRequest) => unknown;

export function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), "atlas-live-"));
}

export async function startMockHerdr(dir: string, respond: Responder): Promise<MockHerdr> {
  const socketPath = join(dir, "herdr.sock");
  const requests: WireRequest[] = [];
  const rawLines: string[] = [];
  const sockets = new Set<net.Socket>();

  const server = net.createServer((conn) => {
    sockets.add(conn);
    conn.on("close", () => sockets.delete(conn));
    conn.on("error", () => undefined);
    let buf = "";
    conn.setEncoding("utf8");
    conn.on("data", (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        rawLines.push(line);
        const req = JSON.parse(line) as WireRequest;
        requests.push(req);
        const out = respond(req);
        if (out === null || out === undefined) continue;
        conn.write(typeof out === "string" ? `${out}\n` : `${JSON.stringify(out)}\n`);
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => resolve());
  });

  return {
    socketPath,
    requests,
    rawLines,
    openConnections: () => sockets.size,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}

/** A path inside the tmp dir where nothing listens. */
export function absentSocketPath(dir: string): string {
  return join(dir, "no-such-herdr.sock");
}

/** A regular file at a socket path: connect is refused (stale socket), the same class as "not running". */
export function staleFileAt(dir: string): string {
  const p = join(dir, "stale.sock");
  writeFileSync(p, "");
  return p;
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/** Synthetic agent record. Every field the adapter reads is settable; unset keys are omitted. */
export function agentRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    terminal_id: "t-synthetic-1",
    agent: "pi",
    agent_status: "idle",
    workspace_id: "w1",
    tab_id: "w1:t1",
    pane_id: "w1:p1",
    focused: false,
    revision: 1,
    cwd: "/synthetic/work/alpha-app",
    foreground_cwd: "/synthetic/work/alpha-app",
    agent_session: { source: "herdr:pi", agent: "pi", kind: "path", value: "/synthetic/sessions/alpha-1.jsonl" },
    ...overrides,
  };
}

/** Synthetic `session.snapshot` reply. Echoes the request id. */
export function snapshotReply(id: unknown, agents: unknown[], snapshotOverrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    result: {
      type: "session_snapshot",
      snapshot: {
        version: "0.0.0-synthetic",
        protocol: 22,
        focused_workspace_id: "w1",
        focused_tab_id: "w1:t1",
        focused_pane_id: "w1:p1",
        workspaces: [],
        tabs: [],
        panes: [],
        layouts: [],
        agents,
        ...snapshotOverrides,
      },
    },
  };
}

/** Built at runtime so this source file never contains the literal owner-home prefix. */
export const OWNER_HOME_PREFIX = "/" + "home" + "/";
