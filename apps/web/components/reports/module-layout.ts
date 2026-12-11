import type { Height, Module, Width } from "@backcast/reporting";

// On 12 columns. Between 640 and 1024 px a quarter is half the row and a sixth a third, so
// nothing is narrower than a third there; from 1024 px every width is its own. The report and the
// builder's canvas both lay modules out with these, so the canvas shows the report's own layout.
export const WIDTH_CLASSES: Record<NonNullable<Module["width"]>, string> = {
  full: "sm:col-span-12",
  two_thirds: "sm:col-span-8",
  half: "sm:col-span-6",
  third: "sm:col-span-4",
  quarter: "sm:col-span-6 lg:col-span-3",
  sixth: "sm:col-span-4 lg:col-span-2",
};

// Rows it spans from 640 px, so shorter modules sit beside it, in tab order.
export const HEIGHT_CLASSES: Record<NonNullable<Module["height"]>, string> = {
  1: "",
  2: "sm:row-span-2",
  3: "sm:row-span-3",
  4: "sm:row-span-4",
};

/** The grid itself: one column on a phone, twelve from 640 px. */
export const GRID_CLASSES = "grid grid-cols-1 gap-3 sm:grid-cols-12 sm:gap-4";

export const WIDTH_LABELS: Record<Width, string> = {
  full: "Full width",
  two_thirds: "Two thirds",
  half: "Half",
  third: "A third",
  quarter: "A quarter",
  sixth: "A sixth",
};
export const HEIGHT_LABELS: Record<Height, string> = {
  1: "One row",
  2: "Two rows",
  3: "Three rows",
  4: "Four rows",
};

/** Columns of 12 each width spans from 1024 px, narrowest first. */
export const WIDTH_SPANS: readonly (readonly [Width, number])[] = [
  ["sixth", 2],
  ["quarter", 3],
  ["third", 4],
  ["half", 6],
  ["two_thirds", 8],
  ["full", 12],
];

/** The width nearest a span of columns (where an edge was dragged to), the wider on a tie. */
export function widthNear(span: number): Width {
  let best: readonly [Width, number] = ["full", 12];
  let gap = Infinity;
  for (const w of WIDTH_SPANS) {
    const d = Math.abs(w[1] - span);
    if (d <= gap) [best, gap] = [w, d];
  }
  return best[0];
}

/** The next width narrower (-1) or wider (1), staying put at either end. */
export function stepWidth(width: Width, by: -1 | 1): Width {
  const i = WIDTH_SPANS.findIndex(([w]) => w === width);
  return WIDTH_SPANS[Math.min(WIDTH_SPANS.length - 1, Math.max(0, i + by))]?.[0] ?? width;
}

/** A height in rows, kept between one and four. */
export function clampHeight(rows: number): Height {
  return Math.min(4, Math.max(1, Math.round(rows))) as Height;
}
