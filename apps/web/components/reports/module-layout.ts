import type { Module } from "@backcast/reporting";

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
