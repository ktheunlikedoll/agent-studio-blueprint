import { Fragment } from "react";
import { StateGlyph } from "./Glyphs";
import { STATE_WORD, type RouteLegendItem } from "./derive";

/**
 * Four entries (STRATEGY §2.5 + the P4 amendment v2 route-colour entry). Entries 1–3 are unchanged: copy is fixed;
 * the two load-bearing sentences ("…not rank." and "…share nothing.") may not be reworded, and the hop clause
 * (§2.10 amendment — art lane wording, pinned by test_chrome_text) is LOCKED once shipped.
 * Glyphs are static shapes, not state. Run and block keep their glyph encodings; route hues (entry 4) carry
 * department identity and are reinforced by the ink `R#` identity text beside each swatch.
 */
export function Legend({ routes }: { routes: readonly RouteLegendItem[] }) {
  return (
    <section aria-label="Legend" className="rule-b px-3 py-2 text-12 text-ink-2">
      <ul className="grid gap-x-3 gap-y-1 md:grid-cols-3">
        <li>
          R1–R8: one department per line, in alphabetical order. Each circle is an agent; a double circle means it
          declares spawn capability. Order along a line is alphabetical, not rank.
        </li>
        <li>
          A bar is a skill or MCP server used by two or more departments. Bar number · agents using it. A line from a
          station to a bar means that agent uses it. Lines that cross without a bar share nothing. A small gap at a
          crossing means the two lines pass; they do not touch.
        </li>
        <li>
          <span className="mr-2 inline-flex items-center gap-1 whitespace-nowrap">
            <StateGlyph state="running" animated={false} />
            {STATE_WORD.running}
          </span>{" "}
          <span className="mr-2 inline-flex items-center gap-1 whitespace-nowrap">
            <StateGlyph state="idle" animated={false} />
            {STATE_WORD.idle}
          </span>{" "}
          <span className="mr-2 inline-flex items-center gap-1 whitespace-nowrap">
            <StateGlyph state="blocked" animated={false} />
            {STATE_WORD.blocked}
          </span>{" "}
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <StateGlyph state="unknown" animated={false} />
            {STATE_WORD.unknown}.
          </span>{" "}
          State never moves anything.
        </li>
        <li className="flex flex-wrap items-center gap-x-3 gap-y-1 md:col-span-3">
          <span>Route colours:</span>
          {routes.map((r) => (
            <Fragment key={r.id}>
              {" "}
              <span className="inline-flex items-center gap-1 whitespace-nowrap text-ink">
                <span aria-hidden="true" data-route-swatch={r.id} className="inline-block h-[6px] w-[14px] rounded-none" style={{ backgroundColor: r.colorVar }} />
                {`${r.id} ${r.terminus}`}
              </span>
            </Fragment>
          ))}
        </li>
      </ul>
    </section>
  );
}
