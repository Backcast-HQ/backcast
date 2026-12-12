"use client";

import type { Module, ReportDefinition } from "@backcast/reporting";
import { Card, cn } from "@backcast/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { previewReportAction } from "../../app/(app)/w/[slug]/b/[brandId]/reports/preview-action.tsx";
import { GRID_CLASSES, HEIGHT_CLASSES, WIDTH_CLASSES } from "./module-layout.ts";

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
 * dragged to a new place; the buttons do the same from the keyboard and on a phone.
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
  onRemove,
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
  /** Moves a module to just before the module now at `before`; the length puts it last. */
  onPlace: (id: string, before: number) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; before: boolean; across: boolean } | null>(null);
  const end = () => {
    setDragging(null);
    setOver(null);
  };
  /** The module a drag is over, and which side of it: across a row, or down a full-width one. */
  const landing = (e: React.DragEvent) => {
    const cell = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-cell]") : null;
    const id = cell?.dataset.cell;
    if (!cell || !id || id === dragging) return null;
    const box = cell.getBoundingClientRect();
    const across = box.width < (cell.parentElement?.getBoundingClientRect().width ?? 0) - 8;
    const before = across
      ? e.clientX < box.left + box.width / 2
      : e.clientY < box.top + box.height / 2;
    return { id, before, across };
  };
  return (
    <div
      role="list"
      aria-label={label}
      className={GRID_CLASSES}
      onDragOver={(e) => {
        if (dragging === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const next = landing(e);
        if (next?.id !== over?.id || next?.before !== over?.before) setOver(next);
      }}
      onDrop={(e) => {
        if (dragging === null) return;
        e.preventDefault();
        const at = landing(e);
        const index = at ? modules.findIndex((m) => m.id === at.id) : -1;
        if (at && index >= 0) onPlace(dragging, at.before ? index : index + 1);
        end();
      }}
      onDragEnd={end}
    >
      {modules.map((m, i) => {
        const name = title(m);
        const isSelected = m.id === selected;
        const drawn = preview?.modules[m.id];
        const marker = over?.id === m.id ? over : null;
        return (
          <div
            key={m.id}
            role="listitem"
            data-cell={m.id}
            draggable={editable}
            onDragStart={(e) => {
              if (!editable) return;
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData(MODULE_DRAG, m.id);
              setDragging(m.id);
              onSelect(m.id);
            }}
            onClick={editable ? () => onSelect(m.id) : undefined}
            className={cn(
              "relative min-w-0 scroll-mt-20 rounded-lg outline-offset-4",
              WIDTH_CLASSES[m.width ?? "full"],
              HEIGHT_CLASSES[m.height ?? 1],
              editable && "cursor-pointer sm:cursor-grab",
              isSelected
                ? "outline-2 outline-action"
                : editable && "hover:outline-1 hover:outline-border-strong hover:outline-dashed",
              dragging === m.id && "opacity-50",
            )}
          >
            {marker ? <DropMarker before={marker.before} across={marker.across} /> : null}
            {editable ? (
              <div
                className={cn(
                  "absolute -top-3 right-2 z-10 flex gap-0.5 rounded-md border border-border bg-surface p-0.5 text-xs shadow-sm",
                  !isSelected && "max-sm:static max-sm:mb-1 max-sm:w-max max-sm:ml-auto",
                )}
                onClick={(e) => e.stopPropagation()}
              >
                <ToolButton
                  label={`Edit ${name}`}
                  pressed={isSelected}
                  onClick={() => onSelect(m.id)}
                >
                  Edit
                </ToolButton>
                {isSelected ? (
                  <>
                    <ToolButton
                      label={`Move ${name} earlier`}
                      disabled={i === 0}
                      onClick={() => onMove(m.id, -1)}
                    >
                      ←
                    </ToolButton>
                    <ToolButton
                      label={`Move ${name} later`}
                      disabled={i === modules.length - 1}
                      onClick={() => onMove(m.id, 1)}
                    >
                      →
                    </ToolButton>
                    <ToolButton label={`Duplicate ${name}`} onClick={() => onDuplicate(m.id)}>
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
            {drawn ?? <Placeholder name={name} />}
          </div>
        );
      })}
    </div>
  );
}

function ToolButton({
  label,
  pressed,
  disabled,
  danger,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-8 min-w-8 items-center justify-center rounded px-2 hover:bg-secondary-hover disabled:opacity-40",
        pressed && "font-semibold text-action",
        danger && "text-danger",
      )}
    >
      {children}
    </button>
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
