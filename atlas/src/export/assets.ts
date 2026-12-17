// Export asset reads. Read-only: the web bundle (built by `npm run build:web`) and the bundled font.
// Nothing here writes. Refuses a bundle that is not one JS module plus CSS, because only that shape can be inlined.

import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { assertSafeInline } from "./html";

/** Built SPA: <repo>/web/dist, resolved from this file (src/export -> repo root). */
export const DEFAULT_EXPORT_WEB_DIST = fileURLToPath(new URL("../../web/dist", import.meta.url));

/** Font weights shipped in the export (STRATEGY §2.8: weights 400/600). */
export const FONT_WEIGHTS = [400, 600] as const;

export class ExportAssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportAssetError";
  }
}

export interface WebBundle {
  js: string;
  css: string[];
}

/** Read the built bundle from `distDir`. Throws ExportAssetError when it is missing or not inlinable. */
export function readWebBundle(distDir: string): WebBundle {
  const indexPath = join(distDir, "index.html");
  if (!existsSync(indexPath)) {
    throw new ExportAssetError(`web bundle not found at ${distDir} (run: npm run build:web)`);
  }
  const html = readFileSync(indexPath, "utf8");

  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/gi)].map((m) => m[1]!);
  const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>/gi)];
  const styles = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>/gi)].map((m) => m[1]!);
  if (scripts.length !== 1 || inlineScripts.length > 0) {
    throw new ExportAssetError(`web bundle must be one module script (found ${scripts.length}); run: npm run build:web`);
  }

  const js = readAssetText(distDir, scripts[0]!);
  assertSafeInline("script", js);
  const css = styles.map((href) => {
    let body = readAssetText(distDir, href);
    assertSafeInline("style", body);
    // Refuses any url() that is not a data: URI (the export cannot inline same-origin asset references). The
    // optional quote sits INSIDE the lookahead: a quoted data: URI (Tailwind/Lightning CSS emits url("data:…"))
    // must not backtrack into a false positive, while url("/assets/…") or url(/assets/…) still fail.
    if (/url\(\s*(?!["']?data:)/i.test(body)) {
      throw new ExportAssetError(`web bundle stylesheet ${href} references a URL; the export cannot inline it`);
    }
    // The bundle's @font-face rules are stripped: the export ships its own complete set (fontFaceCss, latin 400/600
    // per the §2.8 weight lock), so carrying the bundle's copies would duplicate ~40 KB of base64 per export.
    // Any future face must be added to FONT_WEIGHTS, not carried by the bundle.
    body = body.replace(/@font-face\s*\{[^{}]*\}/g, "");
    assertSafeInline("style", body);
    return body;
  });
  return { js, css };
}

/** Resolves an index.html asset reference inside distDir and reads it. Path escapes are refused. */
function readAssetText(distDir: string, ref: string): string {
  const rel = ref.replace(/^\/+/, "").split(/[?#]/)[0]!;
  const target = resolve(distDir, rel);
  const inside = relative(resolve(distDir), target);
  if (inside.startsWith("..") || isAbsolute(inside) || inside === "") {
    throw new ExportAssetError(`web bundle reference escapes the bundle directory: ${ref}`);
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    throw new ExportAssetError(`web bundle file missing: ${ref}`);
  }
  return readFileSync(target, "utf8");
}

/**
 * Public Sans @font-face rules (latin subset, 400 and 600), woff2 as base64 data URIs. The files come from the
 * installed @fontsource/public-sans package, so the export never fetches a font.
 */
export function fontFaceCss(): string {
  const require = createRequire(import.meta.url);
  const pkgDir = dirname(require.resolve("@fontsource/public-sans/package.json"));
  return FONT_WEIGHTS.map((weight) => {
    const file = join(pkgDir, "files", `public-sans-latin-${weight}-normal.woff2`);
    const b64 = readFileSync(file).toString("base64");
    return [
      "@font-face{",
      `font-family:"Public Sans";font-style:normal;font-weight:${weight};font-display:swap;`,
      `src:url(data:font/woff2;base64,${b64}) format("woff2");`,
      "}",
    ].join("");
  }).join("\n");
}
