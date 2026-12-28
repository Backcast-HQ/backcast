"use client";

import type { Height, Module, ReportDefinition, Width } from "@backcast/reporting";
import { Card, cn, PendingButton } from "@backcast/ui";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { previewReportAction } from "../../app/(app)/w/[slug]/b/[brandId]/reports/preview-action.tsx";
import { containerOf, modulesIn } from "../../lib/report-edit.ts";
import {
  GRID_CLASSES,
  HEIGHT_CLASSES,
  HEIGHT_LABELS,
  WIDTH_CLASSES,
  WIDTH_LABELS,
  WIDTH_SPANS,
  clampHeight,
  stepWidth,
  widthNear,
} from "./module-layout.ts";
import {
  LIBRARY_COLUMN_DRAG,
  LIBRARY_DRAG,
  isLibraryItem,
  type LibraryItem,
} from "./module-library.tsx";

/** How long after the last edit the canvas asks for a new preview. */
export const PREVIEW_MS = 500;

export interface Preview {
  /** The page it draws. */
  tabId: string;
  /** Each module of the page as the report draws it, by id. */
  modules: Record<string, ReactNode>;
  /** The days it covers, in words. */
  days: string;
}

/**
 * The open page of the draft, drawn on the brand's real data a moment after each edit. The last
 * preview stays up while the next loads. Only one is ever on its way: server actions run one at a
 * time, so a queue of previews would hold up the draft's saves behind them. Edits made while one
 * is out are drawn by the next, sent as soon as it's back; an answer for a draft that has changed
 * since is dropped.
 */
export function usePreview(ask: {
  slug: string;
  brandId: string;
  tabId: string;
  definition: ReportDefinition;
}): { preview: Preview | null; loading: boolean; error: string | null } {
  const { slug, brandId, tabId } = ask;
  const body = JSON.stringify(ask.definition);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the page shows now, and whether a preview is on its way.
  const wanted = useRef({ slug, brandId, tabId, definition: body });
  const busy = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    wanted.current = { slug, brandId, tabId, definition: body };
    // One preview out at a time (server actions run one after another, so a queue of them would
    // hold up the autosave). An edit made while one is out asks again, after the same pause, once
    // it's back: the answer for the older draft is dropped, and so is a failure.
    let timer = 0;
    const send = async () => {
      if (busy.current) return;
      busy.current = true;
      setLoading(true);
      const sent = wanted.current;
      const answer = await previewReportAction(sent).catch(() => null);
      busy.current = false;
      if (!live.current) return;
      if (wanted.current !== sent) {
        timer = window.setTimeout(send, PREVIEW_MS);
        return;
      }
      setLoading(false);
      if (!answer) {
        setError(
          "The preview couldn't be loaded. Check your connection; it tries again on the next change.",
        );
      } else if (answer.ok) {
        setPreview({ tabId: answer.tabId, modules: answer.modules, days: answer.days });
        setError(null);
      } else {
        setError([answer.error, ...(answer.problems ?? [])].join(" "));
      }
    };
    timer = window.setTimeout(send, PREVIEW_MS);
    return () => window.clearTimeout(timer);
  }, [slug, brandId, tabId, body]);
  // A page's answer never shows under another page.
  return { preview: preview?.tabId === tabId ? preview : null, loading, error };
}

/** The drag's data type: private, so a module dropped on a text field never types its id there. */
const MODULE_DRAG = "application/x-backcast-module";

/**
 * The builder's canvas: the open page's modules at their real widths and heights, each drawn as
 * the report draws it. Clicking a module, or its Edit button, selects it for the settings panel.
 * The selected one has buttons to move it, copy it and remove it. From 640 px a module can be
 * dragged to a new place; the buttons do the same from the keyboard and on a phone. From 1024 px
 * the selected one has handles on its right and bottom edges to set its width (snapping to the six
 * widths) and height (one to four rows); each handle is a slider for the keyboard too. A tile
 * dragged from the module library lands the same way, or last on the page from the strip shown
 * under it while the tile is dragged.
 */
