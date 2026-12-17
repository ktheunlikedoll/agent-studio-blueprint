// Focused edge cases on small synthetic homes (built per test in temp dirs).
// Rules under test: override rule, dangling refs, express token, front-matter strictness,
// symlinks, MCP proof, and the never-crash guarantee.

import { describe, expect, it } from "vitest";
import { symlinkSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigHomeError, deriveTopology } from "../../src/derive/index";
import { agentMd, makeHome } from "./helpers";
import { MODEL_A, MODEL_B } from "./constants";

const codes = (issues: { code: string; severity: string }[], sev?: string) =>
  issues.filter((i) => (sev ? i.severity === sev : true)).map((i) => i.code).sort();

describe("usage and never-crash", () => {
  it("a missing config home is a usage error (ConfigHomeError), not a crash inside the pipeline", () => {
    expect(() => deriveTopology(join(tmpdir(), "pi-atlas-does-not-exist-xyz"))).toThrow(ConfigHomeError);
  });

  it("an empty config home derives cleanly: builtin route only, no errors", () => {
    const home = makeHome({});
    const r = deriveTopology(home);
    expect(r.topology.routes.map((x) => x.id)).toEqual(["R1"]);
    expect(r.topology.routes[0].kind).toBe("builtin");
    expect(codes(r.verification.issues, "error")).toEqual([]);
    expect(codes(r.verification.issues, "warning")).toEqual(["no-agents-dir"]);
  });
});

describe("runtime names, packages and route numbering", () => {
  it("packages are numbered alphabetically regardless of directory names; unpackaged last among departments", () => {
    const home = makeHome({
      "agents/zeta-dir/z.md": agentMd({ name: "z-agent", pkg: "zeta", model: MODEL_A }),
      "agents/alpha-dir/a.md": agentMd({ name: "a-agent", pkg: "alpha", model: MODEL_A }),
      "agents/root.md": agentMd({ name: "root-agent", model: MODEL_B }),
    });
    const r = deriveTopology(home);
    expect(r.topology.routes.map((x) => `${x.id}:${x.name}`)).toEqual([
      "R1:alpha",
      "R2:zeta",
      "R3:unpackaged",
      "R4:builtin",
    ]);
    expect(r.topology.agents.map((a) => a.id)).toEqual(["alpha.a-agent", "root-agent", "zeta.z-agent"]);
  });

  it("directory never decides the department: an agent in dir X with package Y sits on Y", () => {
    const home = makeHome({ "agents/somedir/x.md": agentMd({ name: "x-agent", pkg: "pkgy", model: MODEL_A }) });
    const r = deriveTopology(home);
    const agent = r.topology.agents[0];
    expect(r.topology.routes.find((x) => x.id === agent.routeId)!.name).toBe("pkgy");
    expect(agent.dirDept).toBe("somedir");
  });

  it("empty package value is a warning and the agent is unpackaged", () => {
    const home = makeHome({ "agents/e.md": agentMd({ name: "e-agent", model: MODEL_A }).replace("description:", "package:\ndescription:") });
    const r = deriveTopology(home);
    expect(codes(r.verification.issues, "warning")).toContain("empty-package-value");
    expect(r.topology.agents[0].kind).toBe("custom");
    expect(r.topology.routes.find((x) => x.id === r.topology.agents[0].routeId)!.name).toBe("unpackaged");
  });

  it("bare name shared across two packages is informational: namespaced runtime names resolve per package", () => {
    const home = makeHome({
      "agents/p1/one.md": agentMd({ name: "shared", pkg: "p1", model: MODEL_A }),
      "agents/p2/two.md": agentMd({ name: "shared", pkg: "p2", model: MODEL_A }),
    });
    const r = deriveTopology(home);
    const info = r.verification.issues.find((i) => i.code === "agent-in-multiple-packages")!;
    expect(info.severity).toBe("info");
    expect(info.identity).toBe("shared");
    expect(info.message).toMatch(/namespaced runtime names resolve per package/);
    expect(codes(r.verification.issues, "error")).toEqual([]);
    expect(r.topology.agents.map((a) => a.id).sort()).toEqual(["p1.shared", "p2.shared"]);
  });

  it("bare name shared between a packaged and an unpackaged agent is a true-ambiguity error", () => {
    const home = makeHome({
      "agents/p1/one.md": agentMd({ name: "dual", pkg: "p1", model: MODEL_A }),
      "agents/dual.md": agentMd({ name: "dual", model: MODEL_A }),
    });
    const r = deriveTopology(home);
    const err = r.verification.issues.find((i) => i.code === "agent-in-multiple-packages")!;
    expect(err.severity).toBe("error");
    expect(err.identity).toBe("dual");
    expect(err.message).toMatch(/lacks a 'package:' field/);
    expect(codes(r.verification.issues, "error")).toEqual(["agent-in-multiple-packages"]);
  });
});

