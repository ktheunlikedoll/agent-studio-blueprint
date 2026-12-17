import type { ChromePayload } from "./types";
import { AppHeader } from "./AppHeader";
import { Legend } from "./Legend";
import { Outline } from "./Outline";
import { OmissionFooter } from "./OmissionFooter";
import { VerificationFooter } from "./VerificationFooter";
import { ChromeDisclosure } from "./ChromeDisclosure";
import { liveHeaderFromPayload, routeLegendItems } from "./derive";

export interface T2ListProps {
  payload: ChromePayload;
  lensOn: boolean;
  onToggleLens: () => void;
  /** The chrome shell (STRATEGY §8.2). Same language as the map: one header, one footer, one disclosure. */
  chromeOpen: boolean;
  onToggleChrome: () => void;
}

/**
 * V0 / T2 list view. The V4 reference copy made visible (STRATEGY §3.7): header, legend,
 * list, omission footer, verification footer reading "Layout: list (reason)".
 * Layout is always list here, regardless of the planned tier in the payload.
 */
export function T2List({ payload, lensOn, onToggleLens, chromeOpen, onToggleChrome }: T2ListProps) {
  return (
    <div className="mx-auto max-w-[1152px]">
      <AppHeader
        mode="list"
        live={liveHeaderFromPayload(payload)}
        unmatched={payload.live.unmatched}
        lensOn={lensOn}
        onToggleLens={onToggleLens}
        chromeOpen={chromeOpen}
        onToggleChrome={onToggleChrome}
      />
      {chromeOpen && <Legend routes={routeLegendItems(payload.routes)} />}
      <main>
        <Outline payload={payload} mode="list" lensOn={lensOn} />
      </main>
      <footer className="rule-t px-3 text-12 text-ink-2">
        <div className="flex min-h-4 items-center">
          <ChromeDisclosure expanded={chromeOpen} onToggle={onToggleChrome} controlsId="chrome-footer-region" />
        </div>
        {chromeOpen && (
          <div id="chrome-footer-region">
            <OmissionFooter omissions={payload.omissions} />
            <VerificationFooter
              tier="T2"
              reason={payload.meta.tier_reason}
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
  );
}
