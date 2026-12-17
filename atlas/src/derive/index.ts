// Public derivation entry. Pure apart from reading the config home. Never writes.
// Broken config never throws: it yields unreadable entries and config-broken issues.

import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  hashFull,
  hashStruct,
  type Hashes,
  type OmissionCounts,
  type Topology,
  type Verification,
} from "../shared/topology";
import { countOmissions } from "./omit";
import { runParity } from "./parity";
import { normalize } from "./normalize";
import { scanConfigHome, type EvidenceInput } from "./scan";
import { validate } from "./validate";

export type { EvidenceInput } from "./scan";
export { resolveConfigHome, type ResolvedConfigHome, type ConfigHomeSource } from "./resolve-home";

export type DeriveOptions = EvidenceInput;

export interface DeriveResult {
  topology: Topology;
  verification: Verification;
  omissions: OmissionCounts;
  hashes: Hashes;
}

export class ConfigHomeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigHomeError";
  }
}

export function deriveTopology(configHome: string, opts: DeriveOptions = {}): DeriveResult {
  const home = resolve(configHome);
  let isDirectory = false;
  try {
    isDirectory = existsSync(home) && statSync(home).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) throw new ConfigHomeError("config home is not a readable directory");

  const scan = scanConfigHome(home, opts);
  const assembled = normalize(scan);
  const issues = validate(scan, assembled);
  const omissions = countOmissions(assembled.topology);
  const parity = runParity(home, scan);

  const verification: Verification = {
    parity,
    mcp: {
      evidence: scan.evidence.status,
      probedServers: assembled.probedServers,
      unprobedServers: assembled.unprobedServers,
    },
    issues,
    errorCount: issues.filter((i) => i.severity === "error").length,
    warningCount: issues.filter((i) => i.severity === "warning").length,
    infoCount: issues.filter((i) => i.severity === "info").length,
  };

  const topology = assembled.topology;
  const hashes: Hashes = {
    hStruct: hashStruct(topology),
    hFull: hashFull({ topology, verification, omissions }),
  };
  return { topology, verification, omissions, hashes };
}
