"use client";

// The form that writes a note (ADR 0053): from the Notes list, from a chart's marker row (with its
// day filled in), or accepting the assistant's draft. A note is internal unless an owner or admin
// marks it shared.
import type { NoteInput } from "@backcast/core";
import { Alert, Button, Field, Input } from "@backcast/ui";
import { useId, useState, useTransition } from "react";
import type { NoteResult } from "../../app/(app)/w/[slug]/b/[brandId]/notes/actions.ts";

export interface NoteFormValues {
  date: string;
  through?: string | null | undefined;
  text?: string | undefined;
  shared?: boolean | undefined;
  connection_id?: string | null | undefined;
}

export function NoteForm({
  initial,
  connections,
  canShare,
  save,
  submitLabel = "Add note",
  onDone,
  onCancel,
}: {
  initial: NoteFormValues;
  /** The brand's connections a note can be scoped to; none hides the choice. */
  connections?: readonly { id: string; label: string }[] | undefined;
  /** Owners and admins: anyone else writes internal notes, and gets no Shared box. */
  canShare: boolean;
  save: (input: NoteInput) => Promise<NoteResult>;
  submitLabel?: string;
  onDone?: ((done: string) => void) | undefined;
  onCancel?: (() => void) | undefined;
}) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [text, setText] = useState(initial.text ?? "");
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const input: NoteInput = {
          date: String(form.get("date") ?? ""),
          through: String(form.get("through") ?? "") || null,
          text,
          shared: form.get("shared") === "yes",
          connection_id: String(form.get("connection_id") ?? "") || null,
        };
        start(async () => {
          const result = await save(input);
          if (result.error) setError(result.error);
          else {
            setError(null);
            onDone?.(result.done ?? "Saved.");
          }
        });
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${id}-date`} label="Day">
          <Input id={`${id}-date`} name="date" type="date" required defaultValue={initial.date} />
        </Field>
        <Field id={`${id}-through`} label="Last day (optional)">
          <Input
            id={`${id}-through`}
            name="through"
            type="date"
            defaultValue={initial.through ?? ""}
          />
        </Field>
      </div>
      <Field id={`${id}-text`} label="Note" help={`${text.length} of 500 characters`}>
        <textarea
          id={`${id}-text`}
          name="text"
          required
          maxLength={500}
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-describedby={`${id}-text-help`}
          className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none"
        />
      </Field>
      {connections && connections.length > 0 ? (
        <Field id={`${id}-conn`} label="Shown on">
          <select
            id={`${id}-conn`}
            name="connection_id"
            defaultValue={initial.connection_id ?? ""}
            className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text"
          >
            <option value="">Every chart of the brand</option>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                Only charts of {c.label}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        // No choice offered (a chart's form): an edited note keeps where it's shown.
        <input type="hidden" name="connection_id" value={initial.connection_id ?? ""} />
      )}
      {canShare ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="shared"
            value="yes"
            defaultChecked={initial.shared ?? false}
            className="mt-0.5 size-4"
          />
          <span>
            Shared
            <span className="block text-xs text-muted">
              Shown to anyone the brand reports to. Otherwise only your team sees it.
            </span>
          </span>
        </label>
      ) : (
        <p className="text-xs text-muted">
          Only your team sees this note. An owner or admin can share it.
        </p>
      )}
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" pending={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" size="sm" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
