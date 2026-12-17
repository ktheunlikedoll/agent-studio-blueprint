#!/usr/bin/env node
// pi-atlas CLI. derive prints the topology; serve runs the GET-only loopback server (STRATEGY §4.11).
//
//   pi-atlas derive [--config-home <path>] [--mcp-evidence <file.json>] [--json]
//   pi-atlas serve  [--config-home <path>] [--mcp-evidence <file.json>] [--port N] [--dev <webDistPath>] [--tier t0|t1|t2]
//   pi-atlas layout [--config-home <path>] [--mcp-evidence <file.json>] [--tier t0|t1|t2] [--trunk-sharing | --no-trunk-sharing]
//   pi-atlas export --out <file.html> [--config-home <path>] [--mcp-evidence <file.json>] [--tier t1|t2] [--no-live]
//
// Exit codes: 0 clean; 1 validation errors (derive: topology still printed, issues on stderr; export: the
//             degraded file is still written, issues on stderr);
//             2 usage, config-home, port, output-path or web-bundle problem; 3 unexpected internal failure.
// serve keeps running until SIGINT/SIGTERM and never exits 1 for config errors (it serves the last good payload).
// export writes exactly one file (the --out path) and nothing else; see src/export/export.ts.

import { deriveTopology, resolveConfigHome, ConfigHomeError } from "../src/derive/index";
import { layoutTopologyAsync, type LayoutResult, type LayoutTier } from "../src/layout/index";
import type { DeriveResult } from "../src/derive/index";
import type { ValidationIssue } from "../src/shared/topology";
import { DEFAULT_PORT, DEFAULT_WEB_DIST, startServer, ServeBindError } from "../src/server/index";
import { existsSync } from "node:fs";
import { runExport, ExportUsageError, type ExportOutcome } from "../src/export/export";
import { ExportAssetError } from "../src/export/assets";

const USAGE = `usage: pi-atlas derive [--config-home <path>] [--mcp-evidence <file.json>] [--json]
       pi-atlas serve  [--config-home <path>] [--mcp-evidence <file.json>] [--port <n>] [--dev <webDistPath>] [--tier t0|t1|t2]
       pi-atlas layout [--config-home <path>] [--mcp-evidence <file.json>] [--tier t0|t1|t2] [--trunk-sharing | --no-trunk-sharing]
       pi-atlas export --out <file.html> [--config-home <path>] [--mcp-evidence <file.json>] [--tier t1|t2] [--no-live]

config home precedence: --config-home > PI_ATLAS_CONFIG_HOME > PI_CODING_AGENT_DIR > ~/.pi/agent
--mcp-evidence  optional JSON of MCP tool names per server: {"<server>": ["tool", ...]}
--json          derive only: print the JSON summary on stdout (issues always go to stderr)
--port          serve only: loopback port (default ${DEFAULT_PORT}; 0 picks a free port)
--dev           serve only: web bundle directory to serve (default: web/dist in this repo)
--tier          layout: force t0 (octilinear) or t1 (orthogonal); a failing forced tier falls back to t2 (list).
                serve: force t0, t1 or t2 for every (re)derive (diagnostics/tests; default: the tier ladder).
                export: t1 or t2 only
--trunk-sharing     layout only (default ON): arms bound for the same bar may share trunk segments (E1, approved).
--no-trunk-sharing  layout only: plan-as-written separation rule (measurement mode)
--out           export only: the single HTML file to write (required; nothing else is written)
--no-live       export only: omit the live block (no herdr snapshot is taken)`;

interface Args {
  command: string | undefined;
  configHome: string | undefined;
  mcpEvidence: string | undefined;
  port: string | undefined;
  dev: string | undefined;
  tier: string | undefined;
  out: string | undefined;
  noLive: boolean;
  json: boolean;
  /** layout only: undefined = default (trunk sharing on); true/false = explicit flag. */
  trunkSharing: boolean | undefined;
  help: boolean;
  error: string | null;
}

const VALUE_OPTIONS = new Set(["--config-home", "--mcp-evidence", "--port", "--dev", "--tier", "--out"]);

