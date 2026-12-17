// `pi-atlas export` as a process: argument errors, exit codes, one written file, and the default live path.
// Fixtures only. The herdr socket is never reached: HERDR_SOCKET_PATH is set to "" (not configured) for the
// live path, so the default adapter reads absent.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { REPO, fixture, buildWebBundleTo, cleanupTmp, tmpDir, embeddedPayload } from "./helpers";

const TSX = join(REPO, "node_modules", ".bin", "tsx");
const CLI = join(REPO, "bin", "pi-atlas.ts");
const WEB_DIST = join(REPO, "web", "dist");

afterAll(() => cleanupTmp());

function run(args: string[], env: Record<string, string | undefined> = {}) {
  const r = spawnSync(TSX, [CLI, ...args], {
    cwd: REPO,
    encoding: "utf8",
    timeout: 180_000,
    env: { ...process.env, PI_ATLAS_CONFIG_HOME: "", PI_CODING_AGENT_DIR: "", HERDR_SOCKET_PATH: "", ...env },
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

beforeAll(async () => {
  // The CLI reads web/dist (the same bundle `npm run build:web` produces). Build it only if it is missing.
  if (!existsSync(join(WEB_DIST, "index.html"))) await buildWebBundleTo(WEB_DIST);
}, 120_000);

describe("argument and path errors exit 2 with a clear message, and write nothing", () => {
  it("missing --out", () => {
    const r = run(["export", "--config-home", fixture("config-min"), "--no-live"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("export needs --out <file.html>");
  });

  it("--out in a directory that does not exist (not created)", () => {
    const dir = tmpDir("pi-atlas-cli-");
    const out = join(dir, "missing", "x.html");
    const r = run(["export", "--config-home", fixture("config-min"), "--out", out, "--no-live"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("parent directory of --out does not exist");
    expect(existsSync(join(dir, "missing"))).toBe(false);
  });

  it("--out names a directory", () => {
    const dir = tmpDir("pi-atlas-cli-");
    const r = run(["export", "--config-home", fixture("config-min"), "--out", dir, "--no-live"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("names a directory");
  });

  it("--tier must be t1 or t2", () => {
    const dir = tmpDir("pi-atlas-cli-");
    const r = run(["export", "--config-home", fixture("config-min"), "--out", join(dir, "x.html"), "--tier", "t9"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--tier must be t1 or t2");
    expect(readdirSync(dir)).toEqual([]);
  });

  it("a config home that does not exist", () => {
    const dir = tmpDir("pi-atlas-cli-");
    const r = run(["export", "--config-home", join(dir, "absent"), "--out", join(dir, "x.html"), "--no-live"]);
    expect(r.code).toBe(2);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("success and degraded success", () => {
  it("config-min exits 0, writes one file and reports it on stdout", () => {
    const dir = tmpDir("pi-atlas-cli-");
    const out = join(dir, "min.html");
    const r = run(["export", "--config-home", fixture("config-min"), "--out", out, "--no-live"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/pi-atlas export · wrote .*min\.html · \d+ bytes/);
    expect(readdirSync(dir)).toEqual(["min.html"]);
    expect(embeddedPayload(readFileSync(out, "utf8")).live.omitted).toBe(true);
  }, 180_000);

  it("the default live path with no herdr socket configured reads absent: `Herdr: not running at export`", () => {
    const dir = tmpDir("pi-atlas-cli-");
    const out = join(dir, "live.html");
    const r = run(["export", "--config-home", fixture("config-min"), "--out", out]);
    expect(r.code).toBe(0);
    expect(readFileSync(out, "utf8")).toContain("Herdr: not running at export");
    expect(embeddedPayload(readFileSync(out, "utf8")).live.status).toBe("absent");
  }, 180_000);

  it("config-broken exits 1 (validation errors), still writes the degraded file, and prints the errors on stderr", () => {
    const dir = tmpDir("pi-atlas-cli-");
    const out = join(dir, "broken.html");
    const r = run(["export", "--config-home", fixture("config-broken"), "--out", out, "--no-live"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/ERROR dangling-skill/);
    expect(readdirSync(dir)).toEqual(["broken.html"]);
    expect(embeddedPayload(readFileSync(out, "utf8")).verification.errors.length).toBeGreaterThan(0);
  }, 180_000);
});
