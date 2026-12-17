import type { ChromePayload, PayloadBar, PayloadRoute, PayloadStation } from "./types";
import { StateGlyph, StationMark } from "./Glyphs";
import {
  barAriaLabel,
  barCountText,
  barKindLabel,
  barUsers,
  modelMixText,
  pluralStations,
  routeLiveText,
  routeUses,
  sortedBars,
  sortedRoutes,
  sortedStations,
  stationAriaLabel,
  stationModelText,
  stationState,
  STATE_WORD,
} from "./derive";

export interface OutlineProps {
  payload: ChromePayload;
  /**
   * "reference": visually hidden with the clip pattern (sr-only), NOT display:none,
   *            so every element stays in the accessibility tree (reference copy = canvas).
   * "list":      the visible T2 list. Adds the "uses:" line per route (STRATEGY §3.7).
   */
  mode: "reference" | "list";
  /** Infrastructure lens. Off: bar names are read-only text for AT only (D-C). */
  lensOn: boolean;
}

/**
 * V4 reference copy. Every derived element, in R1–R8 order, stations alphabetical, bars
 * numerically, plus omissions context (unreadable files, parity mismatches,
 * warnings). In list mode the same content is the visible view. The canvas and this outline
 * share accessible-name helpers (derive.ts), so their sets and names agree (§3.5).
 */
