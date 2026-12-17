// Builds the visual harness into tests/visual/harness/dist/ (gitignored). The harness mounts the real chrome and canvas.
// Does NOT touch the repo-root package.json or node_modules.
//   node build.mjs   (after `npm install` in this directory)
import * as esbuild from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const dist = path.join(here, "dist");
const require = createRequire(import.meta.url);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// One React copy: react / react-dom always resolve to this harness's node_modules,
// even when the importer is under web/src/chrome (which has no node_modules of its own).
const singleReact = {
  name: "single-react",
  setup(build) {
    build.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, (args) => ({
      path: require.resolve(args.path, { paths: [here] }),
    }));
  },
};

await esbuild.build({
  entryPoints: [path.join(here, "src/main.tsx")],
  outfile: path.join(dist, "app.js"),
  bundle: true,
  format: "iife",
  jsx: "automatic",
  target: ["chrome120"],
  sourcemap: false,
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [singleReact],
});

// Tailwind v4 CLI (harness-local). The harness compiles the REAL, layer-correct app entry
// (web/src/styles/app.css): cascade layers, Tailwind utilities, React Flow base.css in the xyflow layer,
// the shared theme, and the canvas sources. Tailwind resolves `tailwindcss/...` from the file that imports it
// (web/src/styles), where tailwindcss is not installed, so NODE_PATH points its resolver at the harness
// node_modules. @xyflow/react resolves from the repo root node_modules (web/src/canvas has no node_modules).
execFileSync(
  path.join(here, "node_modules/.bin/tailwindcss"),
  ["-i", path.join(repo, "web/src/styles/app.css"), "-o", path.join(dist, "app.css")],
  {
    stdio: "inherit",
    cwd: here,
    env: { ...process.env, NODE_PATH: path.join(here, "node_modules") },
  },
);

// Bundled font files (offline; referenced relatively from app.css).
cpSync(path.join(repo, "web/src/styles/fonts"), path.join(dist, "fonts"), { recursive: true });

writeFileSync(
  path.join(dist, "index.html"),
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <title>pi-atlas — chrome harness</title>
    <link rel="stylesheet" href="app.css" />
  </head>
  <body>
    <div id="root"></div>
    <script src="app.js"></script>
  </body>
</html>
`,
);
console.log("harness built:", dist);
