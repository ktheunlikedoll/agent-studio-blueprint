# css_audit negative control

These files are deliberately bad. `python3 tests/visual/css_audit.py tests/visual/fixtures/audit-negative`
must exit 1. They are NOT part of the web/src default scan (the audit reads web/src and
tests/visual/harness/src by default). Each planted violation is listed in the audit output.

`vendor-leak.css` (S7-ART) plants vendor-shaped declarations (`color: #999`, a `--xy-*-default` fallback,
`@keyframes dashdraw`) OUTSIDE `@layer xyflow`. The React Flow vendor allowance in css_audit.py applies only
inside that layer, so this file must still produce findings.

`route-offpalette.css` (P4 amendment v2) plants near-miss and off-palette route hues (`#4688d8`, `#aa4667`, `#ff4f9a`).
The audit's colour set is the twenty token values (six locked + eight route hues + six corvid chrome hexes), so
each must be a finding.

`corvid-offpalette.css` (CORVID amendment A-2, 2026-12-17) plants one-digit near-misses of the corvid chrome hexes
(`#ffa201`, `#313349`, `#4a3126`). The corvid allowlist is a value allowlist, so a typo must not be accepted; the
`var(--color-…)` references at the bottom of the same file are legitimate and must NOT be findings.