export function ReportCanvas({
  label,
  modules,
  preview,
  title,
  selected,
  editable,
  onSelect,
  onMove,
  onPlace,
  onDuplicate,
  noRoomToCopy,
  onRemove,
  onResize,
  adding,
  onAdd,
}: {
  /** The list's name, for assistive technology. */
  label: string;
  modules: readonly Module[];
  preview: Preview | null;
  /** A module's name, for its buttons. */
  title: (m: Module) => string;
  selected: string | null;
  /** False for a report kept to a locked template: it's shown, not changed. */
  editable: boolean;
  onSelect: (id: string) => void;
  onMove: (id: string, by: -1 | 1) => void;
  /**
   * Moves a module to just before the module now at `before` (the length puts it last), into the
   * place it was dropped: a column's id, or null for the page.
   */
  onPlace: (id: string, before: number, into: string | null) => void;
  onDuplicate: (id: string) => void;
  /** Why a module can't be copied, or null: its Duplicate is disabled and the note says why. */
  noRoomToCopy: (id: string) => string | null;
  onRemove: (id: string) => void;
  onResize: (id: string, size: Size) => void;
  /** The library tile being dragged, if one is: the page shows where it would land. */
  adding: LibraryItem | null;
  /** Adds the dragged tile's module where it was let go, as `onPlace` places one. */
  onAdd: (item: LibraryItem, before: number, into: string | null) => void;
}) {
  const noteId = useId();
  const full = selected === null ? null : noRoomToCopy(selected);
  const [dragging, setDragging] = useState<string | null>(null);
  // A size being dragged, shown before it's let go.
  const [sizing, setSizing] = useState<({ id: string } & Size) | null>(null);
  // Only while its module is still the selected one: a resize cut short (the module removed or
  // deselected mid-drag) leaves nothing behind.
  const resizing = sizing && sizing.id === selected ? sizing : null;
  // And dropped for good when the selection changes, so it can't come back on reselecting.
  useEffect(() => setSizing(null), [selected]);
  const [over, setOver] = useState<{
    id: string;
    before: boolean;
    across: boolean;
    into: boolean;
  } | null>(null);
  // Over the strip at the foot of the page, where a library tile goes last.
  const [overEnd, setOverEnd] = useState(false);
  const end = () => {
    setDragging(null);
    setOver(null);
    setOverEnd(false);
  };
  // A library drag that ends anywhere leaves nothing marked.
  useEffect(() => {
    if (adding === null) {
      setOver(null);
      setOverEnd(false);
    }
  }, [adding]);
  // What's dragged: a module on the page, or a library tile, known from the drag itself so a drop
  // is taken from the first moment, before the page has marked it.
  const fromLibrary = (e: React.DragEvent) =>
    dragging === null && e.dataTransfer.types.includes(LIBRARY_DRAG);
  const active = (e: React.DragEvent) => dragging !== null || fromLibrary(e);
  // A column lands only on the page.
  const movingColumn = (e: React.DragEvent) =>
    dragging !== null
      ? modules.find((m) => m.id === dragging)?.type === "column"
      : e.dataTransfer.types.includes(LIBRARY_COLUMN_DRAG);
  /** The module a drag is over, and which side of it: across a row, or down a full-width one. */
  const landing = (e: React.DragEvent) => {
    let cell = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-cell]") : null;
    const column = movingColumn(e);
    // A column never goes in a column: over a module in one, it lands by that column instead.
    const held = modules.find((m) => m.id === cell?.dataset.cell);
    const outer = column && held ? containerOf(held, modules) : null;
    if (outer !== null) {
      cell =
        cell?.parentElement?.closest<HTMLElement>(`[data-cell="${CSS.escape(outer)}"]`) ?? null;
    }
    const id = cell?.dataset.cell;
    if (!cell || !id || id === dragging) return null;
    const box = cell.getBoundingClientRect();
    const across = box.width < (cell.parentElement?.getBoundingClientRect().width ?? 0) - 8;
    const before = across
      ? e.clientX < box.left + box.width / 2
      : e.clientY < box.top + box.height / 2;
    // Over a column itself (not a module in it), a module other than a column goes in.
    const target = modules.find((m) => m.id === id);
    const into = target?.type === "column" && !column;
    return { id, before, across, into };
  };
  /** Where a drop lands, as `onPlace` takes it: before which index, in which place. */
  const placeOf = (at: NonNullable<ReturnType<typeof landing>>) => {
    const index = modules.findIndex((m) => m.id === at.id);
    const target = modules[index];
    if (!target) return null;
    if (at.into) {
      // Dropped on a column itself, not on a module in it: it goes in, last.
      const last = modulesIn(modules, target.id).at(-1);
      const after = last ? modules.findIndex((m) => m.id === last.id) : index;
      return { before: after + 1, into: target.id };
    }
    return { before: at.before ? index : index + 1, into: containerOf(target, modules) };
  };
  const cell = (m: Module): ReactNode => {
    const name = title(m);
    const isSelected = m.id === selected;
    const drawn = preview?.modules[m.id];
    const marker = over?.id === m.id ? over : null;
    const siblings = modulesIn(modules, containerOf(m, modules));
    const isColumn = m.type === "column";
    const inside = isColumn ? modulesIn(modules, m.id) : [];
    const size: Size =
      resizing?.id === m.id ? resizing : { width: m.width ?? "full", height: m.height ?? 1 };
    return (
      <div
        key={m.id}
        role="listitem"
        data-cell={m.id}
        draggable={editable && resizing === null}
        onDragStart={(e) => {
          if (!editable || resizing !== null) {
            e.preventDefault();
            return;
          }
          // A module in a column is inside the column's cell: it, not the column, is dragged.
          e.stopPropagation();
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(MODULE_DRAG, m.id);
          setDragging(m.id);
          onSelect(m.id);
        }}
        onClick={
          editable
            ? (e) => {
                e.stopPropagation();
                onSelect(m.id);
              }
            : undefined
        }
        className={cn(
          "relative min-w-0 scroll-mt-20 rounded-lg outline-offset-4",
          WIDTH_CLASSES[size.width],
          isColumn ? "self-start" : HEIGHT_CLASSES[size.height],
          editable && "cursor-pointer sm:cursor-grab",
          isSelected
            ? "outline-2 outline-action"
            : editable && "hover:outline-1 hover:outline-border-strong hover:outline-dashed",
          dragging === m.id && "opacity-50",
        )}
      >
        {marker?.into ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 rounded-lg outline-2 outline-action"
          />
        ) : marker ? (
          <DropMarker before={marker.before} across={marker.across} />
        ) : null}
        {editable ? (
          <div
            className={cn(
              "absolute -top-3 right-2 z-10 flex gap-0.5 rounded-md border border-border bg-surface p-0.5 text-xs shadow-sm",
              !isSelected && "max-sm:static max-sm:mb-1 max-sm:w-max max-sm:ml-auto",
            )}
            onClick={(e) => e.stopPropagation()}
          >
            <ToolButton label={`Edit ${name}`} pressed={isSelected} onClick={() => onSelect(m.id)}>
              Edit
            </ToolButton>
            {isSelected ? (
              <>
                <ToolButton
                  label={`Move ${name} earlier`}
                  disabled={siblings[0]?.id === m.id}
                  onClick={() => onMove(m.id, -1)}
                >
                  ←
                </ToolButton>
                <ToolButton
                  label={`Move ${name} later`}
                  disabled={siblings.at(-1)?.id === m.id}
                  onClick={() => onMove(m.id, 1)}
                >
                  →
                </ToolButton>
                <ToolButton
                  label={`Duplicate ${name}`}
                  disabled={full !== null}
                  describedBy={full === null ? undefined : noteId}
                  onClick={() => onDuplicate(m.id)}
                >
                  Duplicate
                </ToolButton>
                <ToolButton
                  label={`Remove ${name} from the page`}
                  danger
                  onClick={() => onRemove(m.id)}
                >
                  Remove
                </ToolButton>
              </>
            ) : null}
          </div>
        ) : null}
        {isColumn ? (
          <div
            className={cn(
              "rounded-lg border border-dashed border-border-strong p-2 pt-8 max-sm:pt-2",
              m.divider && "sm:border-l-4",
            )}
          >
            {inside.length === 0 ? (
              <p className="p-2 text-sm text-text-2">
                An empty column: readers don&apos;t see it. Put a module in it from that
                module&apos;s settings, under In a column, or drag one here.
              </p>
            ) : (
              <div role="list" aria-label={`Modules in ${name}`} className={GRID_CLASSES}>
                {inside.map(cell)}
              </div>
            )}
          </div>
        ) : (
          (drawn ?? <Placeholder name={name} />)
        )}
        {editable && isSelected ? (
          <ResizeHandles
            name={name}
            size={size}
            // A column is as tall as what it holds: only its width is set.
            widthOnly={isColumn}
            onSizing={(next) => setSizing({ id: m.id, ...next })}
            onDone={(next) => {
              setSizing(null);
              if (next.width !== (m.width ?? "full") || next.height !== (m.height ?? 1)) {
                onResize(m.id, next);
              }
            }}
          />
        ) : null}
      </div>
    );
  };
  /** Whether a library drag is over the strip at the foot of the page, where it goes last. */
  const toEnd = (e: React.DragEvent) =>
    fromLibrary(e) && e.target instanceof Element && e.target.closest("[data-drop-end]") !== null;
  /** Marks where a drag would land, as the pointer moves. */
  const track = (e: React.DragEvent) => {
    if (!active(e)) return;
    const last = toEnd(e);
    const next = last ? null : landing(e);
    // Only where a drop lands: over a gap the pointer says it can't be let go.
    if (last || next !== null) {
      e.preventDefault();
      e.dataTransfer.dropEffect = dragging === null ? "copy" : "move";
    }
    if (last !== overEnd) setOverEnd(last);
    if (next?.id !== over?.id || next?.before !== over?.before || next?.into !== over?.into) {
      setOver(next);
    }
  };
  return (
    <>
      {full === null ? null : (
        <p id={noteId} className="mb-3 text-sm text-text-2">
          {full}
        </p>
      )}
      <div
        // On entering too, so the mark shows the moment the pointer arrives.
        onDragEnter={track}
        onDragOver={track}
        onDragLeave={(e) => {
          // Off the page altogether: nothing stays marked.
          if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) {
            setOver(null);
            setOverEnd(false);
          }
        }}
        onDrop={(e) => {
          if (!active(e)) return;
          e.preventDefault();
          const last = toEnd(e);
          const at = last ? null : landing(e);
          const place = at ? placeOf(at) : null;
          if (dragging !== null && place) onPlace(dragging, place.before, place.into);
          // The tile is read from the drag, not the page's state, which may not have caught up.
          const item = fromLibrary(e) ? e.dataTransfer.getData(LIBRARY_DRAG) : "";
          if (isLibraryItem(item)) {
            if (place) onAdd(item, place.before, place.into);
            else if (last) onAdd(item, modules.length, null);
          }
          end();
        }}
        onDragEnd={end}
      >
        <div role="list" aria-label={label} className={GRID_CLASSES}>
          {modulesIn(modules, null).map(cell)}
        </div>
        {adding === null ? null : (
          // For the pointer only: the keyboard and a screen reader add from the library itself.
          <div
            data-drop-end
            aria-hidden="true"
            className={cn(
              "mt-4 flex min-h-16 items-center justify-center rounded-lg border-2 border-dashed p-3 text-sm",
              overEnd
                ? "border-solid border-action bg-action/10 text-text"
                : "border-border-strong text-text-2",
            )}
          >
            Drop here to put it last on the page
          </div>
        )}
      </div>
    </>
  );
}

