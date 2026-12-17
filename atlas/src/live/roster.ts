// Roster-level live source (D-A amendment, the operator 2026-12-01). The herdr source is session-level only: headless
// subagent children never report to herdr, so roster stations never light up from it. This source reads the
// subagent runtime's own run records and joins them to roster stations by exact runtime id.
//
// Read-only. It reads `status.json` in each run directory and nothing else: no events, logs, transcripts or
// session files. Its only call on a process is signal 0 (an existence probe, which delivers no signal). Pure
// except for those reads. Never throws: a missing or empty runs root is the empty overlay; an unreadable or
// invalid run is skipped and counted in `unmatched`, the same counter the herdr adapter uses.
//
// "Running now" is the recorded runner's process liveness, not file age. The runtime rewrites status.json on
// activity, but a long silent tool call leaves the file old while the run is alive, so age would call a live run
// dead. Liveness follows pi-subagents' own rule (checkRecordedPidLiveness): a recorded boot id from an earlier
// boot means dead, and a recorded PID namespace that differs from ours means "unknown" unless the probe says dead.

import { readFileSync, readdirSync, readlinkSync, statSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import type { PayloadStationState } from "../shared/payload";
import { codeCompare } from "../shared/topology";

/** Directory the subagent runtime writes one run record directory per run into, under its temp root. */
export const RUNS_DIR_NAME = "async-subagent-runs";
/** The runtime's own override for its temp root. Honoured so the atlas reads where the runtime writes. */
export const TEMP_ROOT_ENV = "PI_SUBAGENTS_TEMP_ROOT";
/** The per-run header: names the agent and carries lifecycle state, pid and boot identity. */
export const STATUS_FILE = "status.json";
/** A real status file is tens of KB. Anything larger is treated as corrupt, so one read stays bounded. */
export const MAX_STATUS_BYTES = 16 * 1024 * 1024;

export type PidLiveness = "alive" | "dead" | "unknown";

/** Process and machine facts the liveness rule needs. Injected so tests never depend on the real machine. */
export interface RunnerProbe {
  /** This process's PID namespace, e.g. `pid:[4026531836]`. Undefined off Linux. */
  scope(): string | undefined;
  /** This machine's boot id. Undefined where it cannot be read. */
  bootId(): string | undefined;
  /** Existence probe for one pid. `verified` means the recorded and observed PID namespaces match. */
  pid(pid: number, verified: boolean): PidLiveness;
}

export interface RunsRootContext {
  env: Readonly<Record<string, string | undefined>>;
  /** `process.getuid()`, undefined where the platform has none. */
  uid: number | undefined;
  tmp: string;
  /** Username lookup, used only where there is no uid. Called lazily. */
  username: () => string | undefined;
}

/**
 * The runs root for an environment. Mirrors the runtime's own temp-root rule: `PI_SUBAGENTS_TEMP_ROOT` when set,
 * else `<tmp>/pi-subagents-<scope>` where the scope is `uid-<uid>` (or `user-<name>` / `shared` without a uid).
 * Never derived from the config home: the runtime's records live under the temp root, not under the owner's config.
 */
export function runsRootFor(context: RunsRootContext): string {
  const configured = context.env[TEMP_ROOT_ENV]?.trim();
  const tempRoot = configured ? resolve(configured) : join(context.tmp, `pi-subagents-${scopeId(context)}`);
  return join(tempRoot, RUNS_DIR_NAME);
}

/** The runs root on this machine. Tests pass an explicit root instead. */
export function defaultRunsRoot(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return runsRootFor({ env, uid: process.getuid?.(), tmp: tmpdir(), username: safeUsername });
}

function scopeId(context: RunsRootContext): string {
  if (context.uid !== undefined) return `uid-${context.uid}`;
  for (const key of ["USERNAME", "USER", "LOGNAME"]) {
    const value = context.env[key];
    if (value) return `user-${sanitizeSegment(value)}`;
  }
  const name = context.username();
  if (name) return `user-${sanitizeSegment(name)}`;
  return "shared";
}

function sanitizeSegment(value: string): string {
  return value.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "unknown";
}

function safeUsername(): string | undefined {
  try {
    return userInfo().username || undefined;
  } catch {
    return undefined;
  }
}

/** The real probe: Linux PID namespace and boot id from procfs, pid existence by signal 0. */
export function systemRunnerProbe(): RunnerProbe {
  const linux = process.platform === "linux";
  return {
    scope: () => (linux ? readOptional(() => readlinkSync("/proc/self/ns/pid", "utf8").trim()) : undefined),
    bootId: () => (linux ? readOptional(() => readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()) : undefined),
    pid: signalZeroLiveness,
  };
}

function readOptional(read: () => string): string | undefined {
  try {
    return read() || undefined;
  } catch {
    return undefined;
  }
}

/** Signal 0 delivers nothing; it only asks whether the pid exists. A zombie is dead when the namespace is verified. */
function signalZeroLiveness(pid: number, verified: boolean): PidLiveness {
  try {
    process.kill(pid, 0);
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ESRCH" ? "dead" : "unknown";
  }
  if (verified && process.platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const close = stat.lastIndexOf(") ");
      if (close >= 0 && stat[close + 2] === "Z") return "dead";
    } catch {
      // procfs unavailable: keep the signal-0 answer.
    }
  }
  return "alive";
}

