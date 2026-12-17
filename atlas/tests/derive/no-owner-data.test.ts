// No owner data in committed code: no absolute home paths in src, bin or fixtures.
// The owner's home path is discovered at runtime (os.homedir / userInfo), never written here.

import { describe, expect, it } from "vitest";
import { homedir, userInfo } from "node:os";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join, relative } from "node:path";
import { REPO } from "./helpers";

const SCANNED = ["src", "bin", "fixtures"];
const TEXT = /\.(ts|tsx|js|mjs|json|md|txt)$/;

function walk(dir: string, visit: (path: string, isLink: boolean) => void): void {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) visit(p, true);
    else if (st.isDirectory()) walk(p, visit);
    else visit(p, false);
  }
}

describe("no owner data in committed src, bin and fixtures", () => {
  const needles: string[] = [];
  const home = homedir();
  if (home.length > 6) needles.push(home);
  const user = userInfo().username;
  if (user.length >= 4) needles.push(user);

  it("no owner home path or account name appears in committed text files", () => {
    const hits: string[] = [];
    for (const top of SCANNED) {
      walk(join(REPO, top), (file, isLink) => {
        if (isLink || !TEXT.test(file)) return;
        const text = readFileSync(file, "utf8");
        for (const needle of needles) {
          if (text.includes(needle)) hits.push(`${relative(REPO, file)} contains owner marker`);
        }
        if (/(^|[\s"'(=])\/home\//.test(text)) hits.push(`${relative(REPO, file)} contains an absolute /home/ path`);
      });
    }
    expect(hits).toEqual([]);
  });

  it("fixture symlinks use relative link text only", () => {
    const bad: string[] = [];
    walk(join(REPO, "fixtures"), (file, isLink) => {
      if (isLink && readlinkSync(file).startsWith("/")) bad.push(relative(REPO, file));
    });
    expect(bad).toEqual([]);
  });
});
