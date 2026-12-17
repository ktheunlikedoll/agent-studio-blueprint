// Roster parity: read-only table comparison keyed by (directory dept, name).

import { afterAll, describe, expect, it } from "vitest";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deriveTopology } from "../../src/derive/index";
import { parseRoster } from "../../src/derive/parity";
import { fixture, tmpCopyOf } from "./helpers";

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function copyOf(name: string): string {
  const { root, home } = tmpCopyOf(name);
  roots.push(root);
  return home;
}

function editRoster(home: string, fn: (text: string) => string) {
  const path = join(home, "agents/MODEL-ROSTER.md");
  writeFileSync(path, fn(readFileSync(path, "utf8")));
}

describe("parity on valid fixtures", () => {
  it("config-min roster matches", () => {
    const p = deriveTopology(fixture("config-min")).verification.parity;
    expect(p.status).toBe("matches");
    expect(p.matched).toBe(3);
    expect(p.mismatches).toEqual([]);
  });

  it("config-full roster matches all 55 rows", () => {
    const p = deriveTopology(fixture("config-full")).verification.parity;
    expect(p.status).toBe("matches");
    expect(p.matched).toBe(55);
  });

  it("config-dense roster matches all 66 rows", () => {
    const p = deriveTopology(fixture("config-dense")).verification.parity;
    expect(p.status).toBe("matches");
    expect(p.matched).toBe(66);
  });
});

describe("parity mismatch cases (mutated roster copies)", () => {
  it("a swapped builtin model is a field mismatch on builtin/reviewer, the rest still match", () => {
    const home = copyOf("config-full");
    editRoster(home, (t) =>
      t.replace(
        /^(\| `reviewer \(builtin\)` \| builtin \| `)[^`]+(` \| high \|)$/m,
        "$1fixture-provider/gpt-6-mini$2",
      ),
    );
    const p = deriveTopology(home).verification.parity;
    expect(p.status).toBe("mismatch");
    expect(p.mismatches).toHaveLength(1);
    expect(p.mismatches[0]).toMatchObject({
      key: "builtin/reviewer",
      kind: "field",
      fields: ["model"],
      derived: { model: "fixture-provider/claude-haiku-2", thinking: "high" },
      roster: { model: "fixture-provider/gpt-6-mini", thinking: "high" },
    });
    expect(p.matched).toBe(54);
  });

  it("a thinking change on a custom agent is a thinking mismatch in its (dept, name) key", () => {
    const home = copyOf("config-full");
    editRoster(home, (t) => t.replace(/^(\| `lead-01` \| pkgalpha \| `[^`]+` \| )high( \|)$/m, "$1low$2"));
    const p = deriveTopology(home).verification.parity;
    expect(p.status).toBe("mismatch");
    expect(p.mismatches.map((m) => [m.key, m.kind, m.fields])).toEqual([["pkgalpha/lead-01", "field", ["thinking"]]]);
  });

  it("a row missing from the roster is missing-in-roster; an extra roster row is missing-in-derived", () => {
    const home = copyOf("config-full");
    editRoster(home, (t) => t.replace(/^\| `lead-01` .*\n/m, "") + "| `ghost-row` | engine | `fixture-provider/x` | off |\n");
    const p = deriveTopology(home).verification.parity;
    const kinds = Object.fromEntries(p.mismatches.map((m) => [m.key, m.kind]));
    expect(kinds).toEqual({
      "pkgalpha/lead-01": "missing-in-roster",
      "engine/ghost-row": "missing-in-derived",
    });
    expect(p.status).toBe("mismatch");
  });

  it("a mismatch never throws and reports both sides", () => {
    const home = copyOf("config-min");
    editRoster(home, (t) => t.replace("`beta-one`", "`beta-two`"));
    const p = deriveTopology(home).verification.parity;
    expect(p.status).toBe("mismatch");
    expect(p.mismatches.map((m) => m.kind).sort()).toEqual(["missing-in-derived", "missing-in-roster"]);
  });
});

describe("parity normalisation and not-run cases", () => {
  it("builtin suffix ` (builtin)` is stripped on the roster side so the builtin row keys like a custom row", () => {
    const { rows } = parseRoster("| Agent | Dept | Model | Thinking |\n|---|---|---|---|\n| `reviewer (builtin)` | builtin | `m` | high |\n");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ dept: "builtin", name: "reviewer", model: "m", thinking: "high" });
  });

  it("a table row that does not parse makes parity not_run with the line number, never a crash", () => {
    const home = copyOf("config-min");
    editRoster(home, (t) => t + "| `broken-row` | only-three |\n");
    const p = deriveTopology(home).verification.parity;
    expect(p.status).toBe("not_run");
    expect(p.reason).toMatch(/unparseable table row/);
  });

  it("prose and headers in the roster are ignored", () => {
    const { rows, badLines } = parseRoster("# title\n\nprose line\n| Agent | Dept | Model | Thinking |\n|---|---|---|---|\n| `a` | d | `m` | off |\n");
    expect(rows.map((r) => r.name)).toEqual(["a"]);
    expect(badLines).toEqual([]);
  });

  it("config-broken with no roster: parity not_run; with a roster it compares and never crashes", () => {
    expect(deriveTopology(fixture("config-broken")).verification.parity.status).toBe("not_run");
    const home = copyOf("config-broken");
    writeFileSync(
      join(home, "agents/MODEL-ROSTER.md"),
      "| Agent | Dept | Model | Thinking |\n|---|---|---|---|\n| `alpha-one` | pkgalpha | `m` | medium |\n",
    );
    const p = deriveTopology(home).verification.parity;
    expect(p.status).toBe("mismatch");
    expect(p.mismatches.map((m) => m.kind)).toContain("missing-in-roster");
  });

  it("settings.json unreadable: parity not_run with a reason (builtin rows unknown)", () => {
    const home = copyOf("config-min");
    writeFileSync(join(home, "settings.json"), "{ not json");
    const p = deriveTopology(home).verification.parity;
    expect(p.status).toBe("not_run");
    expect(p.reason).toMatch(/settings.json unreadable/);
  });
});