describe("front matter strictness", () => {
  it("missing front-matter block, missing name, missing model and empty name are unreadable entries", () => {
    const home = makeHome({
      "agents/a-none.md": "no block here\n",
      "agents/b-noname.md": "---\nmodel: m\n---\n\nbody\n",
      "agents/c-nomodel.md": "---\nname: c-nomodel\n---\n\nbody\n",
      "agents/d-emptyname.md": "---\nname:\nmodel: m\n---\n\nbody\n",
    });
    const r = deriveTopology(home);
    expect(r.topology.unreadable.map((u) => u.provenance).sort()).toEqual([
      "agents/a-none.md",
      "agents/b-noname.md",
      "agents/c-nomodel.md",
      "agents/d-emptyname.md",
    ]);
    expect(r.omissions.unreadableFiles).toBe(4);
    expect(codes(r.verification.issues, "error")).toEqual(["unreadable-file", "unreadable-file", "unreadable-file", "unreadable-file"]);
    expect(r.topology.agents).toHaveLength(0);
  });

  it("indented, list and comment lines: comments are silent, the rest are reported as ignored", () => {
    const text = [
      "---",
      "name: strict-agent",
      "model: m",
      "# a comment",
      "runner:",
      "  type: external",
      "- list item",
      "---",
      "",
      "body",
      "",
    ].join("\n");
    const r = deriveTopology(makeHome({ "agents/s.md": text }));
    const ignored = r.verification.issues.filter((i) => i.code === "frontmatter-line-ignored");
    expect(ignored).toHaveLength(2);
    expect(r.topology.agents).toHaveLength(1);
  });

  it("duplicate keys: last value wins and a warning is raised", () => {
    const text = "---\nname: dup-key\nmodel: first\nmodel: second\n---\n\nbody\n";
    const r = deriveTopology(makeHome({ "agents/k.md": text }));
    expect(codes(r.verification.issues, "warning")).toContain("frontmatter-duplicate-key");
    expect(r.topology.agents[0].model).toBe("second");
  });

  it("unknown front-matter key is a warning, not an error", () => {
    const r = deriveTopology(makeHome({ "agents/u.md": agentMd({ name: "u-agent", model: MODEL_A, extra: ["mystery: yes"] }) }));
    expect(codes(r.verification.issues)).toEqual(["unknown-frontmatter-key"]);
    expect(r.verification.errorCount).toBe(0);
  });

  it("CRLF line endings parse the same as LF", () => {
    const text = agentMd({ name: "crlf-agent", model: MODEL_A, tools: "read, subagent" }).replace(/\n/g, "\r\n");
    const r = deriveTopology(makeHome({ "agents/crlf.md": text }));
    expect(r.topology.agents[0].express).toBe(true);
    expect(r.topology.agents[0].model).toBe(MODEL_A);
  });

  it("README.md and MODEL-ROSTER.md are excluded from discovery even without front matter", () => {
    const r = deriveTopology(
      makeHome({
        "agents/README.md": "# readme\n",
        "agents/sub/README.md": "# readme\n",
        "agents/MODEL-ROSTER.md": "# roster\n",
        "agents/ok.md": agentMd({ name: "ok-agent", model: MODEL_A }),
      }),
    );
    expect(r.topology.unreadable).toHaveLength(0);
    expect(r.topology.agents.map((a) => a.id)).toEqual(["ok-agent"]);
  });

  it("a symlinked directory under agents/ is recorded and not entered", () => {
    const home = makeHome({ "agents/real/x.md": agentMd({ name: "x-agent", model: MODEL_A }) });
    symlinkSync(join(home, "agents", "real"), join(home, "agents", "linkdir"));
    const r = deriveTopology(home);
    expect(codes(r.verification.issues, "warning")).toContain("symlink-dir-skipped");
    expect(r.topology.agents.map((a) => a.sourceFile)).toEqual(["agents/real/x.md"]);
  });
});

