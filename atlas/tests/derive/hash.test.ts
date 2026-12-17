// H_struct / H_full behaviour (stable-position law, §4.7) on temp copies of config-full.

import { afterAll, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { deriveTopology } from "../../src/derive/index";
import { hashFull, hashStruct, canonicalJson, structuralProjection } from "../../src/shared/topology";
import { tmpCopyOf, fixture } from "./helpers";

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function copyFull() {
  const { root, home } = tmpCopyOf("config-full");
  roots.push(root);
  return home;
}

const LEAD = "agents/pkgalpha/lead-01.md";

function replaceLine(home: string, rel: string, key: string, value: string) {
  const path = join(home, rel);
  const text = readFileSync(path, "utf8");
  const next = text.replace(new RegExp(`^${key}: .*$`, "m"), `${key}: ${value}`);
  if (next === text) throw new Error(`no ${key} line in ${rel}`);
  writeFileSync(path, next);
}

describe("H_struct and H_full", () => {
  const base = deriveTopology(fixture("config-full")).hashes;

  it("mutating only a model: H_struct unchanged, H_full changed", () => {
    const home = copyFull();
    replaceLine(home, LEAD, "model", "fixture-provider/gpt-6-mini");
    const after = deriveTopology(home).hashes;
    expect(after.hStruct).toBe(base.hStruct);
    expect(after.hFull).not.toBe(base.hFull);
  });

  it("mutating only thinking: H_struct unchanged, H_full changed", () => {
    const home = copyFull();
    replaceLine(home, LEAD, "thinking", "off");
    const after = deriveTopology(home).hashes;
    expect(after.hStruct).toBe(base.hStruct);
    expect(after.hFull).not.toBe(base.hFull);
  });

  it("changing only the roster file (parity state): H_struct unchanged, H_full changed", () => {
    const home = copyFull();
    const rosterPath = join(home, "agents/MODEL-ROSTER.md");
    writeFileSync(rosterPath, readFileSync(rosterPath, "utf8").replace("| `lead-01` |", "| `lead-01 ` |"));
    const after = deriveTopology(home).hashes;
    expect(after.hStruct).toBe(base.hStruct);
    expect(after.hFull).not.toBe(base.hFull);
  });

  it("adding an agent: both hashes change", () => {
    const home = copyFull();
    const path = join(home, "agents/pkgalpha/fresh-entry.md");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "---\nname: fresh-entry\npackage: pkgalpha\nmodel: fixture-provider/glm-3-flash\nthinking: low\n---\n\nbody\n");
    const after = deriveTopology(home).hashes;
    expect(after.hStruct).not.toBe(base.hStruct);
    expect(after.hFull).not.toBe(base.hFull);
  });

  it("changing an express flag (tools grant): H_struct changes", () => {
    const home = copyFull();
    replaceLine(home, "agents/pkgalpha/build-03.md", "tools", "read, bash, subagent"); // build-03 is non-express
    expect(deriveTopology(home).hashes.hStruct).not.toBe(base.hStruct);
  });

  it("moving an agent to another package (membership): H_struct changes", () => {
    const home = copyFull();
    replaceLine(home, LEAD, "package", "pkgzeta");
    expect(deriveTopology(home).hashes.hStruct).not.toBe(base.hStruct);
  });

  it("deterministic: two runs on the same tree give identical hashes", () => {
    const a = deriveTopology(fixture("config-full")).hashes;
    const b = deriveTopology(fixture("config-full")).hashes;
    expect(a).toEqual(b);
    expect(a).toEqual(base);
  });

  it("path independent: a copy of the same content hashes the same", () => {
    expect(deriveTopology(copyFull()).hashes).toEqual(base);
  });
});

describe("canonical serialization", () => {
  it("key order does not change the canonical form", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it("structural projection excludes model, thinking, provenance, counts and omissions", () => {
    const { topology } = deriveTopology(fixture("config-min"));
    const text = canonicalJson(structuralProjection(topology));
    expect(text).not.toMatch(/"model"|"thinking"|"provenance"|"expressCount"|"modelMix"/);
  });

  it("hashFull is a function of the whole payload (changing verification changes it)", () => {
    const r = deriveTopology(fixture("config-min"));
    const altered = { ...r.verification, errorCount: r.verification.errorCount + 1 };
    expect(hashFull({ topology: r.topology, verification: altered, omissions: r.omissions })).not.toBe(r.hashes.hFull);
    expect(hashStruct(r.topology)).toBe(r.hashes.hStruct);
  });
});
