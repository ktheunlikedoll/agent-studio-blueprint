import type { PayloadVerification, Tier } from "./types";
import { issueLine, layoutText, parityText, type IssueCounts } from "./derive";

export interface VerificationFooterProps {
  tier: Tier;
  /** Deterministic reason code when degraded (e.g. "arm budget exceeded"). Never wall-clock. */
  reason: string | null | undefined;
  /** v1 parity block: `not_run` reads "Roster parity: not run"; `matches`/`mismatch` as computed. */
  parity: PayloadVerification["parity"];
  generatedAt: string;
  /** Error, warning and info counts from the verification block. Only non-zero counts are shown. */
  issues?: IssueCounts;
}

/**
 * Last line of the page. ink-2 11px. Layout tier, parity, issue counts (if any), generation time.
 * The CALLER provides the `<footer>` landmark (one footer per page, v0_list.py pin). This element is the LAST DOM
 * element inside that footer, and its only <p> is the verification line.
 */
export function VerificationFooter({ tier, reason, parity, generatedAt, issues }: VerificationFooterProps) {
  const parts: string[] = [layoutText(tier, reason)];
  const parityLine = parityText(parity);
  if (parityLine) parts.push(parityLine);
  const issueText = issues ? issueLine(issues) : null;
  if (issueText) parts.push(issueText);
  parts.push(`generated ${generatedAt}`);
  return (
    <div className="pb-3 pt-1 text-11 text-ink-2">
      <p>{parts.join(" · ")}</p>
    </div>
  );
}
