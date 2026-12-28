"use client";

import { PendingButton } from "@backcast/ui";
import { MODULE_TYPES, type ModuleType } from "@backcast/reporting";
import { useId, useRef, type ReactNode } from "react";

// Small drawings of each module in the chart colors, so the library reads at a glance. They
// follow the brand theme and dark mode through the tokens. Decorative: the tile's words say
// what each is.
const C1 = "var(--viz-1)";
const C2 = "var(--viz-2)";
const MUTED = "var(--border-strong)";
const TARGET = "var(--target)";

/** What the library offers: each module type, then the presets made from one. */
export type LibraryItem = ModuleType | "section heading";

/** A library drag's data type: private, so a tile dropped on a text field never types there. */
export const LIBRARY_DRAG = "application/x-backcast-library";
/**
 * Also set when the tile is a column. A drag's types can be read while it's over the page, but
 * not its data, and a column lands only on the page.
 */
export const LIBRARY_COLUMN_DRAG = "application/x-backcast-library-column";

/** Whether a dropped tile's data names something the library offers. */
export const isLibraryItem = (value: string): value is LibraryItem =>
  value === "section heading" || (MODULE_TYPES as readonly string[]).includes(value);

const DRAWINGS: Record<LibraryItem, ReactNode> = {
  kpis: (
    <>
      {[4, 30, 56].map((x) => (
        <g key={x}>
          <rect x={x} y="10" width="22" height="24" rx="2" fill="none" stroke={MUTED} />
          <rect x={x + 3} y="14" width="10" height="3" rx="1" fill={MUTED} />
          <rect x={x + 3} y="21" width="14" height="5" rx="1" fill={C1} />
        </g>
      ))}
    </>
  ),
  scorecard: (
    <>
      <rect x="24" y="6" width="34" height="32" rx="3" fill="none" stroke={MUTED} />
      <rect x="28" y="11" width="14" height="3" rx="1" fill={MUTED} />
      <rect x="28" y="18" width="22" height="8" rx="1" fill={C1} />
      <polyline points="28,34 34,31 40,32 46,28 54,29" fill="none" stroke={C1} strokeWidth="1.5" />
    </>
  ),
  chart: (
    <>
      {[12, 18, 14, 22, 16].map((h, i) => (
        <rect
          key={i}
          x={8 + i * 14}
          y={38 - h}
          width="9"
          height={h}
          rx="1"
          fill={C2}
          opacity="0.55"
        />
      ))}
      <polyline
        points="6,26 18,18 30,22 42,10 54,15 66,8 76,12"
        fill="none"
        stroke={C1}
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </>
  ),
  table: (
    <>
      <rect x="6" y="6" width="70" height="5" rx="1" fill={MUTED} />
      {[14, 21, 28, 35].map((y, i) => (
        <g key={y}>
          <rect x="6" y={y} width="28" height="4" rx="1" fill={MUTED} opacity="0.7" />
          <rect x="40" y={y} width="16" height="4" rx="1" fill={C1} opacity={1 - i * 0.2} />
          <rect x="60" y={y} width="16" height="4" rx="1" fill={C2} opacity={1 - i * 0.2} />
        </g>
      ))}
    </>
  ),
  targets: (
    <>
      {[10, 24].map((y, i) => (
        <g key={y}>
          <rect x="6" y={y - 6} width="30" height="3" rx="1" fill={MUTED} />
          <rect x="6" y={y} width="70" height="5" rx="2.5" fill={MUTED} opacity="0.5" />
          <rect x="6" y={y} width={[50, 34][i]} height="5" rx="2.5" fill={C1} />
          <rect x={[58, 52][i]} y={y - 2} width="2" height="9" rx="1" fill={TARGET} />
        </g>
      ))}
      <rect x="6" y="36" width="40" height="3" rx="1" fill={MUTED} opacity="0.7" />
    </>
  ),
  text: (
    <>
      {[10, 17, 24, 31].map((y, i) => (
        <rect key={y} x="8" y={y} width={i === 3 ? 38 : 66} height="3.5" rx="1" fill={MUTED} />
      ))}
    </>
  ),
  column: (
    <>
      <rect
        x="5"
        y="4"
        width="36"
        height="36"
        rx="2"
        fill="none"
        stroke={MUTED}
        strokeDasharray="3 2"
      />
      <rect x="9" y="8" width="28" height="12" rx="1.5" fill={C1} opacity="0.85" />
      <rect x="9" y="24" width="28" height="12" rx="1.5" fill={C2} opacity="0.55" />
      <rect x="46" y="4" width="31" height="36" rx="2" fill="none" stroke={MUTED} />
      <rect x="50" y="9" width="16" height="3" rx="1" fill={MUTED} />
    </>
  ),
  "section heading": (
    <>
      <rect x="8" y="13" width="44" height="7" rx="1.5" fill={C1} />
      <rect x="8" y="24" width="30" height="3" rx="1" fill={MUTED} />
      <rect x="8" y="32" width="66" height="1.5" fill={MUTED} />
    </>
  ),
};

