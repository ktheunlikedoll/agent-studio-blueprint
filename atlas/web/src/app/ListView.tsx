// The V0 T2 list: the outline made visible. Routes R1..R8 in order, stations alphabetical,
// interchanges numerically, then issues, unreadable files and parity detail. Derived data only.

import type { Payload, PayloadRoute, PayloadStation } from "../../../src/shared/payload";
import { AppHeader, ChromeFooter, Legend } from "./Chrome";
import {
  barKindLabel,
  barLine,
  barNameLine,
  parityLine,
  routeHeading,
  routeLiveText,
  sortedBars,
  sortedRoutes,
  sortedStations,
  stationMeta,
  stationState,
} from "./view-text";

export interface ListViewProps {
  payload: Payload;
  lensOn: boolean;
  onToggleLens: () => void;
  refreshError: string | null;
  /** The chrome shell (STRATEGY §8.2): one boolean, shared by the header and the footer disclosures. */
  chromeOpen: boolean;
  onToggleChrome: () => void;
}

export function ListView({ payload, lensOn, onToggleLens, refreshError, chromeOpen, onToggleChrome }: ListViewProps) {
  const routes = sortedRoutes(payload);
  const agentTotal = payload.counts.agents + payload.counts.builtins;
  return (
    <div className="page">
      <AppHeader
        payload={payload}
        lensOn={lensOn}
        onToggleLens={onToggleLens}
        refreshError={refreshError}
        chromeOpen={chromeOpen}
        onToggleChrome={onToggleChrome}
      />
      {chromeOpen && (
        <div id="v0-chrome-header-region">
          <Legend payload={payload} />
        </div>
      )}
      <main>
        {agentTotal === 0 && <p className="empty-state">No agents found in this config home. Nothing is drawn.</p>}
        <section aria-label="Map as list" className="routes">
          <ol>
            {routes.map((route) => (
              <RouteRow key={route.id} payload={payload} route={route} />
            ))}
          </ol>
        </section>
        <InterchangesSection payload={payload} lensOn={lensOn} />
        <IssuesSection payload={payload} />
        <UnreadableSection payload={payload} />
        <ParitySection payload={payload} />
      </main>
      <ChromeFooter payload={payload} chromeOpen={chromeOpen} onToggleChrome={onToggleChrome} />
    </div>
  );
}

function RouteRow({ payload, route }: { payload: Payload; route: PayloadRoute }) {
  const headingId = `route-${route.id}`;
  const stations = sortedStations(route);
  return (
    <li className="route rule-t">
      <section aria-labelledby={headingId}>
        <h2 id={headingId} className="route-heading">
          {routeHeading(route)}
        </h2>
        <p className="route-live">{routeLiveText(payload, route)}</p>
        {route.empty && <p className="route-empty">Empty route: no readable agents. Not drawn; listed here and in Issues.</p>}
        {stations.length > 0 && (
          <ol className="stations">
            {stations.map((station) => (
              <StationRow key={station.id} payload={payload} station={station} />
            ))}
          </ol>
        )}
      </section>
    </li>
  );
}

function StationRow({ payload, station }: { payload: Payload; station: PayloadStation }) {
  const state = stationState(payload, station);
  return (
    <li className="station">
      <Tick express={station.express} />
      <div className="station-text">
        <p className="identity">
          {station.identity}
          {station.express && <span className="express"> express</span>}
        </p>
        <p className="meta">{stationMeta(station.model, state)}</p>
        <p className="provenance">{station.provenance}</p>
      </div>
    </li>
  );
}

/** Placeholder tick: one line per agent, two lines when the agent declares spawn capability. */
function Tick({ express }: { express: boolean }) {
  return (
    <svg className="tick" width="12" height="16" viewBox="0 0 12 16" aria-hidden="true" focusable="false">
      {express ? (
        <>
          <line x1="4" y1="2" x2="4" y2="14" stroke="currentColor" strokeWidth="1.5" />
          <line x1="8" y1="2" x2="8" y2="14" stroke="currentColor" strokeWidth="1.5" />
        </>
      ) : (
        <line x1="6" y1="2" x2="6" y2="14" stroke="currentColor" strokeWidth="1.5" />
      )}
    </svg>
  );
}

function InterchangesSection({ payload, lensOn }: { payload: Payload; lensOn: boolean }) {
  const bars = sortedBars(payload);
  if (bars.length === 0) return null;
  const routeOf = new Map<string, string>();
  const identityOf = new Map<string, string>();
  for (const route of payload.routes) {
    for (const s of route.stations) {
      routeOf.set(s.id, route.id);
      identityOf.set(s.id, s.identity);
    }
  }
  const usersOf = new Map(payload.outline.bars.map((b) => [b.id, b.station_ids]));
  return (
    <section aria-labelledby="interchanges-heading" className="interchanges rule-t">
      <h2 id="interchanges-heading" className="section-heading">
        Interchanges
      </h2>
      <ol>
        {bars.map((bar) => {
          const users = usersOf.get(bar.id) ?? [];
          return (
            <li key={bar.id} className="bar">
              <p className="bar-line">{barLine(bar)}</p>
              {lensOn ? <p className="bar-name">{barNameLine(bar)}</p> : <span className="sr-only">{barNameLine(bar)}</span>}
              <p className="provenance">
                used by:{" "}
                {users.map((id, i) => (
                  <span key={id}>
                    {i > 0 && ", "}
                    {identityOf.get(id) ?? id} ({routeOf.get(id) ?? "?"})
                  </span>
                ))}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function IssuesSection({ payload }: { payload: Payload }) {
  const { errors, warnings, infos } = payload.verification;
  if (errors.length === 0 && warnings.length === 0 && infos.length === 0) return null;
  return (
    <section aria-labelledby="issues-heading" className="issues rule-t">
      <h2 id="issues-heading" className="section-heading">
        Issues
      </h2>
      <p className="issues-count">
        {errors.length} {errors.length === 1 ? "error" : "errors"}, {warnings.length} {warnings.length === 1 ? "warning" : "warnings"}
        {infos.length > 0 && `, ${infos.length} ${infos.length === 1 ? "info" : "infos"}`}
      </p>
      {errors.length > 0 && (
        <ul>
          {errors.map((e, i) => (
            <li key={`e${i}`}>
              <span className="severity">error</span> {e}
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul>
          {warnings.map((w, i) => (
            <li key={`w${i}`} className="warning">
              <span className="severity">warning</span> {w}
            </li>
          ))}
        </ul>
      )}
      {infos.length > 0 && (
        <ul>
          {infos.map((n, i) => (
            <li key={`i${i}`}>
              <span className="severity">info</span> {n}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function UnreadableSection({ payload }: { payload: Payload }) {
  const { unreadable } = payload.verification;
  if (unreadable.length === 0) return null;
  return (
    <section aria-labelledby="unreadable-heading" className="unreadable rule-t">
      <h2 id="unreadable-heading" className="section-heading">
        Config files that could not be read
      </h2>
      <ul>
        {unreadable.map((u) => (
          <li key={u.path}>
            {u.path}: {u.reason}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ParitySection({ payload }: { payload: Payload }) {
  const parity = payload.verification.parity;
  if (parity.status !== "mismatch") return null;
  return (
    <section aria-labelledby="parity-heading" className="parity rule-t">
      <h2 id="parity-heading" className="section-heading">
        Roster parity mismatches
      </h2>
      <p>{parityLine(parity)}</p>
      <ul>
        {parity.mismatches.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
    </section>
  );
}
