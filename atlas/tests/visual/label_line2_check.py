#!/usr/bin/env python3
"""S8 ruling check (confirm cycle, art lane): station-label line 2 shows the model id's FAMILY FORM — never the
full provider-qualified string and never a one-character fragment. Evidence script (needs the built harness):

    cd tests/visual/harness && node build.mjs
    python3 tests/visual/label_line2_check.py

Serves tests/visual/harness/dist and checks, on the three key pages (T0 default expanded, T1 full expanded,
states-on):
  1. FRAGMENT BAN: every line-2 model text is `model unset`, a full family form (no ellipsis), or >= 8 readable
     characters + ellipsis (S8 floor).
  2. SHORT FORM: the text equals the independently recomputed transform of the payload model (provider prefix
     stripped, hyphen/dot-boundary truncation, 8-char floor) for the box width and state shown.
  3. FULL ID ELSEWHERE: the station's accessible name still carries the full provider-qualified id.
  4. GEOMETRY: rendered label spans (including the widened line 2) hit no arm and no other label
     (same measurement test_canvas_text.py pins).
Exit 0 = pass, 1 = fail.
"""
import json
import os
import re
import sys

from playwright.sync_api import sync_playwright

from _serve import start_server  # noqa: E402
from test_canvas_text import ARM_HIT_JS  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
MIN_CHARS = 8
# GLYPH-ONLY ruling (the operator 2026-12-01): the state word no longer renders on the label — line 2 is the model
# family form only (state glyph on line 1; words in tooltip + legend). Budget = (boxW - 20) / 5.8 chars,
# state-independent.


def short_form(model: str, box_w: float, state: str = "") -> str:
    """Mirrors web/src/chrome/derive.ts modelShortForm + line2ModelBudget (asserted equal by this script)."""
    if model in (None, ""):
        return "model unset"
    budget = max(MIN_CHARS, int((box_w - 20.0) // 5.8))
    seg = model.rsplit("/", 1)[-1]
    if len(seg) <= budget:
        return seg
    cut = max(seg.rfind("-", 0, budget), seg.rfind(".", 0, budget))
    n = cut + 1 if cut + 1 > MIN_CHARS else MIN_CHARS
    return seg[:n] + "…"


LINE2_JS = r"""() => [...document.querySelectorAll('[data-label][data-side]')].map(el => {
  const l2 = el.children[1];
  const model = l2.firstElementChild;
  // The budget lives in FLOW px (label.w from the payload): read the element's own style width, not the
  // screen rect — fit-to-content zoom divides the rect and would understate the box.
  const boxW = parseFloat(el.style.width);
  return {id: el.dataset.label, boxW,
          modelText: model.textContent,
          modelW: model.getBoundingClientRect().width / (boxW / parseFloat(el.style.width) || 1)};
})"""

OVERLAP_JS = r"""() => {
  const labs = [...document.querySelectorAll('[data-label]:not([data-lens-name])')].filter(e => e.dataset.side).map(el => {
    const rs = [el.getBoundingClientRect(), ...[...el.querySelectorAll('span')].map(c => c.getBoundingClientRect())].filter(r => r.width);
    return {id: el.dataset.label, x0: Math.min(...rs.map(r => r.left)), x1: Math.max(...rs.map(r => r.right)), y0: Math.min(...rs.map(r => r.top)), y1: Math.max(...rs.map(r => r.bottom))};
  });
  const pairs = [];
  for (let i = 0; i < labs.length; i++) for (let j = i + 1; j < labs.length; j++) {
    const a = labs[i], b = labs[j];
    if (a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5) pairs.push([a.id, b.id]);
  }
  return pairs;
}"""


def page_of(browser, base, query):
    ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
    page = ctx.new_page()
    page.goto(f"{base}?{query}", wait_until="load")
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(500)
    return ctx, page


def main() -> int:
    fixtures = {}
    for key in ("full", "full_t1"):
        with open(os.path.join(HERE, "fixtures", f"payload-{key.replace('_', '-')}.json"), encoding="utf-8") as fh:
            fixtures[key] = json.load(fh)
    models = {s["id"]: s for r in sum((f["routes"] for f in fixtures.values()), []) for s in r["stations"]}

    httpd, base = start_server()
    failures = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for name, query in [
                ("t0-default-expanded", "payload=full&view=map"),
                ("t1-full-expanded", "payload=full-t1&view=map"),
                ("states-on", "payload=full&view=map&states=on&open=R1,R2"),
            ]:
                state = "idle" if name == "states-on" else "unknown"
                ctx, page = page_of(browser, base, query)
                labels = page.evaluate(LINE2_JS)
                # 1+2: fragment ban + exact short form.
                for l in labels:
                    st = models.get(l["id"], {})
                    full = st.get("model") or ""
                    expect = short_form(full, l["boxW"], state if st.get("id") or name != "states-on" else state)
                    if full in (None, ""):
                        expect = "model unset"
                    txt = l["modelText"]
                    if txt != expect:
                        failures.append(f"[{name}] {l['id']}: line2 '{txt}' != expected '{expect}' (full '{full}')")
                    if txt != "model unset" and txt.endswith("…") and len(txt.rstrip("…")) < MIN_CHARS:
                        failures.append(f"[{name}] {l['id']}: fragment '{txt}' below the {MIN_CHARS}-char floor")
                # 3: the accessible name carries the full id.
                aria = page.evaluate(
                    "() => [...document.querySelectorAll('[aria-roledescription=station]')].map(e => [e.id, e.getAttribute('aria-label')])")
                for sid, label in aria:
                    m = models.get(sid.replace("canvas-station-", ""), {}).get("model")
                    if m and f"model {m}" not in label:
                        failures.append(f"[{name}] {sid}: aria lost the full model id")
                # 4: measured geometry with the widened line 2.
                arm_hits = page.evaluate(ARM_HIT_JS)
                if arm_hits:
                    failures.append(f"[{name}] {len(arm_hits)} label/arm hits: {sorted(map(tuple, arm_hits))[:4]}")
                overlap = page.evaluate(OVERLAP_JS)
                if overlap:
                    failures.append(f"[{name}] label/label overlaps: {overlap[:4]}")
                frag = [l for l in labels if l["modelText"].endswith("…")]
                whole = [l for l in labels if not l["modelText"].endswith("…") and l["modelText"] != "model unset"]
                print(f"[{name}] labels {len(labels)}; family form whole {len(whole)}; floored+ellipsis {len(frag)}; "
                      f"unset {sum(1 for l in labels if l['modelText'] == 'model unset')}; "
                      f"model-span min/max px {min((l['modelW'] for l in labels), default=0):.0f}/"
                      f"{max((l['modelW'] for l in labels), default=0):.0f}; "
                      f"line-2 overflow beyond box max "
                      f"{max((l['modelW'] + 20 - l['boxW'] for l in labels), default=0):.0f}px")
                if frag:
                    print(f"  floored forms: {sorted({l['modelText'] for l in frag})}")
                ctx.close()
            browser.close()
    finally:
        httpd.shutdown()
    if failures:
        print("\nFAILURES:")
        for f in failures[:20]:
            print(" -", f)
        return 1
    print("\nS8 line-2 check: PASS (family form, no fragments, full id preserved in aria, no measured arm/label collisions)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