/** One module's drawing, sized to its tile. */
export function LibraryDrawing({ item }: { item: LibraryItem }) {
  return (
    <svg
      viewBox="0 0 82 44"
      className="h-11 w-full"
      aria-hidden="true"
      focusable="false"
      preserveAspectRatio="xMidYMid meet"
    >
      {DRAWINGS[item]}
    </svg>
  );
}

/**
 * The module library: a tile for each kind of module, drawn, with its name and what it shows.
 * Choosing one adds it to the open tab with suggested settings, and its settings open. A tile can
 * also be dragged onto the page, to put the module where it's let go; the canvas takes the drop.
 * Choosing stays the way in from the keyboard, a screen reader and a phone.
 */
export function ModuleLibrary({
  items,
  disabled,
  onAdd,
  onDragStart,
  onDragEnd,
}: {
  items: readonly { item: LibraryItem; label: string; help: string }[];
  disabled: boolean;
  onAdd: (item: LibraryItem) => void;
  /** A tile is being dragged, so the page can show where it would land. */
  onDragStart: (item: LibraryItem) => void;
  onDragEnd: () => void;
}) {
  const baseId = useId();
  // The tile being dragged, until its drag ends: a drag over before the page marks it leaves none.
  const held = useRef<LibraryItem | null>(null);
  return (
    <ul className="grid grid-cols-2 gap-2" aria-label="Module types">
      {items.map(({ item, label, help }) => {
        const helpId = `${baseId}-help-${item.replaceAll(" ", "-")}`;
        return (
          <li key={item} className="flex">
            <PendingButton
              disabled={disabled}
              aria-describedby={helpId}
              onClick={() => onAdd(item)}
              draggable={!disabled}
              onDragStart={(e) => {
                // From 640 px, as moving a module on the page; narrower, a tap adds it.
                if (!window.matchMedia("(min-width: 640px)").matches) {
                  e.preventDefault();
                  return;
                }
                e.dataTransfer.effectAllowed = "copy";
                e.dataTransfer.setData(LIBRARY_DRAG, item);
                if (item === "column") e.dataTransfer.setData(LIBRARY_COLUMN_DRAG, item);
                // After the browser has taken the tile's picture: the page's marks mustn't move
                // the tile from under the pointer while the drag starts.
                held.current = item;
                requestAnimationFrame(() => {
                  if (held.current === item) onDragStart(item);
                });
              }}
              onDragEnd={() => {
                held.current = null;
                onDragEnd();
              }}
              className="flex w-full flex-col gap-1.5 rounded-md border border-border-strong bg-surface p-2 text-left hover:bg-secondary-hover disabled:opacity-50 aria-disabled:opacity-50 sm:enabled:cursor-grab"
            >
              <span className="block rounded-sm border border-border bg-sunken px-1 py-0.5">
                <LibraryDrawing item={item} />
              </span>
              <span className="text-sm font-semibold">
                <span className="sr-only">Add </span>
                {label}
              </span>
              <span id={helpId} aria-hidden="true" className="text-xs text-text-2">
                {help}
              </span>
            </PendingButton>
          </li>
        );
      })}
    </ul>
  );
}
