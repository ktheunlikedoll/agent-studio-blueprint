import type { PayloadOmissions } from "./types";
import { omissionLines } from "./derive";

/**
 * Omission lines under the canvas, one per applicable omission, ink-2 12px.
 * "Who commands whom" is always present (locked v1 omission). Other lines appear
 * only when their count is greater than zero. The caller (the chrome footer) owns the rule and the page padding.
 */
export function OmissionFooter({ omissions }: { omissions: PayloadOmissions }) {
  const lines = omissionLines(omissions);
  return (
    <section aria-label="Omissions" className="py-2 text-12 text-ink-2">
      <ul>
        {lines.map((line) => (
          <li key={line.key}>{line.text}</li>
        ))}
      </ul>
    </section>
  );
}
