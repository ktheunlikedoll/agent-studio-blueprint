// `runExport` end to end, in process: derive -> layout -> payload -> HTML -> one write.
// Fixtures in place, temp output only. The zero-write spy covers the config home (the fixture tree) and the output dir.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { ConfigHomeError, deriveTopology } from "../../src/derive/index";
import { checkOutPath, EXPORT_SIZE_CAP_BYTES, ExportUsageError, runExport } from "../../src/export/export";
import { ExportAssetError, fontFaceCss, readWebBundle } from "../../src/export/assets";
import { documentStructure, findExternalRefs } from "../../src/export/html";
import {
  FIXTURES,
  buildWebBundleTo,
  cleanupTmp,
  embeddedPayload,
  fakeAdapter,
  fixture,
  makeDist,
  tmpDir,
  treeDigest,
} from "./helpers";

const AT = "2026-12-01T00:00:00.000Z";
const NOW = () => new Date(AT);

let webDist = "";

afterAll(() => cleanupTmp());

beforeAll(async () => {
  webDist = await buildWebBundleTo(tmpDir("pi-atlas-webbuild-"));
}, 120_000);

function structurallySound(html: string): void {
  expect(html.startsWith("<!doctype html>\n")).toBe(true);
  expect(html.endsWith("</html>\n")).toBe(true);
  const structure = documentStructure(html);
  for (const tag of ["html", "head", "body", "style", "script"]) {
    const opens = structure.match(new RegExp(`<${tag}[\\s>]`, "g"))?.length ?? 0;
    const closes = structure.match(new RegExp(`</${tag}>`, "g"))?.length ?? 0;
    expect(opens, `<${tag}> balanced`).toBe(closes);
  }
}

