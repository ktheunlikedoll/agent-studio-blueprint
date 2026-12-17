// Unit tests: flat front-matter parser, home precedence, family labels, roster parser shape.

import { describe, expect, it } from "vitest";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseFrontMatter, tokens } from "../../src/derive/frontmatter";
import { resolveConfigHome } from "../../src/derive/resolve-home";
import { familyLabel } from "../../src/derive/normalize";

describe("parseFrontMatter", () => {
  it("returns present=false when there is no closed block", () => {
    expect(parseFrontMatter("no block").present).toBe(false);
    expect(parseFrontMatter("---\nname: x\n").present).toBe(false);
  });

  it("parses flat keys, keeps empty values, trims whitespace", () => {
    const fm = parseFrontMatter("---\nname:   spaced  \ntools:\n---\n\nbody\n");
    expect(fm.fields).toEqual({ name: "spaced", tools: "" });
    expect(fm.keys).toEqual(["name", "tools"]);
  });

  it("a value may itself contain colons (only the first colon separates key and value)", () => {
    const fm = parseFrontMatter("---\nname: x\ndescription: a: b\n---\n\nbody\n");
    expect(fm.fields.description).toBe("a: b");
  });
});

describe("tokens", () => {
  it("splits on commas and whitespace, drops empties", () => {
    expect(tokens("read,  bash ,subagent")).toEqual(["read", "bash", "subagent"]);
    expect(tokens("")).toEqual([]);
    expect(tokens(undefined)).toEqual([]);
  });
});

describe("resolveConfigHome precedence (--config-home > PI_ATLAS_CONFIG_HOME > PI_CODING_AGENT_DIR > default)", () => {
  const home = "/synthetic-home";
  it("flag wins over everything", () => {
    const r = resolveConfigHome("/flag/dir", { PI_ATLAS_CONFIG_HOME: "/a", PI_CODING_AGENT_DIR: "/b" }, home);
    expect(r).toEqual({ path: "/flag/dir", source: "flag" });
  });
  it("PI_ATLAS_CONFIG_HOME beats PI_CODING_AGENT_DIR", () => {
    const r = resolveConfigHome(undefined, { PI_ATLAS_CONFIG_HOME: "/a", PI_CODING_AGENT_DIR: "/b" }, home);
    expect(r).toEqual({ path: "/a", source: "PI_ATLAS_CONFIG_HOME" });
  });
  it("PI_CODING_AGENT_DIR is used when the atlas variable is unset or blank", () => {
    expect(resolveConfigHome(undefined, { PI_ATLAS_CONFIG_HOME: "  ", PI_CODING_AGENT_DIR: "/b" }, home)).toEqual({
      path: "/b",
      source: "PI_CODING_AGENT_DIR",
    });
  });
  it("default is join(homedir, .pi, agent) with no owner path hardcoded", () => {
    const r = resolveConfigHome(undefined, {}, home);
    expect(r).toEqual({ path: join(home, ".pi", "agent"), source: "default" });
    expect(resolveConfigHome(undefined, {}).path).toBe(join(homedir(), ".pi", "agent"));
  });
  it("tilde expands to the home directory", () => {
    expect(resolveConfigHome("~/cfg", {}, "/h").path).toBe(join("/h", "cfg"));
  });
});

describe("familyLabel (model-mix copy, D-B)", () => {
  it.each([
    ["openrouter/anthropic/claude-opus-5", "opus"],
    ["openrouter/anthropic/claude-haiku-5.5", "haiku"],
    ["fixture-provider/sonnet-4", "sonnet"],
    ["openrouter/z-ai/glm-5.3-flash", "glm-5.3-flash"],
    [null, "unset"],
  ])("%s -> %s", (model, label) => {
    expect(familyLabel(model)).toBe(label);
  });
});
