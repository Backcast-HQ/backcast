"use client";

// The marker row under a date-axis chart (ADR 0053): a dot under each day with flags, several on one
// day (or on days too close to tap apart on a phone) one marker with a count; tapping one lists its
// flags below. The kinds shown are toggled for every chart of the place, and a note can be added on
// a day, or edited or deleted from the list. Names and note text are data, rendered as text, never
// markup.
import type { QueryFlag } from "@backcast/core";
import { cn, Icon, useSwapFocus } from "@backcast/ui";
import { useMemo, useRef, useState } from "react";
import {
  addNote,
  deleteNote,
  editNote,
} from "../../app/(app)/w/[slug]/b/[brandId]/notes/actions.ts";
import {
  flagDetail,
  flagsByPeriod,
  FLAG_GROUPS,
  GROUP_OF,
  GROUP_WORDS,
  KIND_WORDS,
  markersAt,
  markerWords,
  type FlagGroup,
  type FlagPlace,
} from "../../lib/flags.ts";
import { useFlagGroups } from "./flag-toggles.ts";
import { NoteForm } from "./note-form.tsx";
import { DeleteNote } from "./notes-manager.tsx";

/** Each group's color: a categorical `--viz-N`, with words beside it, never color alone. */
const GROUP_COLOR: Record<FlagGroup, string> = {
  notes: "var(--viz-4)",
  changes: "var(--viz-2)",
  creative: "var(--viz-3)",
  posts: "var(--viz-5)",
  efforts: "var(--viz-6)",
};

/** Where a chart's notes are saved, and whether the viewer may share them (owners and admins). */
export interface ChartNotes {
  slug: string;
  brandId: string;
  canShare: boolean;
}

export interface FlagRowProps {
  periods: readonly { from: string; to: string }[];
  /** The x axis's labels, one per period, as the chart shows them. */
  labels: readonly string[];
  flags: readonly QueryFlag[];
  /** Where each period sits along the chart, from its `onLayout`. */
  xs: readonly number[];
  place: FlagPlace;
  /** Each source's name, by its key. */
  sourceNames: Readonly<Record<string, string>>;
  /** Where a note added here is saved; none when the viewer can't add one (a share link). */
  notes?: ChartNotes | undefined;
  /** What the chart is, for the row's name to a screen reader. */
  chart: string;
}

