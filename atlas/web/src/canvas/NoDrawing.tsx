/*
 * The map slot's notice for a payload with no drawing (T2, or any payload without geometry). The canvas is not
 * mounted at T2 (STRATEGY §3.7: the list is the view); this notice sits in the same slot and says so.
 * Lives under web/src/canvas so its utility classes are generated (theme/app @source scan this folder).
 */
export function NoDrawing() {
  return (
    <div className="px-3 py-6 text-12 text-ink-2" data-slot="canvas">
      No drawing at this tier (no geometry in this payload). The list is the view: use view=list.
    </div>
  );
}