describe("express (spawn capability) rules", () => {
  it("exact token only: 'subagents' is not express; comma without space is express", () => {
    const home = makeHome({
      "agents/p/a.md": agentMd({ name: "a-agent", pkg: "p", model: MODEL_A, tools: "read, subagents" }),
      "agents/p/b.md": agentMd({ name: "b-agent", pkg: "p", model: MODEL_A, tools: "read,subagent" }),
    });
    const r = deriveTopology(home);
    const byId = Object.fromEntries(r.topology.agents.map((a) => [a.id, a.express]));
    expect(byId).toEqual({ "p.a-agent": false, "p.b-agent": true });
  });

  it("empty tools value: inherit (no express) with a warning; missing key: inherit, no warning", () => {
    const home = makeHome({
      "agents/p/empty.md": agentMd({ name: "empty-agent", pkg: "p", model: MODEL_A, tools: "" }),
      "agents/p/absent.md": agentMd({ name: "absent-agent", pkg: "p", model: MODEL_A }),
    });
    const r = deriveTopology(home);
    expect(r.topology.agents.every((a) => !a.express)).toBe(true);
    expect(codes(r.verification.issues, "warning")).toEqual(["empty-tools-value"]);
    expect(r.topology.agents.find((a) => a.id === "p.absent-agent")!.toolsRaw).toBeNull();
  });
});

describe("skills: dangling refs, symlinks and resource counts", () => {
  it("dangling skill is a config-broken error with identity and reference recorded; pipeline continues", () => {
    const home = makeHome({
      "agents/p/a.md": agentMd({ name: "a-agent", pkg: "p", model: MODEL_A, skills: "ghost-skill" }),
      "skills/real/SKILL.md": "---\nname: real\n---\n",
    });
    const r = deriveTopology(home);
    const err = r.verification.issues.find((i) => i.code === "dangling-skill")!;
    expect(err.severity).toBe("error");
    expect(err.identity).toBe("a-agent");
    expect(err.reference).toBe("ghost-skill");
    expect(err.provenance).toBe("agents/p/a.md:skills");
    expect(r.topology.agents).toHaveLength(1);
    expect(r.topology.usage).toHaveLength(0);
  });

  it("skill directory with no SKILL.md is a warning and is not a resource; non-directory entries are ignored", () => {
    const home = makeHome({
      "agents/.keep": "",
      "skills/empty-dir/readme.txt": "nope",
      "skills/index.md": "not a directory",
    });
    mkdirSync(join(home, "skills", "bare-dir"), { recursive: true });
    const r = deriveTopology(home);
    expect(codes(r.verification.issues, "warning")).toEqual(["skill-without-skill-md", "skill-without-skill-md"]);
    expect(r.topology.resources).toHaveLength(0);
  });

  it("broken symlink is a warning and is not a resource", () => {
    const home = makeHome({ "agents/.keep": "" });
    mkdirSync(join(home, "skills"), { recursive: true });
    symlinkSync(join(home, "nowhere"), join(home, "skills", "dead-link"));
    const r = deriveTopology(home);
    expect(codes(r.verification.issues, "warning")).toContain("broken-symlink");
    expect(r.topology.resources).toHaveLength(0);
  });

  it("a symlink to a directory inside the config home is not external", () => {
    const home = makeHome({ "agents/.keep": "", "skills/real-skill/SKILL.md": "---\nname: real-skill\n---\n" });
    symlinkSync(join("real-skill"), join(home, "skills", "alias-skill"));
    const r = deriveTopology(home);
    expect(r.topology.resources.map((x) => [x.name, x.external])).toEqual([
      ["alias-skill", false],
      ["real-skill", false],
    ]);
    expect(codes(r.verification.issues)).toEqual([]);
  });
});

