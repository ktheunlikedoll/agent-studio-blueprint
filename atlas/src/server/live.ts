// Server-owned live poll loop (STRATEGY §4.11, D-A). The adapter has no timers; this loop owns the cadence:
// every POLL_PRESENT_MS while herdr is present, every POLL_ABSENT_MS while it is absent or errored.
// One read-only snapshot per tick, on the adapter's socket only. Nothing here touches the config home.
// Never throws: a failed sample becomes status "error" and the loop keeps running.

import { POLL_ABSENT_MS, POLL_PRESENT_MS, type LiveAdapter, type LiveSnapshot, type LiveStatus } from "../live/adapter";
import { composeServeLive } from "../live/compose";
import type { PayloadLive } from "../shared/payload";

export interface LiveMonitorOptions {
  adapter: LiveAdapter;
  /** Handed every composed live block (one per sample). */
  onLive: (live: PayloadLive) => void;
  /** Cadence while present. Default POLL_PRESENT_MS (2 s). Tests may override. */
  presentMs?: number;
  /** Cadence while absent or errored. Default POLL_ABSENT_MS (30 s). Tests may override. */
  absentMs?: number;
  log?: (line: string) => void;
  now?: () => Date;
  /** Timer injection. Defaults to the global timers; tests drive the cadence without waiting. */
  schedule?: (run: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

export class LiveMonitor {
  private status: LiveStatus | null = null;
  private handle: unknown = null;
  private stopped = false;
  private readonly presentMs: number;
  private readonly absentMs: number;
  private readonly log: (line: string) => void;
  private readonly now: () => Date;
  private readonly schedule: (run: () => void, ms: number) => unknown;
  private readonly cancel: (handle: unknown) => void;

  constructor(private readonly opts: LiveMonitorOptions) {
    this.presentMs = opts.presentMs ?? POLL_PRESENT_MS;
    this.absentMs = opts.absentMs ?? POLL_ABSENT_MS;
    this.log = opts.log ?? (() => undefined);
    this.now = opts.now ?? (() => new Date());
    this.schedule = opts.schedule ?? ((run, ms) => setTimeout(run, ms));
    this.cancel = opts.cancel ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  /** Cadence for a status: present is fast; absent and error are slow. Unknown is never treated as healthy. */
  intervalFor(status: LiveStatus | null): number {
    return status === "present" ? this.presentMs : this.absentMs;
  }

  get lastStatus(): LiveStatus | null {
    return this.status;
  }

  /** One read-only sample: adapter snapshot, composed, handed to `onLive`. Never throws. Returns the status. */
  async sample(): Promise<LiveStatus> {
    let snapshot: LiveSnapshot;
    try {
      snapshot = await this.opts.adapter.snapshot();
    } catch {
      snapshot = { status: "error", at: this.now().toISOString(), sessions: [], unmatched: 0 };
    }
    if (this.stopped) return snapshot.status;
    if (snapshot.status !== this.status) {
      this.log(`herdr: ${this.status ?? "unclassified"} -> ${snapshot.status}`);
    }
    this.status = snapshot.status;
    this.opts.onLive(composeServeLive(snapshot));
    return snapshot.status;
  }

  /** Start the cadence after the classifying sample. Call once the server is listening. */
  begin(): void {
    this.scheduleNext();
  }

  stop(): void {
    this.stopped = true;
    if (this.handle !== null) this.cancel(this.handle);
    this.handle = null;
  }

  private scheduleNext(): void {
    if (this.stopped) return;
    this.handle = this.schedule(() => {
      this.handle = null;
      void this.tick();
    }, this.intervalFor(this.status));
  }

  private async tick(): Promise<void> {
    await this.sample();
    this.scheduleNext();
  }
}
