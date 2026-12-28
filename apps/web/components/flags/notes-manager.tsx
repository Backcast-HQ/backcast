"use client";

// The Notes list (ADR 0053): add a note, edit or delete one (its change log keeps what it said), and
// accept or discard the assistant's draft of one. Note text is data, shown as text.
import type { AiDraftFlag } from "@backcast/core";
import { Alert, Badge, Button, Confirm, PendingButton, useSwapFocus } from "@backcast/ui";
import { useState, useTransition } from "react";
import { discardDraftAction } from "../../app/(app)/w/[slug]/b/[brandId]/fields/draft-actions.ts";
import {
  acceptNoteDraft,
  addNote,
  deleteNote,
  editNote,
} from "../../app/(app)/w/[slug]/b/[brandId]/notes/actions.ts";
import { NoteForm, type NoteFormValues } from "./note-form.tsx";

export interface NoteRow {
  id: string;
  values: NoteFormValues & { text: string; shared: boolean };
  /** Its days, already in words. */
  days: string;
  /** Where it shows: "Every chart", or a connection's charts. */
  scope: string;
  /** Who wrote it and when, in words. */
  by: string;
}

export interface NoteDraftView {
  id: string;
  values: NoteFormValues;
  /** The model's words: data, shown as plain text. */
  summary: string;
  by: string;
  flags: AiDraftFlag[];
}