describe("builtins and overrides", () => {
  const builtinDir = "npm/node_modules/pi-subagents/agents";
  const builtin = (name: string, extra = "") => ({
    [`${builtinDir}/${name}.md`]: `---\nname: ${name}\ntools: read, grep\n${extra}---\n\nbody\n`,
  });

  it("override rule: a key naming a custom unpackaged agent is a strict error (never a silent value)", () => {
    const home = makeHome({
      "agents/root-one.md": agentMd({ name: "root-one", model: MODEL_A }),
      "settings.json": JSON.stringify({ subagents: { agentOverrides: { "root-one": { disabled: false, model: MODEL_B } } } }),
    });
    const r = deriveTopology(home);
    const err = r.verification.issues.find((i) => i.code === "override-targets-custom-agent")!;
    expect(err.severity).toBe("error");
    expect(err.message).toMatch(/runtime name/);
  });

  it("override rule: a disabled-only override on a packaged bare name is informational (documented builtin mechanism)", () => {
    const home = makeHome({
      "agents/p/bare-one.md": agentMd({ name: "bare-one", pkg: "p", model: MODEL_A }),
      "settings.json": JSON.stringify({ subagents: { agentOverrides: { "bare-one": { disabled: true } } } }),
    });
    const r = deriveTopology(home);
    const info = r.verification.issues.find((i) => i.code === "override-targets-custom-agent")!;
    expect(info.severity).toBe("info");
    expect(info.identity).toBe("bare-one");
    expect(info.message).toMatch(/disabled-only/);
    expect(info.message).toMatch(/built-in agent instead of all of them/);
    expect(codes(r.verification.issues, "error")).toEqual([]);
  });

  it("override rule: a field-carrying override on a packaged bare name is an error (bare rule)", () => {
    const home = makeHome({
      "agents/p/bare-one.md": agentMd({ name: "bare-one", pkg: "p", model: MODEL_A }),
      "settings.json": JSON.stringify({ subagents: { agentOverrides: { "bare-one": { model: MODEL_B } } } }),
    });
    const r = deriveTopology(home);
    const err = r.verification.issues.find((i) => i.code === "override-targets-custom-agent")!;
    expect(err.severity).toBe("error");
    expect(err.message).toMatch(/bare name/);
    expect(codes(r.verification.issues, "error")).toEqual(["override-targets-custom-agent"]);
  });

  it("override rule: disabled plus an effective field is still field-carrying, never disabled-only", () => {
    const home = makeHome({
      "agents/p/bare-one.md": agentMd({ name: "bare-one", pkg: "p", model: MODEL_A }),
      "settings.json": JSON.stringify({ subagents: { agentOverrides: { "bare-one": { disabled: true, model: MODEL_B } } } }),
    });
    const r = deriveTopology(home);
    const err = r.verification.issues.find((i) => i.code === "override-targets-custom-agent")!;
    expect(err.severity).toBe("error");
    expect(codes(r.verification.issues, "info")).toEqual([]);
  });

  it("builtins: enabled file-backed override is drawn; disabled one is not; no file is never invented", () => {
    const home = makeHome({
      "agents/.keep": "",
      ...builtin("alpha-builtin"),
      ...builtin("beta-builtin"),
      "settings.json": JSON.stringify({
        subagents: {
          agentOverrides: {
            "alpha-builtin": { disabled: false, model: MODEL_A, thinking: "high" },
            "beta-builtin": { disabled: true },
            "ghost-builtin": { disabled: false, model: MODEL_B },
          },
        },
      }),
    });
    const r = deriveTopology(home);
    expect(r.topology.agents.map((a) => a.id)).toEqual(["alpha-builtin"]);
    expect(r.topology.agents[0].thinking).toBe("high");
    expect(codes(r.verification.issues, "warning")).toEqual(["override-without-builtin-file"]);
    expect(r.verification.parity.status).toBe("not_run"); // no roster file in this synthetic home
  });

  it("builtin with an enabled override but no model anywhere: model null, builtin-model-unset warning", () => {
    const home = makeHome({
      "agents/.keep": "",
      ...builtin("gamma-builtin"),
      "settings.json": JSON.stringify({ subagents: { agentOverrides: { "gamma-builtin": { disabled: false } } } }),
    });
    const r = deriveTopology(home);
    expect(r.topology.agents[0].model).toBeNull();
    expect(codes(r.verification.issues, "warning")).toEqual(["builtin-model-unset"]);
    expect(r.topology.routes.find((x) => x.kind === "builtin")!.modelMixLine).toBe("unset 1");
  });

  it("malformed override row is a warning and is skipped, not a crash", () => {
    const home = makeHome({
      "agents/.keep": "",
      "settings.json": JSON.stringify({ subagents: { agentOverrides: { weird: "string-row" } } }),
    });
    const r = deriveTopology(home);
    expect(codes(r.verification.issues, "warning")).toEqual(["override-malformed"]);
    expect(r.verification.errorCount).toBe(0);
  });

  it("builtin files with no override are listed for the outline, not drawn", () => {
    const home = makeHome({ "agents/.keep": "", ...builtin("lonely") });
    const r = deriveTopology(home);
    expect(r.topology.builtinsWithoutOverride).toEqual(["lonely"]);
    expect(r.topology.agents).toHaveLength(0);
  });

  it("builtin skill usage from override.skills and from front matter both become proven usage edges", () => {
    const home = makeHome({
      ...builtin("delta-builtin", "skills: shared-s\n"),
      "skills/shared-s/SKILL.md": "---\nname: shared-s\n---\n",
      "skills/override-s/SKILL.md": "---\nname: override-s\n---\n",
      "agents/p/a.md": agentMd({ name: "a-agent", pkg: "p", model: MODEL_A, skills: "shared-s" }),
      "settings.json": JSON.stringify({
        subagents: { agentOverrides: { "delta-builtin": { disabled: false, model: MODEL_B, skills: ["override-s", "shared-s"] } } },
      }),
    });
    const r = deriveTopology(home);
    const shared = r.topology.interchanges.find((i) => i.name === "shared-s");
    expect(shared?.agentCount).toBe(2);
    const edge = r.topology.usage.find((e) => e.agentId === "delta-builtin" && e.resourceId === "skill:override-s");
    expect(edge?.provenance).toBe("settings.json:subagents.agentOverrides.delta-builtin.skills");
  });
});

