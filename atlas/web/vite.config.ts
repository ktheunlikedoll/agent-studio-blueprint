// Builds the client to web/dist (served by `pi-atlas serve`). Dev server not used.
// esbuild JSX transform for TS/JSX; Tailwind v4 compiles web/src/styles/app.css (the S5/S7 chrome + canvas
// entry: cascade layers, utilities with explicit @source scanning, the xyflow layer and the token theme).
// tailwindcss/@tailwindcss/vite are pinned to the same 4.1.11 the accepted visual harness compiles with.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "/",
  esbuild: { jsx: "automatic" },
  plugins: [tailwindcss()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsDir: "assets",
    sourcemap: false,
    target: "es2022",
    // The bundled Public Sans woff2 files (theme.css @font-face, ~15KB each) are inlined as data: URIs. The offline
    // export (src/export) can only inline a stylesheet whose url()s are data: URIs, and its CSP allows font-src data: only.
    assetsInlineLimit: 65536,
    // CSS stays unminified: the ratified css_audit vendor allowance (E-2: exact-text match inside @layer xyflow)
    // cannot match minified vendor text, and auditability of the shipped CSS is worth the few KB.
    cssMinify: false,
  },
});
