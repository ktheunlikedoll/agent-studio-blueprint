import { describe, expect, it } from "vitest";
import { STATE_MAP, mapState } from "../../src/live/state-map";

describe("state map (LOCKED table)", () => {
  it("pins every documented herdr status to its atlas state", () => {
    expect(STATE_MAP).toEqual({
      working: "running",
      done: "idle",
      idle: "idle",
      blocked: "blocked",
      unknown: "unknown",
    });
  });

  it.each([
    ["working", "running"],
    ["done", "idle"],
    ["idle", "idle"],
    ["blocked", "blocked"],
    ["unknown", "unknown"],
  ])("maps herdr %s to %s", (raw, expected) => {
    expect(mapState(raw)).toBe(expected);
  });

  it.each(["weird", "", null, undefined, "Working", "IDLE", "__proto__", "constructor", "toString"])(
    "maps unmapped or absent value %j to unknown, never idle or running",
    (raw) => {
      expect(mapState(raw as string | null | undefined)).toBe("unknown");
    },
  );

  it("never maps a non-string to a state", () => {
    expect(mapState(42 as unknown as string)).toBe("unknown");
  });

  it("is frozen so the table cannot be mutated at runtime", () => {
    expect(Object.isFrozen(STATE_MAP)).toBe(true);
  });
});
