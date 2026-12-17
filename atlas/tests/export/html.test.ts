// Export HTML assembly: CSP, escaping, the external-reference check, and the fetch shim (run against a stub window).

import { describe, expect, it } from "vitest";
import {
  EXPORT_CSP,
  assertSafeInline,
  assertSelfContained,
  escapeText,
  fetchShimScript,
  findExternalRefs,
  jsonForScript,
  renderExportHtml,
} from "../../src/export/html";

describe("CSP (the exact header chosen for the single file)", () => {
  it("is the tightest set that works with an inline-everything document", () => {
    expect(EXPORT_CSP).toBe("default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'");
  });
});

describe("jsonForScript", () => {
  it("escapes characters that can end or confuse a <script> element, and stays valid JSON", () => {
    const value = { s: "</script><!-- & \u2028 \u2029 > <b>", n: 1, nested: [{ x: "a<b" }] };
    const text = jsonForScript(value);
    expect(text).not.toMatch(/</);
    expect(text).not.toMatch(/>/);
    expect(text).not.toMatch(/&/);
    expect(text).not.toContain("\u2028");
    expect(text).not.toContain("\u2029");
    expect(JSON.parse(text)).toEqual(value);
  });
});

describe("findExternalRefs / assertSelfContained", () => {
  it("flags external src, href, stylesheet links, remote CSS url() and @import", () => {
    const bad = [
      '<script src="https://cdn.example/x.js"></script>',
      '<link rel="stylesheet" href="https://cdn.example/x.css">',
      '<img src="http://example.test/a.png">',
      '<a href="//example.test/x">x</a>',
      "<style>@font-face{src:url(https://fonts.example/a.woff2)}</style>",
      "<style>@import 'x.css';</style>",
    ];
    for (const html of bad) expect(findExternalRefs(html).length, html).toBeGreaterThan(0);
  });

  it("allows data: URIs and xmlns namespace strings", () => {
    const ok = [
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      "<style>@font-face{src:url(data:font/woff2;base64,AAAA) format(\"woff2\")}</style>",
      '<img src="data:image/png;base64,AAAA">',
    ];
    for (const html of ok) expect(findExternalRefs(html), html).toEqual([]);
  });

  it("assertSelfContained throws on an external ref and on the elkjs layout library", () => {
    expect(() => assertSelfContained('<script src="https://x.test/a.js"></script>')).toThrow(/not self-contained/);
    expect(() => assertSelfContained("<script>var x = require('elkjs')</script>")).toThrow(/elkjs/);
    expect(() => assertSelfContained('<svg xmlns="http://www.w3.org/2000/svg"></svg>')).not.toThrow();
  });
});

describe("assertSafeInline", () => {
  it("refuses a bundle body that would end its element early, and never rewrites it", () => {
    expect(() => assertSafeInline("script", "var a='</script>'")).toThrow();
    expect(() => assertSafeInline("script", "var a='<!--'")).toThrow();
    expect(() => assertSafeInline("style", "a{}</style>")).toThrow();
    expect(() => assertSafeInline("script", 'var a="<\\/script>"')).not.toThrow();
  });
});

describe("renderExportHtml", () => {
  const html = renderExportHtml({
    fontCss: "@font-face{font-family:\"Public Sans\";font-weight:400;src:url(data:font/woff2;base64,AAAA) format(\"woff2\")}",
    bundleCss: [".bundle{color:red}"],
    bundleJs: "console.log('bundle')",
    payloadJson: jsonForScript({ meta: { hash_full: "abc" } }),
    stamp: "Herdr: not running at export",
    title: "pi-atlas · export",
  });

  it("has one CSP meta, one module script, one payload element, and no external script or stylesheet link", () => {
    expect(html.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
    expect(html.match(/<script type="module">/g)).toHaveLength(1);
    expect(html.match(/id="pi-atlas-payload"/g)).toHaveLength(1);
    expect(html).not.toMatch(/<script[^>]*\bsrc=/i);
    expect(html).not.toMatch(/<link[^>]*rel="stylesheet"/i);
  });

  it("keeps the export CSS after the bundle CSS, so the font and stamp rules win", () => {
    const bundleAt = html.indexOf(".bundle{");
    const exportAt = html.indexOf('body,button{font-family:"Public Sans"');
    expect(bundleAt).toBeGreaterThan(0);
    expect(exportAt).toBeGreaterThan(bundleAt);
  });

  it("renders the stamp as escaped text in the document body, outside the React root", () => {
    const body = html.slice(html.indexOf("<body>"));
    expect(body).toContain('<p class="export-stamp" role="status">Herdr: not running at export</p>');
    expect(body.indexOf("export-stamp")).toBeLessThan(body.indexOf('id="root"'));
  });

  it("is self-contained", () => {
    expect(() => assertSelfContained(html)).not.toThrow();
  });

  it("escapeText escapes markup in the title and stamp", () => {
    expect(escapeText("a<b>&c")).toBe("a&lt;b&gt;&amp;c");
  });
});

/** Run the shim against a stub window and a stub document holding the given payload body. */
function runShim(body: string, fetchImpl: (input: string, init?: RequestInit) => Promise<Response>) {
  const doc = { getElementById: (id: string) => (id === "pi-atlas-payload" ? { textContent: body } : null) };
  const win: { fetch: (input: string, init?: RequestInit) => Promise<Response> } = { fetch: fetchImpl };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function("document", "window", "Response", fetchShimScript())(doc, win, Response);
  return win.fetch;
}

describe("fetchShimScript (answers /api/topology from the embedded payload)", () => {
  const payload = { meta: { schema: "pi-atlas.payload/v1", hash_full: "deadbeef" }, routes: [] };
  const body = jsonForScript(payload);
  const network = () => {
    throw new Error("network must not be reached");
  };

  it("GET /api/topology returns the payload with the H_full ETag", async () => {
    const fetch = runShim(body, network as never);
    const res = await fetch("/api/topology", { method: "GET", headers: {} });
    expect(res.status).toBe(200);
    expect(res.headers.get("ETag")).toBe('"deadbeef"');
    expect(await res.json()).toEqual(payload);
  });

  it("a matching If-None-Match gets 304 (the SPA keeps its payload)", async () => {
    const fetch = runShim(body, network as never);
    const res = await fetch("/api/topology", { method: "GET", headers: { "If-None-Match": '"deadbeef"' } });
    expect(res.status).toBe(304);
  });

  it("any other URL is rejected, never sent to the network", async () => {
    const fetch = runShim(body, network as never);
    await expect(fetch("https://example.test/x")).rejects.toThrow(/offline export/);
    await expect(fetch("/api/other")).rejects.toThrow(/offline export/);
  });
});
