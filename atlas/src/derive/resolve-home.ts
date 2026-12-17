// Config-home resolution. Precedence (LOCKED):
//   --config-home > PI_ATLAS_CONFIG_HOME > PI_CODING_AGENT_DIR > join(homedir(), ".pi", "agent")
// Pure: nothing is read or written here beyond environment and os.homedir().

import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type ConfigHomeSource = "flag" | "PI_ATLAS_CONFIG_HOME" | "PI_CODING_AGENT_DIR" | "default";

export interface ResolvedConfigHome {
  path: string;
  source: ConfigHomeSource;
}

function expandTilde(p: string, home: string): string {
  if (p === "~") return home;
  if (p.startsWith("~/")) return join(home, p.slice(2));
  return p;
}

export function resolveConfigHome(
  flag: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): ResolvedConfigHome {
  const pick = (value: string | undefined): string | undefined => {
    if (value === undefined) return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  };
  const fromFlag = pick(flag);
  if (fromFlag) return { path: resolve(expandTilde(fromFlag, home)), source: "flag" };
  const fromAtlas = pick(env.PI_ATLAS_CONFIG_HOME);
  if (fromAtlas) return { path: resolve(expandTilde(fromAtlas, home)), source: "PI_ATLAS_CONFIG_HOME" };
  const fromEngine = pick(env.PI_CODING_AGENT_DIR);
  if (fromEngine) return { path: resolve(expandTilde(fromEngine, home)), source: "PI_CODING_AGENT_DIR" };
  return { path: join(home, ".pi", "agent"), source: "default" };
}