describe("config files that cannot be parsed", () => {
  it("invalid settings.json: unreadable entry, parity not_run with a reason, no crash", () => {
    const home = makeHome({ "settings.json": "{ not json", "agents/p/a.md": agentMd({ name: "a-agent", pkg: "p", model: MODEL_A }), "agents/MODEL-ROSTER.md": "| Agent | Dept | Model | Thinking |\n|---|---|---|---|\n| `a-agent` | p | `m` | default |\n" });
    const r = deriveTopology(home);
    expect(r.topology.unreadable.map((u) => u.provenance)).toEqual(["settings.json"]);
    expect(r.verification.parity.status).toBe("not_run");
    expect(r.verification.parity.reason).toMatch(/settings.json unreadable/);
  });

  it("invalid mcp.json: unreadable entry, servers empty, no crash", () => {
    const home = makeHome({ "mcp.json": "{ broken", "agents/p/a.md": agentMd({ name: "a-agent", pkg: "p", model: MODEL_A }) });
    const r = deriveTopology(home);
    expect(r.topology.unreadable.map((u) => u.provenance)).toEqual(["mcp.json"]);
    expect(r.topology.mcpServers).toEqual([]);
  });

  it("mcp.json whose mcpServers is not an object: unreadable", () => {
    const r = deriveTopology(makeHome({ "mcp.json": JSON.stringify({ mcpServers: [1, 2] }) }));
    expect(r.topology.unreadable.map((u) => u.reason)).toEqual(["mcpServers is not an object"]);
  });
});

