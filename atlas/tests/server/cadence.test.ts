// Poll cadence (D-A, S7-tech): 2 s while present, 30 s while absent or errored, taken from the adapter's
// constants. Timers are injected, so the switching is asserted exactly, with no waiting.

import { describe, expect, it } from "vitest";
import { POLL_ABSENT_MS, POLL_PRESENT_MS, type LiveAdapter, type LiveSnapshot, type LiveStatus } from "../../src/live/adapter";
import { LiveMonitor } from "../../src/server/live";
import type { PayloadLive } from "../../src/shared/payload";

interface Scheduled {
  run: () => void;
  ms: number;
  cancelled: boolean;
}

/** Fake timers: `schedule` records the requested delay; the test fires the callback by hand. */
function fakeClock() {
  const scheduled: Scheduled[] = [];
  const schedule = (run: () => void, ms: number) => {
    const t: Scheduled = { run, ms, cancelled: false };
    scheduled.push(t);
    return t;
  };
  const cancel = (handle: unknown) => {
    (handle as Scheduled).cancelled = true;
  };
  return { scheduled, schedule, cancel, delays: () => scheduled.map((t) => t.ms) };
}

/** Adapter that answers with a queued status for each sample. */
function scriptedAdapter(statuses: LiveStatus[]) {
  let calls = 0;
  const adapter: LiveAdapter = {
    async probe() {
      return statuses[Math.min(calls, statuses.length - 1)];
    },
    async snapshot(): Promise<LiveSnapshot> {
      const status = statuses[Math.min(calls, statuses.length - 1)];
      calls += 1;
      return {
        status,
        at: "2026-12-01T00:00:00.000Z",
        sessions: status === "present" ? [{ id: "w1:p1", state: "running", cwd: "/synthetic/x", project: "x", sessionPath: null, label: "sessions" }] : [],
        unmatched: 0,
      };
    },
  };
  return { adapter, calls: () => calls };
}

async function fireNext(clock: ReturnType<typeof fakeClock>): Promise<void> {
  const next = clock.scheduled.filter((t) => !t.cancelled).pop();
  if (!next) throw new Error("nothing scheduled");
  next.run();
  // Let the tick's awaited sample and its rescheduling settle.
  await new Promise((r) => setImmediate(r));
}

describe("cadence constants and selection", () => {
  it("the adapter constants are 2 s present and 30 s absent, and the monitor defaults to them", () => {
    expect(POLL_PRESENT_MS).toBe(2000);
    expect(POLL_ABSENT_MS).toBe(30000);
    const m = new LiveMonitor({ adapter: scriptedAdapter(["absent"]).adapter, onLive: () => undefined });
    expect(m.intervalFor("present")).toBe(2000);
    expect(m.intervalFor("absent")).toBe(30000);
    expect(m.intervalFor("error")).toBe(30000);
    expect(m.intervalFor(null)).toBe(30000); // unknown is never treated as healthy
  });
});

describe("cadence switches with the herdr status", () => {
  it("present 2 s, absent 30 s, error 30 s, present again 2 s: one sample per scheduled tick", async () => {
    const clock = fakeClock();
    const script = scriptedAdapter(["present", "absent", "error", "present"]);
    const seen: PayloadLive[] = [];
    const monitor = new LiveMonitor({ adapter: script.adapter, onLive: (l) => seen.push(l), schedule: clock.schedule, cancel: clock.cancel });

    await monitor.sample(); // startup classification (not scheduled)
    expect(script.calls()).toBe(1);
    expect(clock.scheduled).toHaveLength(0);
    monitor.begin();
    expect(clock.delays()).toEqual([2000]);

    await fireNext(clock); // -> absent
    expect(clock.delays()).toEqual([2000, 30000]);
    await fireNext(clock); // -> error
    expect(clock.delays()).toEqual([2000, 30000, 30000]);
    await fireNext(clock); // -> present
    expect(clock.delays()).toEqual([2000, 30000, 30000, 2000]);

    expect(script.calls()).toBe(4);
    expect(seen.map((l) => l.status)).toEqual(["present", "absent", "error", "present"]);
    monitor.stop();
  });

  it("with no overrides the monitor uses the adapter constants (the real timers are not exercised here)", async () => {
    const script = scriptedAdapter(["present"]);
    const monitor = new LiveMonitor({ adapter: script.adapter, onLive: () => undefined });
    await monitor.sample();
    monitor.begin();
    monitor.stop(); // cancels the real 2 s timer so nothing outlives the test
    expect(monitor.intervalFor("present")).toBe(POLL_PRESENT_MS);
  });
});

describe("the loop is safe", () => {
  it("a rejecting adapter becomes an error status and never throws out of the loop", async () => {
    const clock = fakeClock();
    const adapter: LiveAdapter = {
      async probe() {
        throw new Error("boom");
      },
      async snapshot(): Promise<LiveSnapshot> {
        throw new Error("boom");
      },
    };
    const seen: PayloadLive[] = [];
    const monitor = new LiveMonitor({ adapter, onLive: (l) => seen.push(l), schedule: clock.schedule, cancel: clock.cancel });
    await expect(monitor.sample()).resolves.toBe("error");
    expect(seen).toEqual([expect.objectContaining({ status: "error", sessions: [], states: {}, unmatched: 0 })]);
    monitor.begin();
    expect(clock.delays()).toEqual([30000]);
    monitor.stop();
  });

  it("stop() cancels the pending tick, and a tick that was in flight schedules nothing after stop", async () => {
    const clock = fakeClock();
    const script = scriptedAdapter(["present", "present"]);
    const monitor = new LiveMonitor({ adapter: script.adapter, onLive: () => undefined, schedule: clock.schedule, cancel: clock.cancel });
    await monitor.sample();
    monitor.begin();
    const pending = clock.scheduled[0];
    monitor.stop();
    expect(pending.cancelled).toBe(true);
    pending.run(); // a stale callback that already fired must not reschedule
    await new Promise((r) => setImmediate(r));
    expect(clock.scheduled.filter((t) => !t.cancelled)).toHaveLength(0);
  });

  it("an in-flight sample that finishes after stop() does not hand a block to the payload", async () => {
    let release: (s: LiveSnapshot) => void = () => undefined;
    const adapter: LiveAdapter = {
      async probe() {
        return "present";
      },
      snapshot: () => new Promise<LiveSnapshot>((resolve) => (release = resolve)),
    };
    const seen: PayloadLive[] = [];
    const monitor = new LiveMonitor({ adapter, onLive: (l) => seen.push(l), schedule: () => null, cancel: () => undefined });
    const pending = monitor.sample();
    monitor.stop();
    release({ status: "present", at: "2026-12-01T00:00:00.000Z", sessions: [], unmatched: 0 });
    await pending;
    expect(seen).toEqual([]);
  });
});
