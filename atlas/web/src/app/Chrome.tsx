// Page chrome for the V0 list: header, legend, omission footer, chrome footer. Text comes from view-text.ts.
// Placeholder styling only (v0.css). The collapsed/expanded language is the same as web/src/chrome/ (STRATEGY §8):
// one `chromeOpen` boolean drives both the header and the footer disclosure, and collapsed = content not rendered.
// Classes in this directory are v0.css classes only (web/src/app is not Tailwind-scanned). The three art/disclosure
// pieces come from ../chrome, whose Tailwind utilities are generated because web/src/chrome is in @source.

import type { Payload } from "../../../src/shared/payload";
import { ChromeDisclosure, CorvidCharacter, CorvidWordmark } from "../chrome";
import { headerLiveText, legendEntries, omissionTexts, verificationLine } from "./view-text";

export function AppHeader(props: {
  payload: Payload;
  lensOn: boolean;
  onToggleLens: () => void;
  refreshError: string | null;
  /** The chrome shell (STRATEGY §8.2). Collapsed: character, wordmark, live line, disclosure. Expanded: + the lens. */
  chromeOpen: boolean;
  onToggleChrome: () => void;
}) {
  const { payload, lensOn, onToggleLens, refreshError, chromeOpen, onToggleChrome } = props;
  return (
    <header className="app-header rule-b">
      <CorvidCharacter scale={1} />
      <h1 className="wordmark">
        <span className="sr-only">pi-atlas</span>
        <CorvidWordmark />
      </h1>
      {chromeOpen && (
        <button type="button" className="control" aria-pressed={lensOn} onClick={onToggleLens}>
          Infrastructure lens: {lensOn ? "on" : "off"}
        </button>
      )}
      <p role="status" className="live-status">
        {headerLiveText(payload)}
        {refreshError !== null && <span className="refresh-error"> · could not refresh ({refreshError}); showing last good payload</span>}
      </p>
      <ChromeDisclosure expanded={chromeOpen} onToggle={onToggleChrome} controlsId="v0-chrome-header-region" />
    </header>
  );
}

export function Legend({ payload }: { payload: Payload }) {
  return (
    <section aria-label="Legend" className="legend rule-b">
      <ul>
        {legendEntries(payload).map((entry) => (
          <li key={entry}>{entry}</li>
        ))}
      </ul>
    </section>
  );
}

export function OmissionFooter({ payload }: { payload: Payload }) {
  return (
    <section aria-label="Omissions" className="omissions rule-t">
      <ul>
        {omissionTexts(payload.omissions).map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The one footer of the V0 list (the `<footer>` landmark; v0_list.py selects `footer.verification`). Collapsed: a
 * slim 32px bar carrying only the Chrome disclosure. Expanded: the omissions, then the verification line, which is
 * the ONLY <p> in the footer and its LAST DOM element. The bar holds no <p>.
 */
export function ChromeFooter({
  payload,
  chromeOpen,
  onToggleChrome,
}: {
  payload: Payload;
  chromeOpen: boolean;
  onToggleChrome: () => void;
}) {
  return (
    <footer className="verification">
      <div className="chrome-footer-bar">
        <ChromeDisclosure expanded={chromeOpen} onToggle={onToggleChrome} controlsId="v0-chrome-footer-region" />
      </div>
      {chromeOpen && (
        <div id="v0-chrome-footer-region">
          <OmissionFooter payload={payload} />
          <p className="verification-line">{verificationLine(payload)}</p>
        </div>
      )}
    </footer>
  );
}
