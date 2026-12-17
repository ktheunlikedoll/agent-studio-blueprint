import type { LiveHeader } from "./types";
import { liveHeaderText } from "./derive";
import { CorvidCharacter, CorvidWordmark } from "./CorvidArt";
import { ChromeDisclosure } from "./ChromeDisclosure";

export interface AppHeaderProps {
  /** "map": Expand all / Collapse all are offered. "list": they do not apply (every route is already open). */
  mode: "map" | "list";
  /** Header live-status slot. One fixed string (see liveHeaderText). */
  live: LiveHeader;
  /** Shown as "· N unmatched" in ink-2 when N > 0. */
  unmatched: number;
  lensOn: boolean;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  onToggleLens: () => void;
  /** The chrome shell (STRATEGY §8.2). Collapsed: character, wordmark, live line, disclosure. Expanded: also the controls. */
  chromeOpen: boolean;
  onToggleChrome: () => void;
}

/**
 * The chrome header (STRATEGY §8, CORVID chrome layer). One row exactly `--header-height` (48px) when collapsed:
 * the 1 px character, the pixel wordmark (the h1, named "pi-atlas" by sr-only text), the live line, and the
 * Chrome disclosure. Expanded: the 4 px character plate, and the map controls and lens toggle appear. No vertical
 * padding: the character and the 32px controls both centre inside exactly 48px. Controls keep 32px hit areas.
 */
export function AppHeader({
  mode,
  live,
  unmatched,
  lensOn,
  onExpandAll,
  onCollapseAll,
  onToggleLens,
  chromeOpen,
  onToggleChrome,
}: AppHeaderProps) {
  const controlClass = "inline-flex h-4 items-center whitespace-nowrap px-1 text-13 font-regular text-ink";
  return (
    <header
      className={`rule-b flex min-h-[var(--header-height)] flex-wrap items-center ${
        chromeOpen ? "gap-x-3" : "gap-x-1"
      } gap-y-1 px-3 text-13`}
    >
      <CorvidCharacter scale={chromeOpen ? 4 : 1} />
      <h1 className="flex shrink-0 items-center">
        <span className="sr-only">pi-atlas</span>
        <CorvidWordmark />
      </h1>

      {chromeOpen && mode === "map" && (
        <div role="group" aria-label="Map controls" className="flex items-center gap-1">
          <button type="button" className={controlClass} onClick={onExpandAll}>
            Expand all
          </button>
          <button type="button" className={controlClass} onClick={onCollapseAll}>
            Collapse all
          </button>
        </div>
      )}

      {chromeOpen && (
        <button type="button" className={controlClass} aria-pressed={lensOn} onClick={onToggleLens}>
          Infrastructure lens: {lensOn ? "on" : "off"}
        </button>
      )}

      {/* The status takes the free width (V0 .live-status rule; flex-basis 96px keeps the disclosure on the same line
          at 390). It is one text run: it wraps at spaces, and the " · N unmatched" half is nowrap, so it never splits.
          At 390 the status column is 126px: every state fits the 48px bar except snapshot + unmatched (4 lines, 65px). */}
      <p role="status" className="ml-auto min-w-0 grow basis-[96px] text-right text-12 text-ink-2">
        {liveHeaderText(live)}
        {unmatched > 0 && (
          <>
            {" "}
            <span className="whitespace-nowrap">· {unmatched} unmatched</span>
          </>
        )}
      </p>

      <ChromeDisclosure expanded={chromeOpen} onToggle={onToggleChrome} controlsId="chrome-header-region" />
    </header>
  );
}