describe("MCP usage is proven only by tool-name evidence", () => {
  const twoRoutes = {
    "agents/p1/a.md": agentMd({ name: "a-agent", pkg: "p1", model: MODEL_A, tools: "read, syn-tool-a" }),
    "agents/p2/b.md": agentMd({ name: "b-agent", pkg: "p2", model: MODEL_A, tools: "read, syn-tool-a" }),
    "mcp.json": JSON.stringify({ mcpServers: { srv: { command: "fixture-cmd" } } }),
  };

  it("without evidence: no edge, server defined but unused, unprobed warning", () => {
    const r = deriveTopology(makeHome(twoRoutes));
    expect(r.topology.usage).toHaveLength(0);
    expect(r.omissions.definedUnusedMcp).toBe(1);
    expect(codes(r.verification.issues, "warning")).toEqual(["mcp-unprobed"]);
  });

  it("with evidence: the matching exact tool token becomes an edge and, across two routes, an MCP interchange", () => {
    const home = makeHome({ ...twoRoutes, "evidence.json": JSON.stringify({ srv: ["syn-tool-a"] }) });
    const r = deriveTopology(home, { mcpToolEvidencePath: join(home, "evidence.json") });
    expect(r.topology.interchanges.map((i) => [i.kind, i.name, i.agentCount])).toEqual([["mcp", "srv", 2]]);
    expect(r.topology.usage.every((e) => e.provenance.endsWith(":tools"))).toBe(true);
  });

  it("evidence supplied as an object is equivalent to the file", () => {
    const home = makeHome(twoRoutes);
    const r = deriveTopology(home, { mcpToolEvidence: { srv: ["syn-tool-a"] } });
    expect(r.topology.interchanges).toHaveLength(1);
    expect(r.verification.mcp.evidence).toBe("supplied");
  });

  it("unreadable evidence file: warning, MCP usage unproven, no crash", () => {
    const home = makeHome(twoRoutes);
    const r = deriveTopology(home, { mcpToolEvidencePath: join(home, "missing.json") });
    expect(codes(r.verification.issues, "warning")).toContain("mcp-evidence-unreadable");
    expect(r.verification.mcp.evidence).toBe("unreadable");
    expect(r.topology.usage).toHaveLength(0);
  });

  it("a substring of a tool name never counts as a match", () => {
    const home = makeHome({ ...twoRoutes, "evidence.json": JSON.stringify({ srv: ["syn-tool"] }) });
    const r = deriveTopology(home, { mcpToolEvidencePath: join(home, "evidence.json") });
    expect(r.topology.usage).toHaveLength(0);
  });
});

describe("hash determinism on a small home", () => {
  it("same content, two runs, same hashes", () => {
    const files = { "agents/p/a.md": agentMd({ name: "a-agent", pkg: "p", model: MODEL_A }) };
    const h1 = deriveTopology(makeHome(files)).hashes;
    const h2 = deriveTopology(makeHome(files)).hashes;
    expect(h1).toEqual(h2);
  });
});