function parseArgs(argv: string[]): Args {
  const args: Args = {
    command: undefined,
    configHome: undefined,
    mcpEvidence: undefined,
    port: undefined,
    dev: undefined,
    tier: undefined,
    out: undefined,
    noLive: false,
    json: false,
    trunkSharing: undefined,
    help: false,
    error: null,
  };
  // The first usage error wins; later tokens never overwrite it.
  const fail = (message: string) => {
    if (args.error === null) args.error = message;
  };
  const rest = [...argv];
  while (rest.length > 0) {
    const token = rest.shift()!;
    if (token === "--help" || token === "-h") args.help = true;
    else if (token === "--json") args.json = true;
    else if (token === "--no-live") args.noLive = true;
    else if (token === "--trunk-sharing") args.trunkSharing = true;
    else if (token === "--no-trunk-sharing") args.trunkSharing = false;
    else if (VALUE_OPTIONS.has(token)) {
      const value = rest.shift();
      if (value === undefined || value.startsWith("--")) {
        fail(`${token} needs a value`);
      } else if (token === "--config-home") args.configHome = value;
      else if (token === "--mcp-evidence") args.mcpEvidence = value;
      else if (token === "--port") args.port = value;
      else if (token === "--tier") args.tier = value;
      else if (token === "--out") args.out = value;
      else args.dev = value;
    } else if (token.startsWith("--")) fail(`unknown option ${token}`);
    else if (args.command === undefined) args.command = token;
    else fail(`unexpected argument ${token}`);
  }
  return args;
}

function summarise(result: DeriveResult, source: string) {
  const { topology, verification, omissions, hashes } = result;
  return {
    configHomeSource: source,
    schemaVersion: topology.schemaVersion,
    routes: topology.routes.map((r) => ({
      id: r.id,
      order: r.order,
      kind: r.kind,
      name: r.name,
      empty: r.empty,
      stationCount: r.stationCount,
      expressCount: r.expressCount,
      modelMixLine: r.modelMixLine,
    })),
    interchanges: topology.interchanges.map((i) => ({
      id: i.id,
      kind: i.kind,
      name: i.name,
      agentCount: i.agentCount,
      routeIds: i.routeIds,
    })),
    omissions,
    parity: {
      status: verification.parity.status,
      matched: verification.parity.matched,
      mismatchCount: verification.parity.mismatches.length,
      mismatches: verification.parity.mismatches,
      reason: verification.parity.reason ?? null,
      rosterRows: verification.parity.rosterRows,
      derivedRows: verification.parity.derivedRows,
    },
    mcp: verification.mcp,
    issueCounts: { errors: verification.errorCount, warnings: verification.warningCount, infos: verification.infoCount },
    agentCount: topology.agents.filter((a) => a.kind === "custom").length,
    hashes,
  };
}

function printHuman(result: DeriveResult, source: string): void {
  const { topology, verification, omissions, hashes } = result;
  const lines: string[] = [];
  lines.push(`pi-atlas derive · config home from ${source}`);
  lines.push("");
  lines.push("routes");
  for (const r of topology.routes) {
    const tag = r.empty ? " (empty, not drawn)" : "";
    lines.push(`  ${r.id.padEnd(3)} ${r.name.padEnd(18)} ${String(r.stationCount).padStart(3)} stations · ${r.expressCount} express · ${r.modelMixLine}${tag}`);
  }
  lines.push("");
  lines.push(`interchanges (${topology.interchanges.length})`);
  for (const i of topology.interchanges) {
    lines.push(`  ${i.id} · ${i.agentCount}  (${i.kind} ${i.name}; routes ${i.routeIds.join(", ")})`);
  }
  lines.push("");
  lines.push("omissions");
  lines.push(`  who commands whom: declared in department READMEs, not in config. Not drawn.`);
  lines.push(`  ${omissions.singleDeptSkills} single-department skills hidden`);
  lines.push(`  ${omissions.singleDeptMcp} single-department MCP servers hidden`);
  lines.push(`  ${omissions.definedUnused} skills or MCP servers defined but used by no agent (not drawn)`);
  lines.push(`  ${omissions.unreadableFiles} config files could not be read`);
  lines.push("");
  const p = verification.parity;
  const parityText =
    p.status === "not_run" ? `not_run (${p.reason})` : `${p.status} (matched ${p.matched}, mismatches ${p.mismatches.length})`;
  lines.push(`roster parity: ${parityText}`);
  lines.push(`mcp tool evidence: ${verification.mcp.evidence}; probed ${verification.mcp.probedServers.length}, unprobed ${verification.mcp.unprobedServers.length}`);
  lines.push(`issues: ${verification.errorCount} error(s), ${verification.warningCount} warning(s), ${verification.infoCount} info(s)`);
  lines.push("");
  lines.push(`H_struct ${hashes.hStruct}`);
  lines.push(`H_full   ${hashes.hFull}`);
  process.stdout.write(lines.join("\n") + "\n");
}

