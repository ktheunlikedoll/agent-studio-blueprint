// Export live block: pure composition from a fake snapshot. No socket is touched.

import { describe, expect, it } from "vitest";
import type { LiveSnapshot } from "../../src/live/adapter";
import { composeLive, exportHeaderCopy, omittedLive } from "../../src/export/live";

const AT = "2026-12-01T00:00:00.000Z";
// Synthetic owner-shaped values. They must never appear in any export.
const OWNER_CWD = "/home/synthetic-owner/private-client-project";
const OWNER_SESSION = "/home/synthetic-owner/.sessions/secret-session.jsonl";

function present(): LiveSnapshot {
  return {
    status: "present",
    at: AT,
    unmatched: 2,
    sessions: [
      { id: "p_1", state: "running", cwd: OWNER_CWD, project: "private-client-project", sessionPath: OWNER_SESSION, label: "sessions" },
      { id: "p_2", state: "idle", cwd: null, project: null, sessionPath: null, label: "sessions" },
    ],
  };
}

describe("composeLive", () => {
  it("--no-live (null snapshot) omits the block: absent, omitted flag, no sessions", () => {
    expect(composeLive(null)).toEqual({ status: "absent", at: null, states: {}, unmatched: 0, omitted: true, sessions: [] });
    expect(omittedLive()).toEqual(composeLive(null));
  });

  it("present becomes a labelled snapshot, with project basename and state only", () => {
    const live = composeLive(present());
    expect(live.status).toBe("snapshot");
    expect(live.at).toBe(AT);
    expect(live.omitted).toBe(false);
    expect(live.unmatched).toBe(2);
    expect(live.sessions).toEqual([
      { project: "private-client-project", state: "running" },
      { project: null, state: "idle" },
    ]);
  });

  it("owner-data rule: raw cwd and sessionPath never enter the composed block", () => {
    const serialised = JSON.stringify(composeLive(present()));
    expect(serialised).not.toContain(OWNER_CWD);
    expect(serialised).not.toContain(OWNER_SESSION);
    expect(serialised).not.toContain("synthetic-owner");
    expect(serialised).not.toContain("cwd");
    expect(serialised).not.toContain("sessionPath");
  });

  it("session entries carry exactly the two allowed keys", () => {
    for (const s of composeLive(present()).sessions) {
      expect(Object.keys(s).sort()).toEqual(["project", "state"]);
    }
  });

  it("roster states are always empty (D-A: roster agents read no live data)", () => {
    expect(composeLive(present()).states).toEqual({});
  });

  it("absent and error map 1:1 with no sessions", () => {
    const absent = composeLive({ status: "absent", at: AT, sessions: [], unmatched: 0 });
    expect(absent).toMatchObject({ status: "absent", at: AT, omitted: false, sessions: [] });
    const err = composeLive({ status: "error", at: AT, sessions: [], unmatched: 0 });
    expect(err).toMatchObject({ status: "error", at: AT, omitted: false, sessions: [] });
  });
});

describe("exportHeaderCopy (locked wording, STRATEGY §4.11)", () => {
  it("snapshot reads `Herdr: snapshot at <time>`", () => {
    expect(exportHeaderCopy(composeLive(present()))).toBe(`Herdr: snapshot at ${AT}`);
  });
  it("absent reads `Herdr: not running at export`", () => {
    expect(exportHeaderCopy(composeLive({ status: "absent", at: AT, sessions: [], unmatched: 0 }))).toBe("Herdr: not running at export");
  });
  it("error reads `Herdr: error (states shown as no live data)`", () => {
    expect(exportHeaderCopy(composeLive({ status: "error", at: AT, sessions: [], unmatched: 0 }))).toBe(
      "Herdr: error (states shown as no live data)",
    );
  });
  it("--no-live reads as not queried, never as running or not running", () => {
    expect(exportHeaderCopy(composeLive(null))).toBe("Herdr: not queried (--no-live export)");
  });
});
