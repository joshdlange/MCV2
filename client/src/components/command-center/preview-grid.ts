import { useCallback, useLayoutEffect, useState, type CSSProperties } from "react";

/**
 * Responsive preview-grid convention (Command Center pages).
 *
 * A preview shows `rows` COMPLETE rows. The column count comes from the
 * measured width of the grid's own container (not the viewport, so the
 * desktop sidebar is accounted for); the preview count is columns × rows.
 * When fewer eligible items exist, the actual items are shown and nothing is
 * padded or duplicated. Full-list views never use this helper.
 */
export interface PreviewGridOptions {
  /** Smallest comfortable item width in px; columns never get narrower.
   *  A function lets phones use denser cards than tablets/desktop. */
  minItem: number | ((width: number) => number);
  /** Gap between items in px (must match the rendered gap). */
  gap: number;
  /** Rows to show. A function lets rows depend on the resolved column count. */
  rows: number | ((cols: number) => number);
  minCols?: number;
  maxCols?: number;
}

export function previewColumns(width: number, { minItem, gap, minCols = 1, maxCols = 12 }: PreviewGridOptions): number {
  if (!(width > 0)) return minCols;
  const item = typeof minItem === "function" ? minItem(width) : minItem;
  const fit = Math.floor((width + gap) / (item + gap));
  return Math.max(minCols, Math.min(maxCols, fit));
}

export function previewLayout(width: number, total: number, opts: PreviewGridOptions) {
  const cols = previewColumns(width, opts);
  const rows = typeof opts.rows === "function" ? opts.rows(cols) : opts.rows;
  const capacity = cols * Math.max(1, rows);
  return { cols, rows, capacity, count: Math.min(total, capacity) };
}

/**
 * Measures the container with a ResizeObserver. `ref` is a callback ref, so it
 * keeps working when the grid element is swapped (skeleton → loaded, empty →
 * populated). The first measurement runs in a layout effect, before paint.
 */
export function usePreviewGrid<T extends HTMLElement = HTMLDivElement>(total: number, opts: PreviewGridOptions): {
  ref: (el: T | null) => void;
  cols: number;
  count: number;
  capacity: number;
  style: CSSProperties;
} {
  const [el, setEl] = useState<T | null>(null);
  const ref = useCallback((node: T | null) => setEl(node), []);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      // Ignore sub-pixel jitter so a scrollbar flicker can't loop renders.
      setWidth((prev) => (Math.abs(prev - w) < 1 ? prev : w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  const { cols, count, capacity } = previewLayout(width, total, opts);
  return {
    ref,
    cols,
    count,
    capacity,
    style: { display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: `${opts.gap}px` },
  };
}
