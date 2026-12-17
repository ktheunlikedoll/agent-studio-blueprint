// Roster parity (LOCKED): read agents/MODEL-ROSTER.md as a table, never shell out to model-sync
// (its no-flag form overwrites the roster). Key rows by (directory dept, name); builtin names are
// normalised by stripping ` (builtin)` on both sides; compare model and thinking as exact strings;
// a row missing on either side is a mismatch. Nothing is written.

import { codeCompare, type ParityMismatch, type ParityResult } from "../shared/topology";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ROSTER_REL, type ScanResult } from "./scan";

export interface RosterRow {
  dept: string;
  name: string;
  model: string;
  thinking: string;
  line: number;
}

interface DerivedRow {
  dept: string;
  name: string;
  model: string;
  thinking: string;
}

const BUILTIN_SUFFIX = / \(builtin\)$/;

/** Parse the generated roster table. Returns rows plus the line numbers of unparseable table rows. */
export function parseRoster(text: string): { rows: RosterRow[]; badLines: number[] } {
  const rows: RosterRow[] = [];
  const badLines: number[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line.startsWith("|")) return;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length === 4 && cells[0] === "Agent") return; // header
    if (cells.every((c) => /^-+$/.test(c))) return; // separator
    const name = /^`([^`]+)`$/.exec(cells[0] ?? "");
    const model = /^`([^`]*)`$/.exec(cells[2] ?? "");
    if (cells.length !== 4 || !name || !model || cells[1] === "" || cells[1].includes("`")) {
      if (line.startsWith("| `")) badLines.push(index + 1);
      return;
    }
    rows.push({
      dept: cells[1],
      name: name[1].replace(BUILTIN_SUFFIX, ""),
      model: model[1],
      thinking: cells[3],
      line: index + 1,
    });
  });
  return { rows, badLines };
}

/** Derived side: custom agents (dir dept, bare name) plus enabled builtin override rows (model-sync rule). */
export function derivedRows(scan: ScanResult): DerivedRow[] {
  const rows: DerivedRow[] = scan.customAgents.map((c) => ({
    dept: c.dirDept,
    name: c.bare,
    model: c.model,
    thinking: c.thinking,
  }));
  for (const o of scan.settings.overrides) {
    if (o.malformed || o.disabled || o.model === null) continue;
    rows.push({ dept: "builtin", name: o.key, model: o.model, thinking: o.thinking ?? "default" });
  }
  return rows;
}

export function runParity(home: string, scan: ScanResult): ParityResult {
  const rosterAbs = join(home, ROSTER_REL);
  const derived = derivedRows(scan);
  const notRun = (reason: string): ParityResult => ({
    status: "not_run",
    matched: 0,
    mismatches: [],
    reason,
    rosterRows: 0,
    derivedRows: derived.length,
  });

  if (!existsSync(rosterAbs) || !statSync(rosterAbs).isFile()) {
    return notRun(`roster file absent (${ROSTER_REL})`);
  }
  if (!scan.settings.ok) {
    return notRun("settings.json unreadable; builtin rows unknown");
  }
  let text: string;
  try {
    text = readFileSync(rosterAbs, "utf8");
  } catch {
    return notRun(`roster file unreadable (${ROSTER_REL})`);
  }
  const { rows: roster, badLines } = parseRoster(text);
  if (badLines.length > 0) {
    return notRun(`roster has unparseable table row(s) at line ${badLines.join(", ")}`);
  }

  const keyOf = (dept: string, name: string) => `${dept}/${name}`;
  const derivedMap = groupBy(derived.map((r) => ({ key: keyOf(r.dept, r.name), model: r.model, thinking: r.thinking })));
  const rosterMap = groupBy(roster.map((r) => ({ key: keyOf(r.dept, r.name), model: r.model, thinking: r.thinking })));

  const keys = [...new Set([...derivedMap.keys(), ...rosterMap.keys()])].sort(codeCompare);
  const mismatches: ParityMismatch[] = [];
  let matched = 0;
  for (const key of keys) {
    const d = derivedMap.get(key) ?? [];
    const r = rosterMap.get(key) ?? [];
    if (d.length === 0) {
      mismatches.push({ key, kind: "missing-in-derived", roster: pick(r[0]) });
      continue;
    }
    if (r.length === 0) {
      mismatches.push({ key, kind: "missing-in-roster", derived: pick(d[0]) });
      continue;
    }
    if (d.length !== r.length) {
      mismatches.push({ key, kind: "duplicate-key", derived: pick(d[0]), roster: pick(r[0]) });
      continue;
    }
    let rowMatched = true;
    for (let i = 0; i < d.length; i++) {
      const fields: ("model" | "thinking")[] = [];
      if (d[i].model !== r[i].model) fields.push("model");
      if (d[i].thinking !== r[i].thinking) fields.push("thinking");
      if (fields.length > 0) {
        rowMatched = false;
        mismatches.push({ key, kind: "field", fields, derived: pick(d[i]), roster: pick(r[i]) });
      }
    }
    if (rowMatched) matched++;
  }

  return {
    status: mismatches.length === 0 ? "matches" : "mismatch",
    matched,
    mismatches,
    rosterRows: roster.length,
    derivedRows: derived.length,
  };
}

interface Keyed {
  key: string;
  model: string;
  thinking: string;
}

function groupBy(rows: Keyed[]): Map<string, Keyed[]> {
  const map = new Map<string, Keyed[]>();
  for (const row of rows) {
    const list = map.get(row.key) ?? [];
    list.push(row);
    map.set(row.key, list);
  }
  return map;
}

function pick(row: { model: string; thinking: string } | undefined): { model: string; thinking: string } | null {
  return row ? { model: row.model, thinking: row.thinking } : null;
}
