"use client";

import { Alert, Button } from "@backcast/ui";
import { useActionState, useEffect, useRef } from "react";
import { changeEfforts } from "../app/(app)/w/[slug]/c/[clientId]/efforts/actions.ts";
import type { GoalFormState } from "../lib/goal-change.ts";

/** The id of the bulk form; each row's tick box joins it through its `form` attribute. */
export const BULK_FORM = "effort-bulk";

/**
 * What to do with the ticked efforts: assign them to an engagement (or to none), or archive or
 * restore them. A server action, so it works without JavaScript; with it, the result shows in place.
 */
export function EffortBulkBar({
  slug,
  clientId,
  archived,
  engagements,
  assignTo = "",
}: {
  slug: string;
  clientId: string;
  /** The list shows archived efforts, so the button restores instead of archiving. */
  archived: boolean;
  engagements: readonly { id: string; name: string }[];
  /** The engagement picked to begin with, if any. */
  assignTo?: string;
}) {
  const [state, action, pending] = useActionState<GoalFormState, FormData>(changeEfforts, {});
  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    // A refused change: tick what was ticked again (React's form reset cleared it).
    if (!state.values) return;
    const ticked = new Set(state.values.ticked?.split(","));
    for (const box of document.querySelectorAll<HTMLInputElement>(
      `input[type=checkbox][form=${BULK_FORM}]`,
    )) {
      box.checked = ticked.has(box.value);
    }
    if (select.current) select.current.value = state.values.engagement ?? assignTo;
  }, [state, assignTo]);
  const tickAll = (on: boolean) => {
    for (const box of document.querySelectorAll<HTMLInputElement>(
      `input[type=checkbox][form=${BULK_FORM}]`,
    )) {
      box.checked = on;
    }
  };
  return (
    <form
      id={BULK_FORM}
      action={action}
      aria-label="Change the ticked efforts"
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3 sm:p-4"
    >
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="clientId" value={clientId} />
      <div className="flex flex-wrap items-end gap-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-64">
          <label htmlFor="bulk-engagement" className="text-xs text-text-2">
            Assign the ticked efforts to
          </label>
          <select
            id="bulk-engagement"
            ref={select}
            name="engagement"
            defaultValue={assignTo}
            className="h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-text"
          >
            <option value="">Pick an engagement</option>
            {engagements.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
            <option value="none">No engagement</option>
          </select>
        </div>
        <Button type="submit" name="intent" value="assign" disabled={pending}>
          Assign
        </Button>
        <Button
          type="submit"
          name="intent"
          value={archived ? "restore" : "archive"}
          variant="secondary"
          disabled={pending}
        >
          {archived ? "Restore" : "Archive"}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" variant="ghost" onClick={() => tickAll(true)}>
          Tick all shown
        </Button>
        <Button size="sm" variant="ghost" onClick={() => tickAll(false)}>
          Clear ticks
        </Button>
        <p aria-live="polite" className="px-2 text-sm text-text-2">
          {state.done && !state.error ? state.done : null}
        </p>
      </div>
      {engagements.length === 0 ? (
        <p className="text-xs text-muted">
          This client has no active engagements. Add or restore one to group these efforts.
        </p>
      ) : null}
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
    </form>
  );
}