function ToolButton({
  label,
  pressed,
  disabled,
  describedBy,
  danger,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  describedBy?: string | undefined;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <PendingButton
      aria-label={label}
      aria-describedby={describedBy}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-8 min-w-8 items-center justify-center rounded px-2 hover:bg-secondary-hover disabled:opacity-40 aria-disabled:opacity-40",
        pressed && "font-semibold text-action",
        danger && "text-danger",
      )}
    >
      {children}
    </PendingButton>
  );
}

export interface Size {
  width: Width;
  height: Height;
}

const HANDLE =
  "absolute z-10 rounded-full bg-action shadow-sm touch-none max-lg:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/**
 * The selected module's two resize handles. Dragging the right edge snaps to the nearest of the
 * six widths on the 12 columns; dragging the bottom edge sets one to four rows. Each is a slider:
 * the arrow keys step it, Home and End go to the ends, and each step applies at once.
 */
function ResizeHandles({
  name,
  size,
  widthOnly = false,
  onSizing,
  onDone,
}: {
  name: string;
  size: Size;
  /** Only the width handle, for a column. */
  widthOnly?: boolean;
  onSizing: (size: Size) => void;
  onDone: (size: Size) => void;
}) {
  // The drag under way: which edge, and the measures it started from.
  const drag = useRef<{
    edge: "width" | "height";
    left: number;
    top: number;
    column: number;
    row: number;
    gap: number;
    rowGap: number;
    latest: Size;
  } | null>(null);
  const start = (edge: "width" | "height") => (e: React.PointerEvent<HTMLElement>) => {
    const cell = e.currentTarget.closest<HTMLElement>("[data-cell]");
    const grid = cell?.parentElement;
    if (!cell || !grid || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const box = cell.getBoundingClientRect();
    const style = getComputedStyle(grid);
    const gap = parseFloat(style.columnGap) || 0;
    const rowGap = parseFloat(style.rowGap) || 0;
    drag.current = {
      edge,
      left: box.left,
      top: box.top,
      column: (grid.getBoundingClientRect().width + gap) / 12,
      // Rows size to their content, so this is the module's average row.
      row: (box.height + rowGap) / size.height,
      gap,
      rowGap,
      latest: size,
    };
    // Marks the resize at once, so the module can't start a drag to move it.
    onSizing(size);
  };
  const move = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const next: Size =
      d.edge === "width"
        ? { ...d.latest, width: widthNear((e.clientX - d.left + d.gap) / d.column) }
        : { ...d.latest, height: clampHeight((e.clientY - d.top + d.rowGap) / d.row) };
    if (next.width !== d.latest.width || next.height !== d.latest.height) {
      d.latest = next;
      onSizing(next);
    }
  };
  const stop = () => {
    const d = drag.current;
    drag.current = null;
    if (d) onDone(d.latest);
  };
  const key = (edge: "width" | "height") => (e: React.KeyboardEvent) => {
    const up = e.key === "ArrowRight" || e.key === "ArrowUp";
    const down = e.key === "ArrowLeft" || e.key === "ArrowDown";
    let next: Size | null = null;
    if (edge === "width") {
      if (up || down) next = { ...size, width: stepWidth(size.width, up ? 1 : -1) };
      if (e.key === "Home") next = { ...size, width: "sixth" };
      if (e.key === "End") next = { ...size, width: "full" };
    } else {
      if (up || down) next = { ...size, height: clampHeight(size.height + (up ? 1 : -1)) };
      if (e.key === "Home") next = { ...size, height: 1 };
      if (e.key === "End") next = { ...size, height: 4 };
    }
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    onDone(next);
  };
  const span = WIDTH_SPANS.find(([w]) => w === size.width)?.[1] ?? 12;
  const common = {
    tabIndex: 0,
    onPointerMove: move,
    onPointerUp: stop,
    onPointerCancel: stop,
    onLostPointerCapture: stop,
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    draggable: false,
  } as const;
  return (
    <>
      <span
        {...common}
        role="slider"
        aria-label={`Width of ${name}`}
        aria-orientation="horizontal"
        aria-valuemin={2}
        aria-valuemax={12}
        aria-valuenow={span}
        aria-valuetext={WIDTH_LABELS[size.width]}
        onPointerDown={start("width")}
        onKeyDown={key("width")}
        className={cn(HANDLE, "top-1/2 -right-1.5 h-12 w-2.5 -translate-y-1/2 cursor-ew-resize")}
      />
      {widthOnly ? null : (
        <span
          {...common}
          role="slider"
          aria-label={`Height of ${name}`}
          aria-orientation="vertical"
          aria-valuemin={1}
          aria-valuemax={4}
          aria-valuenow={size.height}
          aria-valuetext={HEIGHT_LABELS[size.height]}
          onPointerDown={start("height")}
          onKeyDown={key("height")}
          className={cn(
            HANDLE,
            "-bottom-1.5 left-1/2 h-2.5 w-12 -translate-x-1/2 cursor-ns-resize",
          )}
        />
      )}
    </>
  );
}

/** Where a dropped module will land: a bar on the near side of the module under the pointer. */
function DropMarker({ before, across }: { before: boolean; across: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute z-20 rounded-full bg-action",
        across ? "inset-y-0 w-1" : "inset-x-0 h-1",
        across ? (before ? "-left-2.5" : "-right-2.5") : before ? "-top-2.5" : "-bottom-2.5",
      )}
    />
  );
}

/** A module the preview hasn't drawn yet: just added, or on a page just opened. */
function Placeholder({ name }: { name: string }) {
  return (
    <Card className="flex h-full min-h-32 flex-col gap-2">
      <span className="text-sm font-semibold">{name}</span>
      <span className="text-sm text-muted">Drawing it on the brand&apos;s data…</span>
    </Card>
  );
}
