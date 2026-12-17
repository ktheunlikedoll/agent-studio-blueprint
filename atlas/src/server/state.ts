// Holds the current payload snapshot for the server. Re-derives on request from the watcher.
// A failed re-derive (owner mid-edit, a file vanished) keeps the LAST GOOD snapshot and reports the
// error; it never throws into the server loop. The initial derive is allowed to throw (no payload, no serve).
// Read-only: derive reads the config home; nothing here writes.
//
// Stable-position law (STRATEGY §4.7, enforced here): layout runs only when H_struct changes. A model or
// thinking edit keeps H_struct, so the cached PayloadLayout is reused and the geometry is byte-identical.
// Live state never reaches layout: `setLive` rebuilds the payload around the same cached geometry.

import { createHash } from "node:crypto";
import { deriveTopology, type DeriveResult } from "../derive/index";
import { layoutTopologyAsync, type LayoutTier } from "../layout/index";
import { buildPayload, absentLive, describePayload, type Payload, type PayloadLayout, type PayloadLive } from "../shared/payload";
import type { Topology } from "../shared/topology";

/** Deterministic reason code when layout throws. The payload falls back to the list tier (T2, no geometry). */
export const LAYOUT_ERROR_REASON = "layout-error" as const;

export function listFallbackLayout(): PayloadLayout {
  return { tier: "T2", tier_reason: LAYOUT_ERROR_REASON, geometry: null, labels_in_list: 0, routes: {}, stations: {}, bars: {}, arms: [] };
}

/** Layout entry, injectable so tests can count calls (the stable-position proof). Default: the tier ladder. */
export type LayoutFn = (topology: Topology) => Promise<{ payload: PayloadLayout }>;

export interface Snapshot {
  payload: Payload;
  /** Serialized once per snapshot so GETs never re-stringify. */
  body: string;
  /**
   * Strong ETag: `"<H_full>.<live digest>"`. The live digest is part of the validator so a live change (a
   * model-free change the client must see) is never answered with a stale 304. Unchanged live keeps it stable.
   */
  etag: string;
  hStruct: string;
}

export type RefreshOutcome =
  | { ok: true; changed: false }
  | { ok: true; changed: true; hStructChanged: boolean; summary: string }
  | { ok: false; error: string };

export interface PayloadStateOptions {
  mcpEvidencePath?: string;
  now?: () => Date;
  /** Layout entry. Default: `layoutTopologyAsync` with default options (the tier ladder). */
  layout?: LayoutFn;
  /** Tier override for the default layout entry (serve `--tier`, 2026-12-01): diagnostics and tests.
   *  Ignored when an explicit `layout` entry is given. Same semantics as the layout CLI's `--tier`. */
  forceTier?: LayoutTier;
  log?: (line: string) => void;
}

/** What a snapshot is built from. Live is not part of it: live is applied at build time. */
interface Derived {
  result: DeriveResult;
  generatedAt: string;
  layout: PayloadLayout;
}

export class PayloadState {
  private snap: Snapshot | null = null;
  private derived: Derived | null = null;
  private live: PayloadLive = absentLive();
  /** False until the first live observation. The first one is always applied, even when it reads absent. */
  private liveObserved = false;
  private layoutMemo: { hStruct: string; layout: PayloadLayout } | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly layoutFn: LayoutFn;
  private readonly log: (line: string) => void;

  constructor(
    private readonly configHome: string,
    private readonly opts: PayloadStateOptions = {},
  ) {
    this.layoutFn = opts.layout ?? ((topology) => layoutTopologyAsync(topology, { forceTier: opts.forceTier }));
    this.log = opts.log ?? (() => undefined);
  }

  /** Initial derive. Throws if the config home is unusable (the caller decides the exit code). */
  async init(): Promise<string> {
    await this.derive(true);
    return describePayload(this.current.payload);
  }

  /** Re-derive. Keeps the last good snapshot on failure. Unchanged H_full keeps the same snapshot. Serialized. */
  refresh(): Promise<RefreshOutcome> {
    const run = this.chain.then(() => this.derive(false));
    this.chain = run.catch(() => undefined);
    return run;
  }

  /**
   * Apply a composed live block. Rebuilds the payload around the cached geometry (no layout runs).
   * Returns true when the served snapshot changed. An observation with the same content as the current block
   * is a no-op, so `at` marks when the live state last changed and steady herdr keeps its validator (304s).
   */
  setLive(live: PayloadLive): boolean {
    if (this.liveObserved && sameLiveContent(this.live, live)) return false;
    this.liveObserved = true;
    this.live = live;
    if (!this.derived || !this.snap) return false;
    const next = this.build(this.derived);
    if (next.etag === this.snap.etag) return false;
    this.snap = next;
    return true;
  }

  get current(): Snapshot {
    if (!this.snap) throw new Error("payload not derived yet");
    return this.snap;
  }

  private async derive(initial: boolean): Promise<RefreshOutcome> {
    let result: DeriveResult;
    try {
      result = deriveTopology(this.configHome, { mcpToolEvidencePath: this.opts.mcpEvidencePath });
    } catch (err) {
      if (initial) throw err;
      return { ok: false, error: errorText(err) };
    }
    const generatedAt = (this.opts.now ?? (() => new Date()))().toISOString();
    const layout = await this.layoutFor(result);

    const candidate: Derived = { result, generatedAt, layout };
    const previous = this.snap;
    const next = this.build(candidate);
    if (previous && previous.etag === next.etag) return { ok: true, changed: false };
    this.derived = candidate;
    this.snap = next;
    return {
      ok: true,
      changed: true,
      hStructChanged: !previous || previous.hStruct !== next.hStruct,
      summary: describePayload(next.payload),
    };
  }

  /** Layout for this H_struct: cached while H_struct is unchanged, so a model-only edit never re-lays out. */
  private async layoutFor(result: DeriveResult): Promise<PayloadLayout> {
    const hStruct = result.hashes.hStruct;
    if (this.layoutMemo && this.layoutMemo.hStruct === hStruct) return this.layoutMemo.layout;
    let layout: PayloadLayout;
    try {
      layout = (await this.layoutFn(result.topology)).payload;
    } catch (err) {
      this.log(`layout failed (${errorText(err)}): serving the list payload (${LAYOUT_ERROR_REASON})`);
      layout = listFallbackLayout();
    }
    this.layoutMemo = { hStruct, layout };
    return layout;
  }

  private build(d: Derived): Snapshot {
    const { result, generatedAt, layout } = d;
    const payload = buildPayload(result, generatedAt, layout, this.live);
    return {
      payload,
      body: JSON.stringify(payload),
      etag: etagFor(result.hashes.hFull, payload.live),
      hStruct: result.hashes.hStruct,
    };
  }
}

/** Live content, ignoring `at`: the fields the chrome renders and the sessions it lists. */
function sameLiveContent(a: PayloadLive, b: PayloadLive): boolean {
  const pick = (l: PayloadLive) => JSON.stringify({ status: l.status, states: l.states, unmatched: l.unmatched, sessions: l.sessions ?? [] });
  return pick(a) === pick(b);
}

function etagFor(hFull: string, live: PayloadLive): string {
  const digest = createHash("sha256").update(JSON.stringify(live), "utf8").digest("hex").slice(0, 16);
  return `"${hFull}.${digest}"`;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