function printIssues(issues: ValidationIssue[]): void {
  if (issues.length === 0) return;
  const ordered = [...issues].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1));
  for (const i of ordered) {
    const where = i.provenance ? ` [${i.provenance}]` : "";
    process.stderr.write(`${i.severity.toUpperCase()} ${i.code}: ${i.message}${where}\n`);
  }
}

function summariseLayout(result: LayoutResult, source: string) {
  const g = result.payload.geometry;
  const { station, lane } = result.stats;
  const listed = Object.values(result.payload.stations).filter((s) => s.list_only).length;
  return {
    configHomeSource: source,
    tier: result.tier,
    reason: result.reason,
    forced: result.forced,
    forcedHonoured: result.forcedHonoured,
    columnOrder: result.stats.columnOrder,
    elk: result.stats.elk,
    bars: result.stats.bars,
    barsCapped: result.stats.barsCapped,
    trunkSharing: result.stats.trunkSharing,
    ladder: {
      t0: result.stats.ladder.t0 && { reason: result.stats.ladder.t0.reason, station: result.stats.ladder.t0.station.routed, lane: result.stats.ladder.t0.lane.routed },
      t1: result.stats.ladder.t1 && { reason: result.stats.ladder.t1.reason, station: result.stats.ladder.t1.station.routed, lane: result.stats.ladder.t1.lane.routed },
    },
    barColumns: result.stats.barColumns,
    arms: {
      station: station && { requested: station.requested, routed: station.routed, failed: station.failed.length },
      lane: lane && { requested: lane.requested, routed: lane.routed, failed: lane.failed.length },
    },
    crossings: g ? { station: g.crossings.station.length, lane: g.crossings.lane.length } : null,
    labelsInList: listed,
    geometry: g
      ? { width: g.width, height: g.height, bar_columns: g.bar_columns, labels_in_list: g.labels_in_list, arm_sets: g.arm_sets }
      : null,
    timingsMs: { total: result.stats.totalMs, route: result.stats.routeMs },
  };
}