export function FlagRow(props: FlagRowProps) {
  const { periods, labels, flags, xs, place, sourceNames, notes } = props;
  const [shown, setShown] = useFlagGroups(place);
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  // The note being edited, from the open marker's list.
  const [editing, setEditing] = useState<QueryFlag | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // The form opens under the row, from either Add button or a note's Edit: focus goes to it, and
  // back to what opened it.
  const form = useSwapFocus<HTMLButtonElement, HTMLDivElement>(adding !== null || editing !== null);
  const cameFrom = useRef<"day" | "row" | "edit">("row");
  const openerFrom = (from: "day" | "row") => (el: HTMLButtonElement | null) => {
    if (el && cameFrom.current === from) form.opener.current = el;
  };
  const openMarker = useRef<HTMLButtonElement>(null);
  /** Closes a day's list, back to its marker. */
  const closeList = () => {
    openMarker.current?.focus();
    setOpen(null);
  };
  const byPeriod = useMemo(() => flagsByPeriod(periods, flags, shown), [periods, flags, shown]);
  const markers = useMemo(() => markersAt(byPeriod, xs), [byPeriod, xs]);
  const present = useMemo(
    () => FLAG_GROUPS.filter((g) => flags.some((f) => GROUP_OF[f.kind] === g)),
    [flags],
  );
  const marker = markers.find((m) => m.first === open) ?? null;
  const days = (first: number, last: number) =>
    first === last ? (labels[first] ?? "") : `${labels[first] ?? ""} – ${labels[last] ?? ""}`;
  if (flags.length === 0 && !notes) return null;
  return (
    <div className="flex flex-col gap-1.5 print:hidden">
      {xs.length > 0 ? (
        <div
          className="relative h-7 border-t border-dashed border-border"
          role="group"
          aria-label={`Flags under ${props.chart}`}
        >
          {markers.map((m) => {
            const groups = [...new Set(m.flags.map((f) => GROUP_OF[f.kind]))];
            const color = GROUP_COLOR[groups[0] ?? "notes"];
            return (
              <button
                key={m.first}
                ref={open === m.first ? openMarker : undefined}
                type="button"
                aria-expanded={open === m.first}
                aria-label={markerWords(m.flags.length, days(m.first, m.last))}
                onClick={() => setOpen(open === m.first ? null : m.first)}
                className={cn(
                  "absolute top-0.5 flex h-6 min-w-6 -translate-x-1/2 items-center justify-center gap-0.5 rounded-full px-0.5",
                  "hover:bg-sunken focus-visible:outline-2 focus-visible:outline-focus",
                  open === m.first && "bg-sunken",
                )}
                style={{ left: m.x }}
              >
                <span
                  aria-hidden="true"
                  className="size-2.5 rounded-full ring-2 ring-surface [print-color-adjust:exact]"
                  style={{ backgroundColor: color }}
                />
                {m.flags.length > 1 ? (
                  <span
                    aria-hidden="true"
                    className="text-[11px] leading-none font-semibold tabular"
                  >
                    {m.flags.length}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {marker ? (
        <section
          aria-label={`Flags on ${days(marker.first, marker.last)}`}
          className="rounded-md border border-border bg-surface p-3"
        >
          <div className="flex items-start justify-between gap-2">
            <h4 className="text-sm font-semibold">{days(marker.first, marker.last)}</h4>
            <button
              type="button"
              onClick={closeList}
              className="-m-1 flex size-8 items-center justify-center rounded-md text-text-2 hover:bg-sunken"
              aria-label="Close the list"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
          <ul className="mt-1 flex flex-col divide-y divide-border">
            {marker.flags.map((f, i) => {
              const d = flagDetail(f, sourceNames);
              return (
                <li key={i} className="flex gap-2 py-2">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 size-2 shrink-0 rounded-full [print-color-adjust:exact]"
                    style={{ backgroundColor: GROUP_COLOR[GROUP_OF[f.kind]] }}
                  />
                  <div className="min-w-0 text-sm">
                    <p className="break-words text-text">
                      {f.kind === "note" ? (
                        <span className="whitespace-pre-line">{d.what}</span>
                      ) : (
                        <span className="font-medium">{d.what}</span>
                      )}
                      {d.on ? <span className="text-text-2">: {d.on}</span> : null}
                    </p>
                    <p className="text-xs text-muted">
                      {[KIND_WORDS[GROUP_OF[f.kind]], d.source, d.note].filter(Boolean).join(" · ")}
                    </p>
                    {notes && f.note && (notes.canShare || !f.note.shared) ? (
                      <NoteActions
                        flag={f}
                        notes={notes}
                        onEdit={(button) => {
                          cameFrom.current = "edit";
                          form.opener.current = button;
                          setAdding(null);
                          setEditing(f);
                        }}
                        onDone={(message) => {
                          closeList();
                          setDone(message);
                        }}
                      />
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          {notes && adding === null && editing === null ? (
            <button
              ref={openerFrom("day")}
              type="button"
              className="mt-1 text-[13px] text-action underline underline-offset-2"
              onClick={() => {
                cameFrom.current = "day";
                setAdding(periods[marker.first]?.from ?? "");
              }}
            >
              Add a note on this day
            </button>
          ) : null}
        </section>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs">
        {done ? (
          <span role="status" className="text-text-2">
            {done}
          </span>
        ) : null}
        {notes && adding === null && editing === null ? (
          <button
            ref={openerFrom("row")}
            type="button"
            className="text-action underline underline-offset-2"
            onClick={() => {
              cameFrom.current = "row";
              setAdding(periods.at(-1)?.from ?? "");
            }}
          >
            Add a note
          </button>
        ) : null}
        {present.length > 0 ? (
          <details className="relative">
            <summary className="cursor-pointer text-text-2">Flags shown</summary>
            <fieldset className="absolute right-0 z-10 mt-1 flex w-56 flex-col gap-2 rounded-md border border-border bg-surface p-3 shadow-sm">
              <legend className="sr-only">Flags shown on these charts</legend>
              {present.map((g) => (
                <label key={g} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={shown[g]}
                    onChange={(e) => setShown(g, e.target.checked)}
                  />
                  <span
                    aria-hidden="true"
                    className="size-2.5 rounded-full"
                    style={{ backgroundColor: GROUP_COLOR[g] }}
                  />
                  {GROUP_WORDS[g]}
                </label>
              ))}
            </fieldset>
          </details>
        ) : null}
      </div>
      {notes && adding !== null ? (
        <div ref={form.panel} className="rounded-md border border-border bg-surface p-3">
          <NoteForm
            initial={{ date: adding }}
            canShare={notes.canShare}
            save={(input) => addNote(notes.slug, notes.brandId, input)}
            onDone={(message) => {
              setAdding(null);
              setDone(message);
            }}
            onCancel={() => setAdding(null)}
          />
        </div>
      ) : null}
      {notes && editing?.note ? (
        <div ref={form.panel} className="rounded-md border border-border bg-surface p-3">
          <NoteForm
            key={editing.note.id}
            initial={{
              date: editing.date,
              through: editing.through,
              text: editing.label,
              shared: editing.note.shared,
              connection_id: editing.connection_id,
            }}
            submitLabel="Save note"
            canShare={notes.canShare}
            save={(input) => editNote(notes.slug, notes.brandId, editing.note?.id ?? "", input)}
            onDone={(message) => {
              setEditing(null);
              closeList();
              setDone(message);
            }}
            onCancel={() => setEditing(null)}
          />
        </div>
      ) : null}
    </div>
  );
}

/** A note's Edit and Delete in a day's list, for those who may write notes. */
function NoteActions({
  flag,
  notes,
  onEdit,
  onDone,
}: {
  flag: QueryFlag;
  notes: ChartNotes;
  onEdit: (button: HTMLButtonElement) => void;
  onDone: (message: string) => void;
}) {
  const id = flag.note?.id ?? "";
  return (
    <div className="mt-1 flex gap-3 text-[13px]">
      <button
        type="button"
        className="text-action underline underline-offset-2"
        aria-label={`Edit the note: ${flag.label.slice(0, 60)}`}
        onClick={(e) => onEdit(e.currentTarget)}
      >
        Edit
      </button>
      <DeleteNote remove={() => deleteNote(notes.slug, notes.brandId, id)} onDone={onDone} />
    </div>
  );
}