export function Outline({ payload, mode, lensOn }: OutlineProps) {
  const visible = mode === "list";
  const routes = sortedRoutes(payload);
  const bars = sortedBars(payload);
  const { verification } = payload;

  return (
    <section aria-label={visible ? "Map as list" : "Outline"} className={visible ? "px-3 py-3" : "sr-only"}>
      <ol>
        {routes.map((route) => (
          <RouteRow key={route.id} payload={payload} route={route} visible={visible} />
        ))}
      </ol>

      {bars.length > 0 && (
        <section aria-labelledby="outline-bars" className="rule-t py-2">
          <h2 id="outline-bars" className="text-13 font-semibold">
            Interchanges
          </h2>
          <ol className="mt-1">
            {bars.map((bar) => (
              <BarRow key={bar.id} payload={payload} bar={bar} lensOn={lensOn} visible={visible} />
            ))}
          </ol>
        </section>
      )}

      {verification.unreadable.length > 0 && (
        <section aria-labelledby="outline-unreadable" className="rule-t py-2 text-12 text-ink-2">
          <h2 id="outline-unreadable" className="text-13 font-semibold text-ink">
            Config files that could not be read
          </h2>
          <ul className="mt-1">
            {verification.unreadable.map((u) => (
              <li key={u.path}>
                {u.path}: {u.reason}
              </li>
            ))}
          </ul>
        </section>
      )}

      {verification.parity.status === "mismatch" && (
        <section aria-labelledby="outline-parity" className="rule-t py-2 text-12 text-ink-2">
          <h2 id="outline-parity" className="text-13 font-semibold text-ink">
            Roster parity mismatches
          </h2>
          <ul className="mt-1">
            {verification.parity.mismatches.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </section>
      )}

      {verification.errors.length > 0 && (
        <section aria-labelledby="outline-errors" className="rule-t py-2 text-12 text-ink-2">
          <h2 id="outline-errors" className="text-13 font-semibold text-ink">
            Errors
          </h2>
          <ul className="mt-1">
            {verification.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </section>
      )}

      {verification.warnings.length > 0 && (
        <section aria-labelledby="outline-warnings" className="rule-t py-2 text-12 text-ink-2">
          <h2 id="outline-warnings" className="text-13 font-semibold text-ink">
            Warnings
          </h2>
          <ul className="mt-1">
            {verification.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      )}

      {/* Info-severity issues: documented mechanisms reported for the record (§3.5 outline parity). Never counted as broken. */}
      {verification.infos.length > 0 && (
        <section aria-labelledby="outline-infos" className="rule-t py-2 text-12 text-ink-2">
          <h2 id="outline-infos" className="text-13 font-semibold text-ink">
            Infos
          </h2>
          <ul className="mt-1 text-11">
            {verification.infos.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

/* Focusable only when visible. Hidden reference copy must never take keyboard focus. */
function RouteRow({ payload, route, visible }: { payload: ChromePayload; route: PayloadRoute; visible: boolean }) {
  // Payload v1 field: the route count is station_count (not a recount of stations).
  const n = route.station_count;
  const live = routeLiveText(payload, route);
  const uses = routeUses(payload, route);
  const headingId = `route-${route.id}`;
  return (
    <li className="rule-t py-2">
      <section aria-labelledby={headingId}>
        <h2
          id={headingId}
          tabIndex={visible ? 0 : undefined}
          aria-label={`Route ${route.id}, ${route.terminus}, ${pluralStations(n)}, ${live}`}
          className="group flex items-baseline gap-2 text-13"
        >
          <span className="font-semibold text-ink">{route.id}</span>
          {/* Terminus goes to 600 on hover or focus (§2.3). It is the last thing on the line, so nothing reflows. */}
          <span className="font-regular text-ink group-hover:font-semibold group-focus-visible:font-semibold">
            {route.terminus}
          </span>
        </h2>
        <p className="text-11 text-ink-2">
          {pluralStations(n)} · {live}
        </p>
        {n > 0 && <p className="text-11 text-ink-2">{modelMixText(route)}</p>}
        {visible && <p className="text-11 text-ink-2">uses: {uses.length > 0 ? uses.join(", ") : "none shared"}</p>}

        {n > 0 && (
          <ol className="mt-1">
            {sortedStations(route).map((station) => (
              <StationRow key={station.id} payload={payload} station={station} visible={visible} />
            ))}
          </ol>
        )}
      </section>
    </li>
  );
}

function StationRow({ payload, station, visible }: { payload: ChromePayload; station: PayloadStation; visible: boolean }) {
  const state = stationState(payload, station);
  const word = STATE_WORD[state];
  const name = `${stationAriaLabel(station, state)}${station.express ? ", declares spawn capability" : ""}`;
  return (
    <li className="py-1">
      <div role="group" tabIndex={visible ? 0 : undefined} aria-label={name} className="flex items-start gap-2">
        <StationMark express={station.express} />
        <div className="min-w-0">
          <p className="flex items-center gap-1 text-12 text-ink">
            <StateGlyph state={state} />
            <span>{station.identity}</span>
            {station.express && <span className="text-11 text-ink-2">express</span>}
          </p>
          <p className="pl-[20px] text-11 text-ink-2">
            {stationModelText(station.model)} · {word}
          </p>
          {visible && <p className="pl-[20px] text-11 text-ink-2">{station.provenance}</p>}
        </div>
      </div>
    </li>
  );
}

function BarRow({ payload, bar, lensOn, visible }: { payload: ChromePayload; bar: PayloadBar; lensOn: boolean; visible: boolean }) {
  const users = barUsers(payload, bar);
  const kindLabel = barKindLabel(bar);
  const kindName = `${kindLabel} ${bar.name}`;
  return (
    <li className="py-1">
      <div role="group" tabIndex={visible ? 0 : undefined} aria-label={barAriaLabel(bar)} className="flex flex-col">
        <p className="text-13 text-ink">
          <span className="font-semibold">{bar.id}</span> · {barCountText(bar)}
        </p>
        {lensOn ? (
          <p className="text-12 text-ink">
            {bar.name} <span className="text-ink-2">({kindLabel})</span>
          </p>
        ) : (
          <span className="sr-only">{kindName}</span>
        )}
        <p className="text-11 text-ink-2">
          used by{" "}
          {users.map((u, i) => (
            <span key={`${u.route}-${u.station}`}>
              {i > 0 && ", "}
              {u.identity} ({u.route})
            </span>
          ))}
        </p>
      </div>
    </li>
  );
}
