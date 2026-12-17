#!/bin/bash
# apply-glass-patch — re-apply glass-ui patches to the ACTIVE pi release.
#
# Run after `pi update` (a new release overwrites the patched files), or
# wire it into your post-update hook. Safe to run repeatedly: skips if already applied.
# Never fatal: exits 0 unless patching genuinely failed, in which case it
# restores the pristine file so pi keeps working with stock rendering.
#
# Handles both pi layouts: bundled chunks (pi >= 1.8.0) and modular files
# (pi <= 1.7.0).
#
# Usage: apply-glass-patch.sh [release-dir]

set -u

AGENT_DIR="$HOME/.pi/agent"
STASH_DIR="$AGENT_DIR/glass-patch"

if [ -n "${1:-}" ]; then
  RELEASE_DIR="$1"
else
  CUR_VERSION=$(cat "$AGENT_DIR/install/current-version" 2>/dev/null) || {
    echo "glass-patch: cannot read current-version — skipping" >&2
    exit 0
  }
  RELEASE_DIR="$AGENT_DIR/install/releases/$CUR_VERSION"
fi

if [ ! -d "$RELEASE_DIR" ]; then
  echo "glass-patch: release dir not found ($RELEASE_DIR) — skipping (non-fatal)" >&2
  exit 0
fi

# Locate the runtime file(s) for pristine backups
COMP_DIR="$RELEASE_DIR/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components"
CHUNKS_DIR="$RELEASE_DIR/node_modules/@earendil-works/pi-coding-agent/dist/bundle/chunks"

if [ -d "$COMP_DIR" ] && [ -f "$COMP_DIR/assistant-message.js" ] && ! grep -q "glass-ui patch" "$COMP_DIR/assistant-message.js"; then
  [ -f "$COMP_DIR/assistant-message.js.orig-glass" ] || cp "$COMP_DIR/assistant-message.js" "$COMP_DIR/assistant-message.js.orig-glass"
fi
if [ -d "$CHUNKS_DIR" ]; then
  for c in "$CHUNKS_DIR"/chunk-*.js; do
    if grep -q "AssistantMessageComponent=class" "$c" 2>/dev/null && ! grep -q "glass-ui patch" "$c"; then
      [ -f "$c.orig-glass" ] || cp "$c" "$c.orig-glass"
    fi
  done
fi

# Apply (pattern-based; the python script picks the right layout)
OUT=$(python3 "$STASH_DIR/apply_patch.py" "$RELEASE_DIR" "$STASH_DIR/assistant-message.js" 2>&1)
RC=$?
echo "$OUT" | grep -v '^PATCHED:' >&2
if [ $RC -ne 0 ]; then
  # note: the patcher writes only after ALL edits succeed, so a failed run
  # never leaves a half-patched file behind.
  echo "glass-patch: pattern no longer matches pi's code — see messages above" >&2
  echo "glass-patch: (pi internals likely changed; update ~/.pi/agent/glass-patch/ manually)" >&2
  exit 1
fi

# Syntax-verify EVERY patched file before declaring victory; roll back on failure
if command -v node >/dev/null 2>&1; then
  for PATCHED_FILE in $(echo "$OUT" | grep '^PATCHED:' | cut -d: -f2-); do
    if ! node --check "$PATCHED_FILE" 2>/dev/null; then
      echo "glass-patch: patched file failed node --check — restoring pristine copy ($PATCHED_FILE)" >&2
      if [ -f "$PATCHED_FILE.orig-glass" ]; then
        cp "$PATCHED_FILE.orig-glass" "$PATCHED_FILE"
      fi
      exit 1
    fi
  done
fi

exit 0
