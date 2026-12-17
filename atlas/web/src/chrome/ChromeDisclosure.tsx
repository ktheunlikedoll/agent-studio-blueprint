export interface ChromeDisclosureProps {
  /** True when the chrome shell is expanded. */
  expanded: boolean;
  onToggle: () => void;
  /** id of the region this control shows or hides. Only exposed (aria-controls) while expanded. */
  controlsId?: string;
}

/**
 * The one chrome disclosure: "Chrome", with a drawn 8 x 8 triangle (right = collapsed, down = expanded). Amber
 * while expanded (the active disclosure affordance, STRATEGY §8.3); ink-2 while collapsed. Same 32px control
 * idiom as the header's text controls. Header and footer both render one of these, both toggling one boolean.
 */
export function ChromeDisclosure({ expanded, onToggle, controlsId }: ChromeDisclosureProps) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls={expanded ? controlsId : undefined}
      onClick={onToggle}
      className="inline-flex h-4 items-center gap-1 whitespace-nowrap px-1 text-13 font-regular text-ink"
    >
      <svg
        width="8"
        height="8"
        viewBox="0 0 8 8"
        aria-hidden="true"
        focusable="false"
        shapeRendering="crispEdges"
        className={`shrink-0 max-w-none ${expanded ? "text-amber" : "text-ink-2"}`}
      >
        <path d={expanded ? "M0 2h8L4 6z" : "M2 0v8l4-4z"} fill="currentColor" />
      </svg>
      Chrome
    </button>
  );
}
