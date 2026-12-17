// Config-home watcher. Trailing-edge debounce (default 300ms). Read-only: fs.watch never writes.
// Recursive where the platform supports it; otherwise falls back to the top level and says so.

import { watch, type FSWatcher } from "node:fs";

export interface ConfigWatcher {
  close(): void;
}

export function watchConfigHome(
  dir: string,
  onChange: () => void,
  opts: { debounceMs?: number; log?: (line: string) => void } = {},
): ConfigWatcher {
  const debounceMs = opts.debounceMs ?? 300;
  const log = opts.log ?? (() => undefined);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let watcher: FSWatcher | null = null;

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, debounceMs);
  };

  try {
    watcher = watch(dir, { recursive: true, persistent: true }, schedule);
  } catch {
    try {
      watcher = watch(dir, { persistent: true }, schedule);
      log("watch: recursive watching unavailable on this platform; watching the top level only");
    } catch (err) {
      log(`watch: disabled (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  watcher?.on("error", (err) => log(`watch: error (${err.message}); live refresh may be stale`));

  return {
    close() {
      if (timer) clearTimeout(timer);
      timer = null;
      watcher?.close();
      watcher = null;
    },
  };
}
