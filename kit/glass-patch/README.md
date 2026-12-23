# glass-ui thinking-block patch

Glass-styled thinking blocks for pi: rounded violet frames (visible) and a
compact chip (hidden). Re-apply after every pi update (a new release overwrites the patched file; wire `apply-glass-patch.sh` into whatever post-update hook you use).

## Critical layout fact

pi >= 1.8.0 runs from a **bundled build**: `dist/bundle/cli-runtime.js` loads
`dist/bundle/chunks/chunk-*.js`. The modular files under
`dist/modes/interactive/**` are DEAD CODE in bundled releases — patching them
does nothing (this cost us an evening: the modular patch "verified" headlessly
but the TUI never changed).

The patcher (`apply_patch.py`) auto-detects the layout:
- `dist/bundle/chunks/` present → patches the chunk containing
  `AssistantMessageComponent=class` (currently `chunk-F5RK6SS3.js`)
- otherwise → patches the modular
  `dist/modes/interactive/components/assistant-message.js` (pi <= 1.7.0)

## Files

- `apply-glass-patch.sh` — wrapper: idempotent, makes pristine `.orig-glass`
  backups, syntax-verifies with `node --check`, never fatal
- `apply_patch.py` — pattern-based patcher for both layouts
- `assistant-message.js` — stashed patched modular file (pi 1.7.0 era; used
  as pattern source for the modular path)

## What the patch does

- Visible thinking: wrapped in a full-width rounded frame, `customMessageBg`
  fill, `thinkingText` border, markdown content at padding 0.
- Hidden thinking (collapsed): block-glyph thought bubble (`ThoughtBubble`) — near-white (`text`, okhsl 93%) 23-col body (3 rows: `▄…▄` / label row / `▀…▀`) with a right-aligned two-row tail (`W-7` spaces + `▄▄` / `W-10` spaces + `▄  ▀▀`); label (`⌛ <word>...`) knocked out in the thinking-box violet (`customMessageBg`) on the near-white body — the word is drawn from a 104-word synonym pool (`TB_WORDS`) via a hash of a per-message seed (`this._tbSeed` + runIndex), so each collapsed thinking run gets a random synonym (pondering, cogitating, musing, …) that stays stable across streaming deltas and re-renders. While the message is streaming (`isStreaming`), the two-row tail wiggles through 4 frames (the operator's art: left `▄` 13/12/12/13, `▀▀` 16/16/15/15, gap 2/3/2/1; `Math.floor(Date.now()/260)%4`, label static `⌛ Thinking...`); inactive returns to frame 0 (the original shape). Expanded thinking keeps the violet filled frame. Narrow terminals (< W+4) fall back to the plain label line.
- Expand/collapse behavior is pi's own (ctrl+t = all, click = one).

## Failure mode after a future pi update

The minified patterns are version-specific. If a new pi version renames or
restructures the thinking code, the patcher fails LOUDLY (exit 1, warning in
the post-update hook output) and pi keeps stock rendering — never broken.
Fix: re-derive `CHUNK_OLD`/`CHUNK_NEW` in `apply_patch.py` from the new
release's unpatched chunk, or restore from `.orig-glass` and skip.
