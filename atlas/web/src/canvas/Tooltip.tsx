/*
 * Provenance tooltip, self-built (no Base UI: no new dependency). Behaviour (STRATEGY §3.5, WCAG 1.4.13):
 *   - opens on pointer hover AND on keyboard focus;
 *   - dismissible with Escape (while the trigger has focus);
 *   - hoverable: the pointer can move onto the tooltip and it stays open;
 *   - closes when pointer and focus both leave.
 * It is portalled to <body> (so the React Flow viewport transform and its overflow clip never cut it) and
 * re-measures from its trigger on every viewport change, so it follows pans and zooms.
 * Flat: substrate background, rule-token border, radius 0, no shadow.
 */
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useStore } from "@xyflow/react";
import type { ToolChip, ToolChipFamily } from "../chrome/derive";

const CLOSE_GRACE_MS = 180;
const WIDTH_MAX = 320;

export interface TooltipTriggerProps {
  "aria-describedby": string | undefined;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
}

/**
 * One tooltip row. `value` rows are ink; `meta` rows are label+value detail in ink-2 at 11px. The first row is
 * always the identity line: 600, 12px, whatever its tone (spec §3, interaction contract §3.5).
 *
 * A row may carry `chips` (CORVID chip families, chrome identity zone only; the station tools row). It still renders
 * as ONE <p> whose text content equals `text`: `chipLabel`, then the single space that separates the label from the
 * list (`${chipLabel} ${raw}`), then each chip's separator and lead whitespace as plain text, and each chip as a flat
 * fill with ink text.
 */
export interface TooltipRow {
  text: string;
  tone?: "value" | "meta";
  chips?: readonly ToolChip[];
  chipLabel?: string;
}

/** Chip fills (CORVID chrome tokens). Ink text on every fill, >= 9.8:1 (contrast_tokens.py). */
const CHIP_FILL: Record<ToolChipFamily, string> = {
  amber: "bg-chip-amber",
  blue: "bg-chip-blue",
  violet: "bg-chip-violet",
  neutral: "bg-chip-neutral",
};

/** The two-argument provenance form: a value line, plus an optional muted line (existing call sites). */
export function provenanceRows(primary: string, secondary?: string): TooltipRow[] {
  const rows: TooltipRow[] = [{ text: primary, tone: "value" }];
  if (secondary) rows.push({ text: secondary, tone: "meta" });
  return rows;
}

export function useProvenanceTooltip(
  ref: RefObject<Element | null>,
  primary: string,
  secondary?: string,
): { triggerProps: TooltipTriggerProps; tooltip: ReactNode } {
  return useTooltip(ref, provenanceRows(primary, secondary));
}

/**
 * Row tooltip: the same primitive (hover AND focus, Escape, hover-persistence, portal, re-measure). Rows are
 * rendered in order; empty rows are dropped so optional fields never leave a blank line.
 */
export function useTooltip(
  ref: RefObject<Element | null>,
  rowList: readonly TooltipRow[],
): { triggerProps: TooltipTriggerProps; tooltip: ReactNode } {
  const rows = rowList.filter((r) => r.text.trim() !== "");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean } | null>(null);
  const [scrollTick, setScrollTick] = useState(0);
  const viewport = useStore((s) => s.transform);
  const timer = useRef<number | undefined>(undefined);

  const cancel = () => {
    if (timer.current !== undefined) {
      window.clearTimeout(timer.current);
      timer.current = undefined;
    }
  };
  const scheduleClose = () => {
    cancel();
    timer.current = window.setTimeout(() => setOpen(false), CLOSE_GRACE_MS);
  };
  useEffect(() => cancel, []);

  // Escape dismisses while the tooltip is open, wherever focus is (WCAG 1.4.13: dismissible without moving
  // pointer or focus). A trigger-level handler would miss a pointer-opened tooltip with focus elsewhere.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        cancel();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const above = r.bottom + 96 > window.innerHeight;
    setPos({
      left: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH_MAX - 8)),
      top: above ? r.top - 6 : r.bottom + 6,
      above,
    });
  }, [open, viewport, scrollTick, ref]);

  useEffect(() => {
    if (!open) return;
    const onScroll = () => setScrollTick((n) => n + 1);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  const triggerProps: TooltipTriggerProps = {
    "aria-describedby": open ? id : undefined,
    onPointerEnter: () => {
      cancel();
      setOpen(true);
    },
    onPointerLeave: scheduleClose,
    onFocus: () => {
      cancel();
      setOpen(true);
    },
    onBlur: () => setOpen(false),
  };

  const tooltip =
    open && pos && typeof document !== "undefined"
      ? createPortal(
          <div
            role="tooltip"
            id={id}
            onPointerEnter={cancel}
            onPointerLeave={scheduleClose}
            data-testid="provenance-tooltip"
            className="pointer-events-auto fixed z-50 max-w-[320px] border border-rule bg-substrate px-2 py-1 text-12 text-ink [overflow-wrap:anywhere]"
            style={{ left: pos.left, top: pos.top, transform: pos.above ? "translateY(-100%)" : undefined }}
          >
            {rows.map((row, i) => {
              const cls =
                i === 0 ? "font-semibold text-12 text-ink" : row.tone === "meta" ? "text-11 text-ink-2" : "text-12 text-ink";
              if (row.chips === undefined || row.chips.length === 0) {
                return (
                  <p key={i} className={cls}>
                    {row.text}
                  </p>
                );
              }
              return (
                <p key={i} className={cls}>
                  <span className="text-ink-2">{row.chipLabel ?? ""}</span>
                  {" "}
                  {row.chips.map((chip, j) => (
                    <Fragment key={j}>
                      {j > 0 && ","}
                      {chip.lead}
                      <span className={`inline-block whitespace-nowrap px-1 text-ink ${CHIP_FILL[chip.family]}`}>
                        {chip.name}
                      </span>
                    </Fragment>
                  ))}
                </p>
              );
            })}
          </div>,
          document.body,
        )
      : null;

  return { triggerProps, tooltip };
}
