// Static checks on source (AC-4 client and server surface). Reads committed source only.

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { REPO } from "./helpers";

function filesUnder(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p, ext));
    else if (ext.test(p)) out.push(p);
  }
  return out.sort();
}

const SERVER_SOURCE = filesUnder(join(REPO, "src", "server"), /\.ts$/);
const CLIENT_SOURCE = filesUnder(join(REPO, "web", "src", "app"), /\.(ts|tsx)$/);
const WRITE_API = /\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|mkdir|mkdirSync|rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|rename|renameSync|copyFile|copyFileSync|cp|cpSync|truncate|truncateSync|symlink|symlinkSync|chmod|chmodSync|utimes|utimesSync|openSync|open|createFile)\s*\(/;

describe("server source never writes", () => {
  it("src/server and the shared payload module call no write API", () => {
    const files = [...SERVER_SOURCE, join(REPO, "src", "shared", "payload.ts")];
    const hits: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8").replace(/\/\/.*$/gm, "");
      const m = WRITE_API.exec(text);
      if (m) hits.push(`${relative(REPO, file)}: ${m[0]}`);
    }
    expect(hits).toEqual([]);
  });

  it("no CORS header is ever set in the server source", () => {
    for (const file of SERVER_SOURCE) {
      expect(readFileSync(file, "utf8")).not.toMatch(/access-control-/i);
    }
  });

  it("the server binds loopback only: the only listen call passes LOOPBACK_HOST", () => {
    const index = readFileSync(join(REPO, "src", "server", "index.ts"), "utf8");
    const listen = index.match(/server\.listen\(([^)]*)\)/g) ?? [];
    expect(listen).toHaveLength(1);
    expect(listen[0]).toContain("LOOPBACK_HOST");
    expect(index).toContain('LOOPBACK_HOST = "127.0.0.1"');
  });
});

describe("client fetch audit (AC-4: no non-GET fetch from the page)", () => {
  it("every fetch call in web/src/app is a GET (no method other than GET anywhere)", () => {
    const methods = new Set<string>();
    const fetchSites: string[] = [];
    for (const file of CLIENT_SOURCE) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/method\s*:\s*["'`]([A-Za-z]+)["'`]/g)) methods.add(m[1]);
      for (const m of text.matchAll(/\bfetch\(/g)) fetchSites.push(`${relative(REPO, file)}`);
    }
    expect([...methods]).toEqual(["GET"]);
    expect(fetchSites.length).toBeGreaterThan(0);
    expect([...new Set(fetchSites)].sort()).toEqual(["web/src/app/App.tsx"]);
  });

  it("no non-GET verb appears as a string anywhere in the client", () => {
    for (const file of CLIENT_SOURCE) {
      const text = readFileSync(file, "utf8");
      expect([file, /["'`](POST|PUT|PATCH|DELETE|OPTIONS|TRACE)["'`]/.test(text)]).toEqual([file, false]);
    }
  });

  it("the topology poll is the only network call the client makes", () => {
    const client = CLIENT_SOURCE.map((f) => readFileSync(f, "utf8")).join("\n");
    expect(client).toContain('TOPOLOGY_PATH = "/api/topology"');
    expect(client).not.toMatch(/\bXMLHttpRequest\b|\bnew WebSocket\b|\bnavigator\.sendBeacon\b|\bEventSource\b/);
  });
});
