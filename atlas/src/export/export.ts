// `pi-atlas export` (STRATEGY §4.11, AC-10 delivery). Writes exactly ONE self-contained HTML file to the
// user's explicit --out path. Nothing else is written: no tmp files, no config-home writes. Everything is built
// in memory, the self-contained check runs before the single write, and a failure before that writes nothing.
//
// Pipeline: derive (validation never throws) -> layoutTopologyAsync (default tier ladder, or forced) ->
// buildPayload -> one live snapshot (or omitted) -> HTML -> self-contained check -> write.
// Validation errors degrade the render the same way serve does: the file is still written and the outcome
// carries exitCode 1 with the issues, mirroring `pi-atlas derive`.

import { statSync, existsSync, accessSync, constants as fsConstants, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { deriveTopology, type DeriveResult } from "../derive/index";
import { layoutTopologyAsync } from "../layout/index";
import { createServeLiveAdapter } from "../live/serve";
import type { LiveAdapter, LiveSnapshot } from "../live/adapter";
import { buildPayload, type Payload } from "../shared/payload";
import type { ValidationIssue } from "../shared/topology";
import { DEFAULT_EXPORT_WEB_DIST, fontFaceCss, readWebBundle } from "./assets";
import { composeLive, exportHeaderCopy, omittedLive, type ExportLive } from "./live";
import { assertSelfContained, jsonForScript, renderExportHtml } from "./html";

/** Hard cap on the raw size of one export (S0 budget). Exceeding it is an internal failure. */
export const EXPORT_SIZE_CAP_BYTES = 1_500_000;

export class ExportUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportUsageError";
  }
}

export type ExportTier = "T0" | "T1" | "T2";

export interface ExportOptions {
  /** Resolved config home (the CLI resolves it the same way serve and derive do). */
  configHome: string;
  /** Output file path. Relative paths resolve against the working directory. */
  out: string;
  mcpEvidencePath?: string;
  /** Force a tier. Omitted means the default tier ladder. */
  tier?: ExportTier;
  /** `false` omits the live block entirely (`--no-live`). Default true: one snapshot at export time. */
  live?: boolean;
  /** Live adapter. Defaults to the read-only herdr adapter with process.env discovery. Tests inject a fake. */
  liveAdapter?: LiveAdapter;
  /** Built SPA directory. Defaults to web/dist. */
  webDist?: string;
  /** Clock injection for generated_at and the snapshot time fallback. */
  now?: () => Date;
}

export interface ExportOutcome {
  out: string;
  /** Raw bytes of the written file (UTF-8). */
  bytes: number;
  /** gzip(level 9) size, for the size report. */
  gzipBytes: number;
  tier: "T0" | "T1" | "T2";
  liveStatus: ExportLive["status"];
  /** Header copy shown in the export. */
  stamp: string;
  issues: ValidationIssue[];
  /** 0 clean; 1 validation errors (file still written, degraded render). */
  exitCode: 0 | 1;
}

/** Title copy for the document. */
const TITLE = "pi-atlas · export";

/**
 * Usage checks that must pass before any work: --out must name a writable file in an existing directory.
 * Nothing is created. Throws ExportUsageError with a message the CLI prints.
 */
export function checkOutPath(out: string): string {
  const target = resolve(out);
  if (existsSync(target)) {
    if (statSync(target).isDirectory()) throw new ExportUsageError(`--out names a directory, not a file: ${out}`);
    try {
      accessSync(target, fsConstants.W_OK);
    } catch {
      throw new ExportUsageError(`--out is not writable: ${out}`);
    }
    return target;
  }
  const dir = dirname(target);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new ExportUsageError(`parent directory of --out does not exist: ${dirname(out)}`);
  }
  try {
    accessSync(dir, fsConstants.W_OK);
  } catch {
    throw new ExportUsageError(`parent directory of --out is not writable: ${dirname(out)}`);
  }
  return target;
}

/** Payload as embedded in an export: the derived payload with the export live block in place of absentLive. */
export type ExportPayload = Omit<Payload, "live"> & { live: ExportLive };

/** Pure assembly of the export payload from derive output and the layout result. No I/O. */
export function assemblePayload(derived: DeriveResult, generatedAt: string, layout: Parameters<typeof buildPayload>[2], live: ExportLive): ExportPayload {
  const payload = buildPayload(derived, generatedAt, layout);
  return { ...payload, live };
}

/** Takes one live snapshot through the adapter, or omits it. A failing adapter degrades to the error status. */
async function takeLive(adapter: LiveAdapter | null): Promise<ExportLive> {
  if (adapter === null) return omittedLive();
  let snapshot: LiveSnapshot;
  try {
    snapshot = await adapter.snapshot();
  } catch {
    snapshot = { status: "error", at: new Date().toISOString(), sessions: [], unmatched: 0 };
  }
  return composeLive(snapshot);
}

/** Export one file. Throws ExportUsageError for bad options and ExportAssetError for a bad web bundle (both before any work). */
export async function runExport(opts: ExportOptions): Promise<ExportOutcome> {
  const target = checkOutPath(opts.out);
  const bundle = readWebBundle(opts.webDist ?? DEFAULT_EXPORT_WEB_DIST);
  const fontCss = fontFaceCss();
  const now = opts.now ?? (() => new Date());

  const derived = deriveTopology(opts.configHome, { mcpToolEvidencePath: opts.mcpEvidencePath });
  const laid = await layoutTopologyAsync(derived.topology, { forceTier: opts.tier });
  // Roster-level live (D-A amendment, 2026-12-01): the export joins subagent run artifacts to roster stations,
  // so the exported map lights up the same states the served map shows. Station ids come from the derived
  // topology (read-only; the runs root is scanned at snapshot time only).
  const liveAdapter = opts.live === false
    ? null
    : (opts.liveAdapter ?? createServeLiveAdapter({ env: process.env, stationIds: () => derived.topology.agents.map((a) => a.id) }));
  const live = await takeLive(liveAdapter);
  const payload = assemblePayload(derived, now().toISOString(), laid.payload, live);

  const html = renderExportHtml({
    fontCss,
    bundleCss: bundle.css,
    bundleJs: bundle.js,
    payloadJson: jsonForScript(payload),
    stamp: exportHeaderCopy(live),
    title: TITLE,
  });
  assertSelfContained(html);

  const bytes = Buffer.byteLength(html, "utf8");
  if (bytes > EXPORT_SIZE_CAP_BYTES) {
    throw new Error(`export is ${bytes} bytes, over the ${EXPORT_SIZE_CAP_BYTES}-byte cap`);
  }

  try {
    writeFileSync(target, html, "utf8");
  } catch (err) {
    // A race or a permission change after checkOutPath: a usage problem, not an internal failure.
    const code = (err as NodeJS.ErrnoException)?.code ?? "unknown";
    throw new ExportUsageError(`cannot write --out (${code}): ${opts.out}`);
  }

  return {
    out: opts.out,
    bytes,
    gzipBytes: gzipSync(Buffer.from(html, "utf8"), { level: 9 }).length,
    tier: laid.tier,
    liveStatus: live.status,
    stamp: exportHeaderCopy(live),
    issues: derived.verification.issues,
    exitCode: derived.verification.errorCount > 0 ? 1 : 0,
  };
}