describe.each([
  ["config-min", 0],
  ["config-full", 1],
])("runExport on %s (AC-10 delivery)", (name, expectedExit) => {
  it("writes exactly one self-contained file, nothing else, and never writes the config home", async () => {
    const outDir = tmpDir("pi-atlas-out-");
    const out = join(outDir, "map.html");
    const homeBefore = treeDigest(fixture(name));
    const fixturesBefore = treeDigest(FIXTURES);
    const outBefore = readdirSync(outDir);
    const adapter = fakeAdapter({ status: "absent", at: AT, sessions: [], unmatched: 0 });

    const outcome = await runExport({ configHome: fixture(name), out, webDist, liveAdapter: adapter, now: NOW });

    // exactly one file created in the output dir, and it is the --out path
    expect(outBefore).toEqual([]);
    expect(readdirSync(outDir)).toEqual(["map.html"]);
    expect(statSync(out).isFile()).toBe(true);
    // config home and the whole fixtures tree unchanged
    expect(treeDigest(fixture(name))).toBe(homeBefore);
    expect(treeDigest(FIXTURES)).toBe(fixturesBefore);
    expect(outcome.exitCode).toBe(expectedExit);
    expect(outcome.bytes).toBe(statSync(out).size);
    expect(adapter.calls).toBe(1);
  }, 120_000);

  it("is a parseable self-contained document with the payload, both font faces and the CSP", async () => {
    const outDir = tmpDir("pi-atlas-out-");
    const out = join(outDir, "map.html");
    await runExport({ configHome: fixture(name), out, webDist, liveAdapter: fakeAdapter({ status: "absent", at: AT, sessions: [], unmatched: 0 }), now: NOW });
    const html = readFileSync(out, "utf8");

    structurallySound(html);
    const structure = documentStructure(html);
    expect(findExternalRefs(structure)).toEqual([]);
    expect(structure).not.toMatch(/(src|href)\s*=\s*["']?https?:/i);
    expect(structure).not.toMatch(/<script[^>]*\bsrc=/i);
    expect(structure).not.toMatch(/<link[^>]*rel="stylesheet"/i);
    expect(structure).not.toMatch(/url\(\s*["']?https?:/i);
    expect(html.toLowerCase()).not.toContain("elkjs");
    expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'");
    expect(html.match(/@font-face/g)).toHaveLength(2);
    expect(html).toMatch(/font-weight:400;/);
    expect(html).toMatch(/font-weight:600;/);
    expect(html).toMatch(/src:url\(data:font\/woff2;base64,[A-Za-z0-9+/=]+\) format\("woff2"\)/);

    const derived = deriveTopology(fixture(name));
    const payload = embeddedPayload(html);
    expect(payload.meta.schema).toBe("pi-atlas.payload/v1");
    expect(payload.meta.hash_struct).toBe(derived.hashes.hStruct);
    expect(payload.routes).toHaveLength(derived.topology.routes.length);
  }, 120_000);

  it("stays under the 1.5 MB raw cap (size recorded)", async () => {
    const out = join(tmpDir("pi-atlas-out-"), "map.html");
    const outcome = await runExport({ configHome: fixture(name), out, webDist, liveAdapter: fakeAdapter({ status: "absent", at: AT, sessions: [], unmatched: 0 }), now: NOW });
    const raw = readFileSync(out);
    const gz = gzipSync(raw, { level: 9 }).length;
    console.info(`[export size] ${name}: raw ${raw.length} bytes; gzip ${gz} bytes; cap ${EXPORT_SIZE_CAP_BYTES}`);
    expect(raw.length).toBeLessThan(EXPORT_SIZE_CAP_BYTES);
    expect(outcome.gzipBytes).toBe(gz);
  }, 120_000);
});

describe("live handling (D-A)", () => {
  it("present: payload carries a labelled snapshot and the header copy reads `Herdr: snapshot at <time>`", async () => {
    const out = join(tmpDir("pi-atlas-out-"), "map.html");
    await runExport({
      configHome: fixture("config-min"),
      out,
      webDist,
      now: NOW,
      liveAdapter: fakeAdapter({
        status: "present",
        at: AT,
        unmatched: 1,
        sessions: [{ id: "p_1", state: "running", cwd: "/home/synthetic-owner/private-client-project", project: "private-client-project", sessionPath: "/home/synthetic-owner/.sessions/s.jsonl", label: "sessions" }],
      }),
    });
    const html = readFileSync(out, "utf8");
    const payload = embeddedPayload(html);
    expect(payload.live.status).toBe("snapshot");
    expect(payload.live.at).toBe(AT);
    expect(payload.live.omitted).toBe(false);
    expect(payload.live.states).toEqual({});
    expect(payload.live.sessions).toEqual([{ project: "private-client-project", state: "running" }]);
    expect(html).toContain(`Herdr: snapshot at ${AT}`);
  }, 120_000);

  it("owner-data rule: raw cwd and sessionPath from live records never appear in the file", async () => {
    const out = join(tmpDir("pi-atlas-out-"), "map.html");
    await runExport({
      configHome: fixture("config-min"),
      out,
      webDist,
      now: NOW,
      liveAdapter: fakeAdapter({
        status: "present",
        at: AT,
        unmatched: 0,
        sessions: [{ id: "p_9", state: "idle", cwd: "/home/synthetic-owner/private-client-project", project: "private-client-project", sessionPath: "/home/synthetic-owner/.sessions/secret.jsonl", label: "sessions" }],
      }),
    });
    const html = readFileSync(out, "utf8");
    expect(html).not.toContain("synthetic-owner");
    expect(html).not.toContain("secret.jsonl");
    expect(html).not.toContain('"cwd"');
    expect(html).not.toContain('"sessionPath"');
  }, 120_000);

  it("absent reads `Herdr: not running at export`; error reads the error copy (states no live data)", async () => {
    const absentOut = join(tmpDir("pi-atlas-out-"), "a.html");
    await runExport({ configHome: fixture("config-min"), out: absentOut, webDist, now: NOW, liveAdapter: fakeAdapter({ status: "absent", at: AT, sessions: [], unmatched: 0 }) });
    expect(readFileSync(absentOut, "utf8")).toContain("Herdr: not running at export");

    const errOut = join(tmpDir("pi-atlas-out-"), "e.html");
    const outcome = await runExport({ configHome: fixture("config-min"), out: errOut, webDist, now: NOW, liveAdapter: fakeAdapter({ status: "error", at: AT, sessions: [], unmatched: 0 }) });
    expect(outcome.stamp).toBe("Herdr: error (states shown as no live data)");
    expect(embeddedPayload(readFileSync(errOut, "utf8")).live.status).toBe("error");
  }, 120_000);

  it("an adapter that throws degrades to the error status and still writes (never crashes)", async () => {
    const out = join(tmpDir("pi-atlas-out-"), "t.html");
    const outcome = await runExport({ configHome: fixture("config-min"), out, webDist, now: NOW, liveAdapter: fakeAdapter(new Error("boom")) });
    expect(outcome.liveStatus).toBe("error");
    expect(existsSync(out)).toBe(true);
  }, 120_000);

  it("--no-live: the adapter is never called, the live block is omitted and flagged, the copy says not queried", async () => {
    const out = join(tmpDir("pi-atlas-out-"), "n.html");
    const adapter = fakeAdapter({ status: "present", at: AT, sessions: [], unmatched: 0 });
    const outcome = await runExport({ configHome: fixture("config-min"), out, webDist, now: NOW, live: false, liveAdapter: adapter });
    expect(adapter.calls).toBe(0);
    const payload = embeddedPayload(readFileSync(out, "utf8"));
    expect(payload.live).toEqual({ status: "absent", at: null, states: {}, unmatched: 0, omitted: true, sessions: [] });
    expect(outcome.stamp).toBe("Herdr: not queried (--no-live export)");
  }, 120_000);
});

describe("tiers and degradation", () => {
  it("config-min takes the default ladder to T0 (top rung, E1/V2) with geometry in the payload", async () => {
    const out = join(tmpDir("pi-atlas-out-"), "t0.html");
    const outcome = await runExport({ configHome: fixture("config-min"), out, webDist, now: NOW, live: false });
    const payload = embeddedPayload(readFileSync(out, "utf8"));
    expect(outcome.tier).toBe("T0");
    expect(payload.meta.tier).toBe("T0");
    expect(payload.geometry).not.toBeNull();
  }, 120_000);

  it("--tier t2 forces the list: geometry null and the list payload is unchanged", async () => {
    const out = join(tmpDir("pi-atlas-out-"), "t2.html");
    await runExport({ configHome: fixture("config-min"), out, webDist, now: NOW, live: false, tier: "T2" });
    const payload = embeddedPayload(readFileSync(out, "utf8"));
    expect(payload.meta.tier).toBe("T2");
    expect(payload.geometry).toBeNull();
    expect(payload.routes.length).toBeGreaterThan(0);
  }, 120_000);

  it("config-broken: a degraded file is still written, exit 1, and the Issues data is in the payload", async () => {
    const out = join(tmpDir("pi-atlas-out-"), "broken.html");
    const outcome = await runExport({ configHome: fixture("config-broken"), out, webDist, now: NOW, live: false });
    expect(outcome.exitCode).toBe(1);
    expect(existsSync(out)).toBe(true);
    const payload = embeddedPayload(readFileSync(out, "utf8"));
    expect(payload.verification.errors.length).toBeGreaterThan(0);
    expect(payload.verification.warnings.length).toBeGreaterThan(0);
    expect(outcome.issues.some((i) => i.severity === "error")).toBe(true);
  }, 120_000);
});

describe("failure paths write nothing", () => {
  it("a missing config home throws ConfigHomeError and creates no file", async () => {
    const dir = tmpDir("pi-atlas-out-");
    await expect(runExport({ configHome: join(dir, "no-such-home"), out: join(dir, "x.html"), webDist, live: false })).rejects.toBeInstanceOf(ConfigHomeError);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("a missing web bundle is an asset error before any work, and no file", async () => {
    const dir = tmpDir("pi-atlas-out-");
    await expect(runExport({ configHome: fixture("config-min"), out: join(dir, "x.html"), webDist: join(dir, "nope"), live: false })).rejects.toBeInstanceOf(ExportAssetError);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("the output path checks refuse a missing parent (no mkdir) and a directory, and accept a fresh file name", () => {
    const dir = tmpDir("pi-atlas-out-");
    expect(() => checkOutPath(join(dir, "missing", "x.html"))).toThrow(ExportUsageError);
    expect(existsSync(join(dir, "missing"))).toBe(false);
    expect(() => checkOutPath(dir)).toThrow(/names a directory/);
    expect(checkOutPath(join(dir, "fresh.html"))).toBe(join(dir, "fresh.html"));
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("web bundle reading refuses anything that cannot be inlined", () => {
  it("a stylesheet with a remote url() is refused", () => {
    const dist = makeDist({
      "index.html": '<script type="module" crossorigin src="/assets/a.js"></script><link rel="stylesheet" href="/assets/a.css">',
      "assets/a.js": "console.log(1)",
      "assets/a.css": "@font-face{src:url(https://fonts.example/x.woff2)}",
    });
    expect(() => readWebBundle(dist)).toThrow(/references a URL/);
  });

  it("a script body that would close its element is refused, not rewritten", () => {
    const dist = makeDist({
      "index.html": '<script type="module" crossorigin src="/assets/a.js"></script>',
      "assets/a.js": "var s='</script>'",
    });
    expect(() => readWebBundle(dist)).toThrow(/closing tag/);
  });

  it("two module scripts (a code-split build) are refused", () => {
    const dist = makeDist({
      "index.html": '<script type="module" crossorigin src="/assets/a.js"></script><script type="module" crossorigin src="/assets/b.js"></script>',
      "assets/a.js": "1",
      "assets/b.js": "2",
    });
    expect(() => readWebBundle(dist)).toThrow(/one module script/);
  });

  it("an asset reference that escapes the bundle directory is refused", () => {
    const dist = makeDist({
      "index.html": '<script type="module" crossorigin src="/../outside.js"></script>',
    });
    expect(() => readWebBundle(dist)).toThrow(/escapes the bundle directory|missing/);
  });

  it("the real build reads as one script and one stylesheet", () => {
    const bundle = readWebBundle(webDist);
    expect(bundle.js.length).toBeGreaterThan(1000);
    expect(bundle.css).toHaveLength(1);
  });
});

describe("font (bundled, never fetched)", () => {
  it("carries Public Sans 400 and 600 as base64 woff2 data URIs whose bytes match the installed package", () => {
    const css = fontFaceCss();
    const faces = [...css.matchAll(/font-weight:(\d+);[^}]*?src:url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\)/g)];
    expect(faces.map((m) => m[1])).toEqual(["400", "600"]);
    const pkg = join(require_("@fontsource/public-sans/package.json"), "..", "files", "public-sans-latin-400-normal.woff2");
    expect(Buffer.from(faces[0]![2]!, "base64").equals(readFileSync(pkg))).toBe(true);
  });
});

// Resolve a package file the same way assets.ts does.
function require_(spec: string): string {
  return createRequire(import.meta.url).resolve(spec);
}
