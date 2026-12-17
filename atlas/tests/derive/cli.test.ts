// CLI contract: exit codes, stdout/stderr split, JSON summary fields.
// Runs the real entry point via the project's tsx binary. Fixtures only.

import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { REPO, fixture, makeHome } from "./helpers";

const TSX = join(REPO, "node_modules", ".bin", "tsx");
const CLI = join(REPO, "bin", "pi-atlas.ts");

function run(args: string[]) {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: REPO, encoding: "utf8", timeout: 120_000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe("pi-atlas derive CLI", () => {
  it("config-min: clean run, exit 0, human summary with parity line", () => {
    const r = run(["derive", "--config-home", fixture("config-min")]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/roster parity: matches \(matched 3, mismatches 0\)/);
    expect(r.stdout).toMatch(/issues: 0 error\(s\), 0 warning\(s\), 0 info\(s\)/);
    expect(r.stderr).toBe("");
  });

  it("config-full --json: JSON summary carries model-mix lines, express counts and parity", () => {
    const r = run(["derive", "--config-home", fixture("config-full"), "--json"]);
    const summary = JSON.parse(r.stdout);
    expect(summary.routes.map((x: { id: string }) => x.id)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"]);
    expect(summary.routes[0].modelMixLine).toMatch(/ · /);
    expect(summary.routes.reduce((n: number, x: { expressCount: number }) => n + x.expressCount, 0)).toBe(7);
    expect(summary.parity).toMatchObject({ status: "matches", matched: 55, mismatchCount: 0 });
    expect(summary.interchanges).toHaveLength(10);
    expect(summary.hashes.hStruct).toMatch(/^[0-9a-f]{64}$/);
    expect(summary.issueCounts).toEqual({ errors: 2, warnings: 10, infos: 0 });
  });

  it("config-full: exit 1 because the fixture carries the two designed dangling refs (config-broken class); topology still printed", () => {
    const r = run(["derive", "--config-home", fixture("config-full")]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/ERROR dangling-skill/);
    expect(r.stdout).toMatch(/routes/);
    expect(r.stdout).toMatch(/roster parity: matches/);
  });

  it("config-broken: exit 1, every issue on stderr (errors, warnings and infos), stdout still has the topology", () => {
    const r = run(["derive", "--config-home", fixture("config-broken")]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/ERROR unreadable-file/);
    expect(r.stderr).toMatch(/WARNING empty-package/);
    expect(r.stderr).toMatch(/INFO agent-in-multiple-packages/);
    expect(r.stderr).toMatch(/INFO override-targets-custom-agent/);
    expect(r.stdout).toMatch(/roster parity: not_run/);
    expect(r.stdout).toMatch(/issues: 8 error\(s\), 4 warning\(s\), 2 info\(s\)/);
  });

  it("info-only validation state: exit 0, the INFO line on stderr, and the info count in the summary and JSON", () => {
    // A disabled-only override that matches a packaged custom agent: a documented mechanism, reported as info.
    const home = makeHome({
      "agents/lone-bare.md": "---\nname: lone-bare\npackage: pkgtwo\ndescription: Synthetic fixture agent.\nmodel: fixture-provider/claude-haiku-2\nthinking: high\ntools: read\ninheritProjectContext: false\ninheritSkills: false\nsystemPromptMode: replace\n---\n\nSynthetic body.\n",
      "settings.json": JSON.stringify({ subagents: { agentOverrides: { "lone-bare": { disabled: true } } } }),
    });
    const human = run(["derive", "--config-home", home]);
    expect(human.status).toBe(0);
    expect(human.stderr).toMatch(/^INFO override-targets-custom-agent/);
    expect(human.stderr).not.toMatch(/ERROR|WARNING/);
    expect(human.stdout).toMatch(/issues: 0 error\(s\), 0 warning\(s\), 1 info\(s\)/);
    const json = run(["derive", "--config-home", home, "--json"]);
    expect(json.status).toBe(0);
    expect(JSON.parse(json.stdout).issueCounts).toEqual({ errors: 0, warnings: 0, infos: 1 });
  });

  it("usage problems exit 2 and never print the resolved path", () => {
    const missing = "/nonexistent-pi-atlas-home-for-test";
    const r = run(["derive", "--config-home", missing]);
    expect(r.status).toBe(2);
    expect(r.stderr).not.toContain(missing);
    expect(run(["bogus"]).status).toBe(2);
    expect(run(["derive", "--config-home"]).status).toBe(2);
  });
});