/** The facts from one run record that decide one step's state. */
export interface StepFacts {
  /** The run's own `state`. */
  runState: string | null;
  /** The step's `status`. */
  stepStatus: string;
  /** The step's `activityState` (or the run's, when the step has none). */
  activityState: string | null;
}

/**
 * One step to one station state. LOCKED table (see tests/live/roster.test.ts):
 *   step running, run running, runner alive, needs_attention   -> blocked
 *   step running, run running, runner alive                    -> running
 *   step running, but the run has ended, or the runner is gone or unverifiable -> unknown (stale-unterminated)
 *   step complete | completed | stopped                        -> idle
 *   step failed, or any other status                           -> unknown
 * `liveness` is asked only for a step that claims to be running, so terminal records cost no probe.
 */
export function classifyStep(facts: StepFacts, liveness: () => PidLiveness): PayloadStationState {
  if (facts.stepStatus === "running") {
    if (facts.runState !== "running") return "unknown";
    if (liveness() !== "alive") return "unknown";
    return facts.activityState === "needs_attention" ? "blocked" : "running";
  }
  if (facts.stepStatus === "complete" || facts.stepStatus === "completed" || facts.stepStatus === "stopped") return "idle";
  return "unknown";
}

/** One readable step: the artifact agent name, its state, and when it started (ms; 0 when unknown). */
export interface RunObservation {
  /** The artifact agent name. Joined to a station by exact id only. */
  agent: string;
  /** The run directory name (the runId). Only used to break ties. */
  runId: string;
  state: PayloadStationState;
  /** True while the run is live now: state running or blocked. */
  live: boolean;
  startedAt: number;
}

export interface RosterScan {
  observations: RunObservation[];
  /** Runs that could not be read or validated, plus steps that carry no usable agent name or status. */
  skipped: number;
}

/**
 * Every readable step under the runs root. Roster-independent. A missing, empty or unreadable root yields the
 * empty scan. Dot-prefixed entries are the runtime's own bookkeeping (`.active-runs`, `.terminal-runs`), not runs,
 * so they are neither read nor counted. Plain files at the root are not runs and are ignored.
 */
