import { useId } from "react";
import type { StationState } from "./types";

/*
 * Live-state glyphs (STRATEGY §2.7, with D-D applied):
 *   running  filled dot       ink          (no hue)
 *   idle     hollow circle      ink-2
 *   blocked  filled square    block        (the ONLY hue in the system, on the glyph)
 *   unknown  hatched square   ink-2        (45° hatch; never drawn as idle or healthy)
 *
 * All shapes draw in currentColor so forced-colours keeps the structure. Glyphs
 * are decorative (aria-hidden): the word beside them carries the meaning.
 *
 * Animated glyphs stack all four shapes in one box and change only opacity
 * (120ms, see .state-glyph in theme.css). Nothing moves, resizes or reflows.
 */

const COLOR_CLASS: Record<StationState, string> = {
  running: "text-ink",
  idle: "text-ink-2",
  blocked: "text-block",
  unknown: "text-ink-2",
};

function Shape({ state, hatchId }: { state: StationState; hatchId: string }) {
  switch (state) {
    case "running":
      return <circle cx="6" cy="6" r="4.5" fill="currentColor" />;
    case "idle":
      return <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="1.5" />;
    case "blocked":
      return <rect x="1.5" y="1.5" width="9" height="9" fill="currentColor" />;
    case "unknown":
      return (
        <>
          <defs>
            <pattern id={hatchId} width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="3" stroke="currentColor" strokeWidth="1.5" />
            </pattern>
          </defs>
          <rect x="1.5" y="1.5" width="9" height="9" fill={`url(#${hatchId})`} stroke="currentColor" strokeWidth="1.5" />
        </>
      );
  }
}

const ALL_STATES: StationState[] = ["running", "idle", "blocked", "unknown"];

export function StateGlyph({ state, animated = true }: { state: StationState; animated?: boolean }) {
  const raw = useId();
  const base = `hatch-${raw.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const colour = COLOR_CLASS[state];

  if (!animated) {
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false" className={`inline-block shrink-0 ${colour}`}>
        <Shape state={state} hatchId={`${base}-static`} />
      </svg>
    );
  }

  return (
    <span className="relative inline-block h-[12px] w-[12px] shrink-0" aria-hidden="true">
      {ALL_STATES.map((s) => (
        <svg
          key={s}
          width="12"
          height="12"
          viewBox="0 0 12 12"
          focusable="false"
          data-state={s}
          data-on={s === state ? "true" : "false"}
          className={`state-glyph absolute inset-0 ${COLOR_CLASS[s]}`}
        >
          <Shape state={s} hatchId={`${base}-${s}`} />
        </svg>
      ))}
    </span>
  );
}

/*
 * Station mark (element-class grammar, art lane cycle 1; spec: tests/visual/_grammar-spec.md §1).
 * A station is an OPEN circle centred on its lane: 11px outer diameter, 1.5px stroke. It replaces the
 * perpendicular tick, whose silhouette a vertical bar's stroke nearly matches. The circle is never filled:
 * a filled dot is the running state (P3). An express station (spawn capability) adds one outer concentric
 * circle: 18px outer diameter. Air between the two circles is 2.0px: at 1.0px (the first ship) the two circles
 * merged into one heavier circle at 1:1 and the express silhouette was lost — art-director cycle-1 decision
 * (option C of three; see _grammar-spec.md §1). Drawn in currentColor (ink), inside a 20×20 box centred in
 * the 24px hit box (offset left/top 2px).
 */
const STATION_R = 4.75; // centreline radius: outer radius 5.5 (11px outer diameter), 1.5px stroke
const EXPRESS_R = 8.25; // centreline radius: outer radius 9 (18px outer diameter), 1.5px stroke; air to the inner circle 2.0px

export function StationMark({ express }: { express: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false" className="shrink-0 text-ink">
      <circle cx="10" cy="10" r={STATION_R} fill="none" stroke="currentColor" strokeWidth="1.5" />
      {express && <circle cx="10" cy="10" r={EXPRESS_R} fill="none" stroke="currentColor" strokeWidth="1.5" />}
    </svg>
  );
}