export function NotesManager({
  slug,
  brandId,
  notes,
  connections,
  today,
  draft,
  canWrite,
  canShare,
}: {
  slug: string;
  brandId: string;
  notes: readonly NoteRow[];
  connections: readonly { id: string; label: string }[];
  today: string;
  draft: NoteDraftView | "gone" | null;
  canWrite: boolean;
  /** Owners and admins share notes, and change or delete shared ones. */
  canShare: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const add = useSwapFocus(adding);
  const [done, setDone] = useState<string | null>(null);
  const [draftOpen, setDraftOpen] = useState(draft !== null);
  return (
    <div className="flex flex-col gap-4">
      {done ? (
        <p role="status" className="text-sm text-text-2">
          {done}
        </p>
      ) : null}
      {draft === "gone" ? (
        <Alert tone="info">That draft is gone: it was accepted, discarded or expired.</Alert>
      ) : draft && draftOpen && canWrite ? (
        <section
          id="note-draft"
          aria-label="Note drafted by AI"
          className="flex flex-col gap-3 rounded-[10px] border border-info-border bg-info-bg p-4"
        >
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold">{draft.by}</p>
            <p className="text-sm text-text-2">{draft.summary}</p>
            {draft.flags.length > 0 ? (
              <p className="text-xs text-warning-text">
                {draft.flags.length === 1
                  ? "1 number in it isn't from what the assistant read: check it."
                  : `${draft.flags.length} numbers in it aren't from what the assistant read: check them.`}
              </p>
            ) : null}
            <p className="text-xs text-muted">Nothing is saved until you add it.</p>
          </div>
          <NoteForm
            initial={draft.values}
            connections={connections}
            canShare={canShare}
            submitLabel="Add this note"
            save={(input) => acceptNoteDraft(slug, brandId, draft.id, input)}
            onDone={(message) => {
              setDraftOpen(false);
              setDone(message);
            }}
          />
          <DiscardDraft
            discard={() => discardDraftAction(slug, brandId, draft.id)}
            onDone={() => {
              setDraftOpen(false);
              setDone("Draft discarded.");
            }}
          />
        </section>
      ) : null}
      {canWrite ? (
        adding ? (
          <section
            ref={add.panel}
            aria-label="Add a note"
            className="rounded-[10px] border border-border bg-surface p-4"
          >
            <NoteForm
              initial={{ date: today }}
              connections={connections}
              canShare={canShare}
              save={(input) => addNote(slug, brandId, input)}
              onDone={(message) => {
                setAdding(false);
                setDone(message);
              }}
              onCancel={() => setAdding(false)}
            />
          </section>
        ) : (
          <div>
            <Button ref={add.opener} size="sm" onClick={() => setAdding(true)}>
              Add a note
            </Button>
          </div>
        )
      ) : null}
      {notes.length === 0 ? (
        <p className="text-sm text-text-2">
          No notes yet. A note marks a day on every chart of the brand, such as a sale, a site
          change or a launch, so whoever reads a dip or a spike sees why beside it.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-[10px] border border-border bg-surface">
          {notes.map((n) => (
            <NoteItem
              key={n.id}
              note={n}
              slug={slug}
              brandId={brandId}
              connections={connections}
              canWrite={canWrite}
              canShare={canShare}
              onDone={setDone}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One note: its words, and Edit, which puts the form in its place, and Delete. */
function NoteItem({
  note: n,
  slug,
  brandId,
  connections,
  canWrite,
  canShare,
  onDone,
}: {
  note: NoteRow;
  slug: string;
  brandId: string;
  connections: readonly { id: string; label: string }[];
  canWrite: boolean;
  canShare: boolean;
  onDone: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const edit = useSwapFocus<HTMLButtonElement, HTMLLIElement>(editing);
  return (
    <li ref={edit.panel} className="flex flex-col gap-2 p-4">
      {editing ? (
        <NoteForm
          initial={n.values}
          connections={connections}
          canShare={canShare}
          submitLabel="Save note"
          save={(input) => editNote(slug, brandId, n.id, input)}
          onDone={(message) => {
            setEditing(false);
            onDone(message);
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{n.days}</span>
            <Badge tone={n.values.shared ? "info" : "neutral"}>
              {n.values.shared ? "Shared" : "Internal"}
            </Badge>
          </div>
          <p className="text-sm break-words whitespace-pre-line text-text">{n.values.text}</p>
          <p className="text-xs text-muted">
            {n.scope} · {n.by}
          </p>
          {canWrite && (canShare || !n.values.shared) ? (
            <div className="flex gap-3 text-[13px]">
              <button
                ref={edit.opener}
                type="button"
                className="text-action underline underline-offset-2"
                onClick={() => setEditing(true)}
              >
                Edit
              </button>
              <DeleteNote remove={() => deleteNote(slug, brandId, n.id)} onDone={onDone} />
            </div>
          ) : null}
        </>
      )}
    </li>
  );
}

/** Delete, then a confirm: the Notes list's, and a chart's list of a day's flags. */
export function DeleteNote({
  remove,
  onDone,
}: {
  remove: () => Promise<{ error?: string; done?: string }>;
  onDone: (message: string) => void;
}) {
  const [sure, setSure] = useState(false);
  const confirm = useSwapFocus(sure);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!sure) {
    return (
      <button
        ref={confirm.opener}
        type="button"
        className="text-danger underline underline-offset-2"
        onClick={() => setSure(true)}
      >
        Delete
      </button>
    );
  }
  return (
    <Confirm ref={confirm.panel} question="Delete this note?" className="text-[13px]">
      <PendingButton
        pending={pending}
        className="font-semibold text-danger underline underline-offset-2"
        onClick={() =>
          start(async () => {
            const result = await remove();
            if (result.error) setError(result.error);
            else onDone(result.done ?? "Note deleted.");
          })
        }
      >
        Delete it
      </PendingButton>
      <button type="button" className="text-text-2 underline" onClick={() => setSure(false)}>
        Keep it
      </button>
      {error ? (
        <span role="alert" className="text-danger">
          {error}
        </span>
      ) : null}
    </Confirm>
  );
}

function DiscardDraft({
  discard,
  onDone,
}: {
  discard: () => Promise<{ error?: string }>;
  onDone: () => void;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        pending={pending}
        onClick={() =>
          start(async () => {
            const result = await discard();
            if (result.error) setError(result.error);
            else onDone();
          })
        }
      >
        Discard draft
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
