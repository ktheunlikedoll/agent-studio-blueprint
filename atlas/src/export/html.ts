// Export HTML assembly (STRATEGY §4.11). Pure string work: no I/O, no clock, no network.
// One self-contained document: inline CSS (bundle + font + export rules), inline JS bundle, inline payload JSON.
//
// The SPA polls `GET /api/topology` with `window.fetch`. The export cannot serve that route, so a small
// classic script installed before the bundle answers that one path from the embedded payload and rejects
// every other fetch. The web bundle is not edited.

/**
 * Document CSP, carried as a <meta http-equiv> tag (a single file has no response headers).
 * Tightest set that works with an inline-everything document: nothing is fetchable and no URL is loaded.
 */
export const EXPORT_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

/** Path the SPA polls. The shim answers this path and nothing else. */
export const EXPORT_TOPOLOGY_PATH = "/api/topology";

/** Export-only rules. Bundle CSS comes first; these win by order (same specificity). */
export const EXPORT_CSS = [
  'body,button{font-family:"Public Sans",ui-sans-serif,system-ui,sans-serif}',
  ".export-stamp{margin:0;padding:8px 16px;font-size:12px;line-height:20px;color:var(--ink-2)}",
  // The SPA's own header status is replaced by the export stamp, so the copy is stated once.
  ".live-status{display:none}",
  // The chrome AppHeader's live line is a role=status <p> inside <header> and carries no .live-status class;
  // the export stamp (also role=status) sits outside <header>, so this hides only the chrome copy.
  "header [role='status']{display:none}",
].join("\n");

export interface ExportHtmlParts {
  /** Font @font-face declarations (base64 woff2). */
  fontCss: string;
  /** Web bundle stylesheet bodies, in document order. */
  bundleCss: string[];
  /** Web bundle module body (one file). */
  bundleJs: string;
  /** The payload, already passed through `jsonForScript` (safe inside a <script> element). */
  payloadJson: string;
  /** The export header copy. Plain text. */
  stamp: string;
  /** Page title. */
  title: string;
}

/**
 * JSON for embedding inside a <script> element. Escapes the characters that can end the element or
 * change how the page parses. The result is still valid JSON.
 */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * The fetch shim. Reads the payload from its own <script type="application/json"> element, so the JSON
 * is parsed once and the ETag is the payload's H_full. A matching If-None-Match gets 304.
 */
export function fetchShimScript(): string {
  return [
    "(function(){",
    '  var el = document.getElementById("pi-atlas-payload");',
    "  var body = el ? el.textContent : null;",
    "  var etag = body ? '\"' + JSON.parse(body).meta.hash_full + '\"' : null;",
    "  window.fetch = function(input, init) {",
    '    var url = typeof input === "string" ? input : (input && input.url) || "";',
    `    if (url !== ${JSON.stringify(EXPORT_TOPOLOGY_PATH)} || body === null) {`,
    '      return Promise.reject(new TypeError("offline export: no network"));',
    "    }",
    "    var headers = (init && init.headers) || {};",
    '    if (headers["If-None-Match"] === etag) return Promise.resolve(new Response(null, { status: 304, headers: { ETag: etag } }));',
    '    return Promise.resolve(new Response(body, { status: 200, headers: { "Content-Type": "application/json", ETag: etag } }));',
    "  };",
    "})();",
  ].join("\n");
}

/** Escaped text for an element body. */
export function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Assemble the document. The caller runs `assertSelfContained` on the result before writing. */
export function renderExportHtml(parts: ExportHtmlParts): string {
  const css = [parts.fontCss, ...parts.bundleCss, EXPORT_CSS].filter((s) => s.length > 0).join("\n");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8" />',
    `<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP}" />`,
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    '<meta name="color-scheme" content="dark" />',
    `<title>${escapeText(parts.title)}</title>`,
    `<style>\n${css}\n</style>`,
    `<script type="application/json" id="pi-atlas-payload">${parts.payloadJson}</script>`,
    `<script>\n${fetchShimScript()}\n</script>`,
    "</head>",
    "<body>",
    `<p class="export-stamp" role="status">${escapeText(parts.stamp)}</p>`,
    '<div id="root"></div>',
    `<script type="module">\n${parts.bundleJs}\n</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/**
 * The document with the bodies of <script> and <style> elements removed (their opening tags are kept). The
 * bodies are bundle code: a JS string may contain markup text, which is not markup. Structure is what the
 * self-contained check reads. Network reach from inside the bundle is refused by the CSP, and the offline
 * browser test counts every request.
 */
export function documentStructure(html: string): string {
  return html.replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, "$1$2").replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, "$1$2");
}

/**
 * Snippets in `html` that would load or reach an external resource: src/href to http(s) or protocol-relative,
 * a stylesheet <link>, a <script src>, or a CSS url()/@import to a remote target. Empty = self-contained.
 * `data:` and `xmlns` strings are allowed.
 */
export function findExternalRefs(html: string): string[] {
  const hits: string[] = [];
  const attr = /\b(src|href|action|poster|srcset|data)\s*=\s*["']?\s*(https?:|\/\/)/gi;
  for (const m of html.matchAll(attr)) hits.push(m[0]);
  for (const m of html.matchAll(/<link\b[^>]*\brel\s*=\s*["']?\s*stylesheet/gi)) hits.push(m[0]);
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=/gi)) hits.push(m[0]);
  for (const m of html.matchAll(/url\(\s*["']?\s*(https?:|\/\/|\/)/gi)) hits.push(m[0]);
  for (const m of html.matchAll(/@import\b/gi)) hits.push(m[0]);
  return hits;
}

/** Throws when the document reaches outside itself, or when the elkjs layout library leaked into it. */
export function assertSelfContained(html: string): void {
  const refs = findExternalRefs(documentStructure(html));
  if (refs.length > 0) throw new Error(`export is not self-contained: ${refs.slice(0, 3).join(" | ")}`);
  if (/elkjs/i.test(html)) throw new Error("export contains the elkjs layout library, which must run at export time only");
}

/** Throws on an inline-text hazard in a bundle body that would end its element early. Never mangles the body. */
export function assertSafeInline(kind: "script" | "style", body: string): void {
  const close = kind === "script" ? /<\/script/i : /<\/style/i;
  if (close.test(body) || /<!--/.test(body)) throw new Error(`web bundle ${kind} body contains a closing tag or comment opener`);
}
