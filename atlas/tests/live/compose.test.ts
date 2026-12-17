// Live composition (src/live/compose.ts): the one home of the owner-data strip. Pure: no socket, no I/O.

import { describe, expect, it } from "vitest";
import type { LiveSnapshot } from "../../src/live/adapter";
import { composeServeLive, projectSession, sessionForPayload } from "../../src/live/compose";
import type { NormalizedSession } from "../../src/live/normalize";
import { buildPayload, absentLive, type PayloadSource } from "../../src/shared/payload";
import { deriveTopology } from "../../src/derive/index";
import { fixture } from "../derive/helpers";
import { OWNER_HOME_PREFIX } from "./helpers";

const AT = "2026-12-01T00:00:00.000Z";
// Built at runtime: this file must not contain the literal owner-home prefix (readonly.test.ts scans tests/live).
const OWNER_CWD = `${OWNER_HOME_PREFIX}synthetic-owner/private-client-project`;
const OWNER_SESSION = `${OWNER_HOME_PREFIX}synthetic-owner/.sessions/secret-session.jsonl`;

function session(overrides: Partial<NormalizedSession> = {}): NormalizedSession {
  return {
    id: "w1:p1",
    state: "running",
    cwd: OWNER_CWD,
    project: "private-client-project",
    sessionPath: OWNER_SESSION,
    label: "sessions",
    ...overrides,
  };
}

describe("owner-data strip: named copy only", () => {
  it("projectSession carries exactly project and state", () => {
    expect(Object.keys(projectSession(session())).sort()).toEqual(["project", "state"]);
    expect(projectSession(session())).toEqual({ project: "private-client-project", state: "running" });
  });

  it("sessionForPayload carries exactly id, project, state and the locked label", () => {
    const out = sessionForPayload(session());
    expect(Object.keys(out).sort()).toEqual(["id", "label", "project", "state"]);
    expect(out).toEqual({ id: "w1:p1", project: "private-client-project", state: "running", label: "sessions" });
  });

  it("no serialised form of a session carries the raw cwd, the session path or the owner marker", () => {
    for (const s of [sessionForPayload(session()), projectSession(session())]) {
      const text = JSON.stringify(s);
      expect(text).not.toContain(OWNER_CWD);
      expect(text).not.toContain(OWNER_SESSION);
      expect(text).not.toContain("synthetic-owner");
      expect(text).not.toContain("cwd");
      expect(text).not.toContain("sessionPath");
    }
  });
});

describe("composeServeLive: the serve live block", () => {
  it("present keeps its status (the chrome words it as running), copies sessions, and keeps states empty (D-A)", () => {
    const snap: LiveSnapshot = { status: "present", at: AT, unmatched: 2, sessions: [session(), session({ id: "w1:p2", state: "idle", cwd: null, project: null, sessionPath: null })] };
    const live = composeServeLive(snap);
    expect(live).toEqual({
      status: "present",
      at: AT,
      states: {},
      unmatched: 2,
      sessions: [
        { id: "w1:p1", project: "private-client-project", state: "running", label: "sessions" },
        { id: "w1:p2", project: null, state: "idle", label: "sessions" },
      ],
    });
    expect(JSON.stringify(live)).not.toContain(OWNER_CWD);
  });

  it("absent and error keep their status with an empty session array", () => {
    for (const status of ["absent", "error"] as const) {
      expect(composeServeLive({ status, at: AT, sessions: [], unmatched: 0 })).toEqual({ status, at: AT, states: {}, unmatched: 0, sessions: [] });
    }
  });
});

describe("composeServeLive: the roster overlay merges into states and unmatched (D-A amendment)", () => {
  it("roster states fill the map; herdr status and sessions are unchanged; unmatched adds the two counts", () => {
    const snap: LiveSnapshot = {
      status: "present",
      at: AT,
      unmatched: 1,
      sessions: [session()],
      roster: { states: { "studio.tech-director": "running", minion: "idle" }, unmatched: 2 },
    };
    const live = composeServeLive(snap);
    expect(live).toEqual({
      status: "present",
      at: AT,
      states: { "studio.tech-director": "running", minion: "idle" },
      unmatched: 3,
      sessions: [{ id: "w1:p1", project: "private-client-project", state: "running", label: "sessions" }],
    });
  });

  it("an absent herdr status keeps its word even when the roster has states", () => {
    const live = composeServeLive({ status: "absent", at: AT, sessions: [], unmatched: 0, roster: { states: { minion: "blocked" }, unmatched: 0 } });
    expect(live.status).toBe("absent");
    expect(live.states).toEqual({ minion: "blocked" });
  });

  it("a snapshot without a roster composes exactly as before: states empty", () => {
    expect(composeServeLive({ status: "absent", at: AT, sessions: [], unmatched: 0 }).states).toEqual({});
  });
});

describe("buildPayload accepts the live block (G2 addendum)", () => {
  const derived = deriveTopology(fixture("config-min"));
  const source: PayloadSource = { topology: derived.topology, verification: derived.verification, omissions: derived.omissions, hashes: derived.hashes };

  it("without a live argument the block is the absent stub, with no session array", () => {
    const p = buildPayload(source, AT);
    expect(p.live).toEqual(absentLive());
    expect("sessions" in p.live).toBe(false);
    expect("omitted" in p.live).toBe(false);
  });

  it("with a live argument the block is carried through unchanged", () => {
    const live = composeServeLive({ status: "present", at: AT, unmatched: 0, sessions: [session()] });
    const p = buildPayload(source, AT, undefined, live);
    expect(p.live).toEqual(live);
    expect(p.routes).toEqual(buildPayload(source, AT).routes); // the list data does not depend on live
  });
});