export function scanRuns(runsRoot: string, probe: RunnerProbe): RosterScan {
  const scan: RosterScan = { observations: [], skipped: 0 };
  let names: string[];
  try {
    names = readdirSync(runsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort(codeCompare);
  } catch {
    return scan;
  }
  const observed = { scope: probe.scope(), bootId: probe.bootId() };
  for (const name of names) readRun(join(runsRoot, name), name, probe, observed, scan);
  return scan;
}

interface ObservedMachine {
  scope: string | undefined;
  bootId: string | undefined;
}

function readRun(dir: string, name: string, probe: RunnerProbe, observed: ObservedMachine, scan: RosterScan): void {
  const record = readStatus(join(dir, STATUS_FILE), name);
  if (record === null) {
    scan.skipped += 1;
    return;
  }
  const steps = Array.isArray(record.steps) ? record.steps : null;
  if (steps === null || steps.length === 0) {
    scan.skipped += 1;
    return;
  }
  const runState = nonEmpty(record.state);
  const runStart = finite(record.startedAt);
  const runActivity = nonEmpty(record.activityState);
  let probed: PidLiveness | undefined;
  const liveness = (): PidLiveness => (probed ??= recordedLiveness(record, observed, probe));

  for (const raw of steps) {
    const step = asRecord(raw);
    const agent = step ? nonEmpty(step.agent) : null;
    const status = step ? nonEmpty(step.status) : null;
    if (step === null || agent === null || status === null) {
      scan.skipped += 1;
      continue;
    }
    const state = classifyStep({ runState, stepStatus: status, activityState: nonEmpty(step.activityState) ?? runActivity }, liveness);
    scan.observations.push({
      agent,
      runId: name,
      state,
      live: state === "running" || state === "blocked",
      startedAt: finite(step.startedAt) ?? runStart ?? 0,
    });
  }
}

/** The run's status record, or null when the file is missing, oversized, not JSON, or not the run it sits in. */
function readStatus(path: string, name: string): Record<string, unknown> | null {
  try {
    const info = statSync(path);
    if (!info.isFile() || info.size > MAX_STATUS_BYTES) return null;
    const record = asRecord(JSON.parse(readFileSync(path, "utf8")));
    if (record === null || record.runId !== name) return null;
    return record;
  } catch {
    return null;
  }
}

/** Mirror of pi-subagents' checkRecordedPidLiveness. A pid that is not a positive integer can never be probed. */
function recordedLiveness(record: Record<string, unknown>, observed: ObservedMachine, probe: RunnerProbe): PidLiveness {
  const pid = record.pid;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return "unknown";
  const recordedScope = nonEmpty(record.pidNamespaceScope) ?? undefined;
  const recordedBoot = nonEmpty(record.bootId) ?? undefined;
  if (recordedScope === observed.scope && recordedBoot !== undefined && observed.bootId !== undefined && recordedBoot !== observed.bootId) {
    return "dead";
  }
  const scopeMismatch = recordedScope !== undefined && recordedScope !== observed.scope;
  const verified = recordedScope !== undefined && recordedScope === observed.scope;
  const liveness = probe.pid(pid, verified);
  return liveness === "dead" && scopeMismatch ? "unknown" : liveness;
}

/** The roster overlay: station id -> state, plus the unmatched count. Keys are sorted. */
export interface RosterOverlay {
  states: Record<string, PayloadStationState>;
  /** Skipped runs and steps, plus steps naming an agent that is not a roster station. */
  unmatched: number;
}

export function emptyRosterOverlay(): RosterOverlay {
  return { states: {}, unmatched: 0 };
}

/**
 * The join. An observation joins a station only when its agent name equals the station id exactly: no suffix,
 * prefix or bare-name guessing, and `#n` collision ids never match. Any other observation is unmatched.
 */
export function joinRoster(scan: RosterScan, stationIds: ReadonlySet<string>): RosterOverlay {
  let unmatched = scan.skipped;
  const byStation = new Map<string, RunObservation[]>();
  for (const obs of scan.observations) {
    if (!stationIds.has(obs.agent)) {
      unmatched += 1;
      continue;
    }
    const list = byStation.get(obs.agent);
    if (list) list.push(obs);
    else byStation.set(obs.agent, [obs]);
  }
  const states: Record<string, PayloadStationState> = {};
  for (const id of [...byStation.keys()].sort(codeCompare)) states[id] = decideStation(byStation.get(id)!);
  return { states, unmatched };
}

/**
 * One station's state from its observations. A live run wins over any finished one (a run in progress is the
 * current truth). Among the live runs, or among all runs when none is live, the one that started last decides;
 * ties break on runId. Deterministic for the same records.
 */
export function decideStation(observations: readonly RunObservation[]): PayloadStationState {
  const live = observations.filter((o) => o.live);
  const pool = live.length > 0 ? live : observations;
  let newest = pool[0]!;
  for (const o of pool) {
    if (o.startedAt > newest.startedAt || (o.startedAt === newest.startedAt && codeCompare(o.runId, newest.runId) < 0)) newest = o;
  }
  return newest.state;
}

export interface RosterSourceOptions {
  /** Explicit runs root. Tests pass one. Default: derived from `env` (defaultRunsRoot). */
  runsRoot?: string;
  env?: Readonly<Record<string, string | undefined>>;
  probe?: RunnerProbe;
  /** Roster station ids. Read on every sample, so a re-derive is followed. Throwing means "no roster": the empty overlay. */
  stationIds: () => readonly string[];
}

export interface RosterSource {
  /** One read-only sample. Never throws. */
  read(): RosterOverlay;
}

export function createRosterSource(options: RosterSourceOptions): RosterSource {
  const probe = options.probe ?? systemRunnerProbe();
  return {
    read() {
      try {
        const root = options.runsRoot ?? defaultRunsRoot(options.env ?? process.env);
        const ids = new Set(options.stationIds());
        return joinRoster(scanRuns(root, probe), ids);
      } catch {
        return emptyRosterOverlay();
      }
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
