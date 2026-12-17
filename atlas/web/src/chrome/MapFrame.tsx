import type { ReactNode } from "react";
import type { ChromePayload, Tier } from "./types";
import { AppHeader } from "./AppHeader";
import { Legend } from "./Legend";
import { Outline } from "./Outline";
import { OmissionFooter } from "./OmissionFooter";
import { VerificationFooter } from "./VerificationFooter";
import { ChromeDisclosure } from "./ChromeDisclosure";
import { liveHeaderFromPayload, routeLegendItems } from "./derive";

export interface MapFrameProps {
  payload: ChromePayload;
  /** The canvas (art-director canvas/ slice, not part of G5) mounts here. */
  canvas?: ReactNode;
  /** Planned tier for the footer. Defaults to the payload's meta.tier. */
  tier?: Tier;
  tierReason?: string | null;
  lensOn: boolean;
  onToggleLens: () => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  /** The chrome shell (STRATEGY §8.2): one boolean, shared by the header and the footer disclosures. */
  chromeOpen: boolean;
  onToggleChrome: () => void;
}

/**
 * Default page chrome around the canvas: header, legend, canvas slot, the
 * visually hidden reference copy, omission footer, verification footer. No list.
 */
export function MapFrame({
  payload,
  canvas,
  tier,
  tierReason,
  lensOn,
  onToggleLens,
  onExpandAll,
  onCollapseAll,
  chromeOpen,
  onToggleChrome,
}: MapFrameProps) {
  // Full-viewport map view (art lane, cycle 1). The root fills the viewport height and breaks out of the
  // 1152px column the shell wraps it in (full-bleed: 100vw, centred by the 50%-50vw margin). Header, legend and
  // footers keep the 1152px column (each is its own shrink-0 row); only <main>, which holds the canvas, takes the
  // remaining height and the full width. min-h (not h): if the chrome is taller than the viewport on a small
  // screen the page scrolls, and main keeps a floor height so the canvas never collapses to nothing.
  return (
    <div className="relative flex min-h-dvh w-[100vw] ml-[calc(50%-50vw)] flex-col">
      <div className="mx-auto w-full max-w-[1152px] shrink-0">
        <AppHeader
          mode="map"
          live={liveHeaderFromPayload(payload)}
          unmatched={payload.live.unmatched}
          lensOn={lensOn}
          onToggleLens={onToggleLens}
          onExpandAll={onExpandAll}
          onCollapseAll={onCollapseAll}
          chromeOpen={chromeOpen}
          onToggleChrome={onToggleChrome}
        />
      </div>
      {chromeOpen && (
        <div id="chrome-header-region" className="mx-auto w-full max-w-[1152px] shrink-0">
          <Legend routes={routeLegendItems(payload.routes)} />
        </div>
      )}
      <main className="relative min-h-[256px] flex-1">
        {canvas}
        <Outline payload={payload} mode="reference" lensOn={lensOn} />
      </main>
      <div className="mx-auto w-full max-w-[1152px] shrink-0">
        <footer className="rule-t px-3 text-12 text-ink-2">
          <div className="flex min-h-4 items-center">
            <ChromeDisclosure expanded={chromeOpen} onToggle={onToggleChrome} controlsId="chrome-footer-region" />
          </div>
          {chromeOpen && (
            <div id="chrome-footer-region">
              <OmissionFooter omissions={payload.omissions} />
              <VerificationFooter
                tier={tier ?? payload.meta.tier}
                reason={tier ? tierReason : payload.meta.tier_reason}
                parity={payload.verification.parity}
                generatedAt={payload.meta.generated_at}
                issues={{
                  errors: payload.verification.errors.length,
                  warnings: payload.verification.warnings.length,
                  infos: payload.verification.infos.length,
                }}
              />
            </div>
          )}
        </footer>
      </div>
    </div>
  );
}
