// Export test helpers. Fixtures only, temp dirs only. Nothing here reads or writes an owner config home.
// The web bundle is built into a temp dir (not web/dist), so these tests do not depend on a prior build.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import type { LiveAdapter, LiveSnapshot } from "../../src/live/adapter";

export { FIXTURES, REPO, fixture } from "../derive/helpers";
export { treeDigest } from "../server/helpers";

export const WEB_CONFIG = fileURLToPath(new URL("../../web/vite.config.ts", import.meta.url));

/**
 * Build the real SPA into `outDir` (a temp dir). Returns the directory.
 * NODE_ENV is pinned to production: under vitest it is `test`, which would select React's development build (about
 * twice the size). The export must measure the production bundle that `npm run build:web` ships.
 */
export async function buildWebBundleTo(outDir: string): Promise<string> {
  await build({
    configFile: WEB_CONFIG,
    mode: "production",
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: { outDir, emptyOutDir: true },
  });
  return outDir;
}

const created: string[] = [];

/** A fresh temp dir, removed by `cleanupTmp()` (each test file calls it in afterAll). */
export function tmpDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  created.push(dir);
  return dir;
}

export function cleanupTmp(): void {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** A live adapter that returns a fixed snapshot and never touches a socket. Counts calls. */
export function fakeAdapter(snapshot: LiveSnapshot | Error): LiveAdapter & { calls: number } {
  const adapter = {
    calls: 0,
    async probe() {
      return (await adapter.snapshot()).status;
    },
    async snapshot(): Promise<LiveSnapshot> {
      adapter.calls += 1;
      if (snapshot instanceof Error) throw snapshot;
      return snapshot;
    },
  };
  return adapter;
}

/** Pull the embedded payload JSON back out of an exported document. */
export function embeddedPayload(html: string): Record<string, any> {
  const m = html.match(/<script type="application\/json" id="pi-atlas-payload">([\s\S]*?)<\/script>/);
  if (!m) throw new Error("no embedded payload");
  return JSON.parse(m[1]!);
}

/** A synthetic dist directory with the given index.html and asset files. */
export function makeDist(files: Record<string, string>): string {
  const root = tmpDir("pi-atlas-exportdist-");
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
}

export function readText(path: string): string {
  return readFileSync(path, "utf8");
}