function parsePort(raw: string | undefined): number | null {
  if (raw === undefined) return DEFAULT_PORT;
  if (!/^\d{1,5}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 0 && n <= 65535 ? n : null;
}

/** Resolves when serve has started (and keeps the process alive). Returns an exit code only on failure. */
async function serve(args: Args, sourceLabel: string, configHome: string): Promise<number | null> {
  const port = parsePort(args.port);
  if (port === null) {
    process.stderr.write(`pi-atlas: --port must be an integer 0-65535\n${USAGE}\n`);
    return 2;
  }
  const webDist = args.dev ?? DEFAULT_WEB_DIST;
  const tier = args.tier === undefined ? undefined : args.tier.toUpperCase();
  if (tier !== undefined && tier !== "T0" && tier !== "T1" && tier !== "T2") {
    process.stderr.write(`pi-atlas: --tier must be t0, t1 or t2\n${USAGE}\n`);
    return 2;
  }
  if (!existsSync(`${webDist}/index.html`)) {
    process.stderr.write(`pi-atlas: web bundle not found at ${webDist} (run: npm run build:web); API will serve, page will not\n`);
  }
  try {
    const running = await startServer({
      configHome,
      mcpEvidence: args.mcpEvidence,
      port,
      webDist,
      forceTier: tier as LayoutTier | undefined,
      log: (line) => process.stdout.write(`${line}\n`),
    });
    process.stdout.write(`pi-atlas serve · ${running.url} · config home from ${sourceLabel} · loopback only\n`);
    const shutdown = () => {
      void running.close().then(() => process.exit(0));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return null;
  } catch (err) {
    if (err instanceof ConfigHomeError) {
      process.stderr.write(`pi-atlas: ${err.message} (config home from ${sourceLabel})\n`);
      return 2;
    }
    if (err instanceof ServeBindError) {
      process.stderr.write(`pi-atlas: ${err.message}\n`);
      return 2;
    }
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EADDRINUSE" || code === "EACCES") {
      process.stderr.write(`pi-atlas: port ${port} unavailable (${code})\n`);
      return 2;
    }
    process.stderr.write(`pi-atlas: internal failure: ${err instanceof Error ? err.message : String(err)}\n`);
    return 3;
  }
}

/** One self-contained HTML file at --out. Degraded render on validation errors (exit 1), never a crash. */
async function exportCommand(args: Args, sourceLabel: string, configHome: string): Promise<number> {
  if (args.out === undefined) {
    process.stderr.write(`pi-atlas: export needs --out <file.html>\n${USAGE}\n`);
    return 2;
  }
  const tier = args.tier === undefined ? undefined : args.tier.toUpperCase();
  if (tier !== undefined && tier !== "T1" && tier !== "T2") {
    process.stderr.write(`pi-atlas: --tier must be t1 or t2\n${USAGE}\n`);
    return 2;
  }
  try {
    const outcome: ExportOutcome = await runExport({
      configHome,
      out: args.out,
      mcpEvidencePath: args.mcpEvidence,
      tier: tier as "T1" | "T2" | undefined,
      live: !args.noLive,
    });
    printIssues(outcome.issues);
    process.stdout.write(
      `pi-atlas export · wrote ${outcome.out} · ${outcome.bytes} bytes (gzip ${outcome.gzipBytes}) · tier ${outcome.tier} · ${outcome.stamp} · config home from ${sourceLabel}\n`,
    );
    return outcome.exitCode;
  } catch (err) {
    if (err instanceof ExportUsageError || err instanceof ExportAssetError) {
      process.stderr.write(`pi-atlas: ${err.message}\n`);
      return 2;
    }
    if (err instanceof ConfigHomeError) {
      process.stderr.write(`pi-atlas: ${err.message} (config home from ${sourceLabel})\n`);
      return 2;
    }
    process.stderr.write(`pi-atlas: internal failure: ${err instanceof Error ? err.message : String(err)}\n`);
    return 3;
  }
}

async function main(argv: string[]): Promise<number | null> {
  const args = parseArgs(argv);
  if (args.help || args.command === undefined) {
    process.stdout.write(USAGE + "\n");
    return args.help ? 0 : 2;
  }
  if (args.error) {
    process.stderr.write(`pi-atlas: ${args.error}\n${USAGE}\n`);
    return 2;
  }
  if (args.command !== "derive" && args.command !== "serve" && args.command !== "layout" && args.command !== "export") {
    process.stderr.write(`pi-atlas: unknown command '${args.command}'\n${USAGE}\n`);
    return 2;
  }
  if (args.trunkSharing !== undefined && args.command !== "layout") {
    process.stderr.write(`pi-atlas: --trunk-sharing / --no-trunk-sharing apply to layout only\n${USAGE}\n`);
    return 2;
  }

  const resolved = resolveConfigHome(args.configHome);
  const sourceLabel = resolved.source;

  if (args.command === "serve") return serve(args, sourceLabel, resolved.path);

  if (args.command === "export") return exportCommand(args, sourceLabel, resolved.path);

  if (args.command === "layout") {
    const tier = args.tier === undefined ? undefined : args.tier.toUpperCase();
    if (tier !== undefined && tier !== "T0" && tier !== "T1" && tier !== "T2") {
      process.stderr.write(`pi-atlas: --tier must be t0, t1 or t2\n${USAGE}\n`);
      return 2;
    }
    try {
      const result = deriveTopology(resolved.path, { mcpToolEvidencePath: args.mcpEvidence });
      const laid = await layoutTopologyAsync(result.topology, { forceTier: tier as LayoutTier | undefined, trunkSharing: args.trunkSharing });
      process.stdout.write(JSON.stringify(summariseLayout(laid, sourceLabel), null, 2) + "\n");
      return 0;
    } catch (err) {
      if (err instanceof ConfigHomeError) {
        process.stderr.write(`pi-atlas: ${err.message} (config home from ${sourceLabel})\n`);
        return 2;
      }
      process.stderr.write(`pi-atlas: internal failure: ${err instanceof Error ? err.message : String(err)}\n`);
      return 3;
    }
  }

  try {
    const result = deriveTopology(resolved.path, { mcpToolEvidencePath: args.mcpEvidence });
    printIssues(result.verification.issues);
    if (args.json) {
      process.stdout.write(JSON.stringify(summarise(result, sourceLabel), null, 2) + "\n");
    } else {
      printHuman(result, sourceLabel);
    }
    return result.verification.errorCount > 0 ? 1 : 0;
  } catch (err) {
    if (err instanceof ConfigHomeError) {
      process.stderr.write(`pi-atlas: ${err.message} (config home from ${sourceLabel})\n`);
      return 2;
    }
    process.stderr.write(`pi-atlas: internal failure: ${err instanceof Error ? err.message : String(err)}\n`);
    return 3;
  }
}

main(process.argv.slice(2))
  .then((code) => {
    if (code !== null) process.exitCode = code;
  })
  .catch((err) => {
    process.stderr.write(`pi-atlas: internal failure: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 3;
  });
