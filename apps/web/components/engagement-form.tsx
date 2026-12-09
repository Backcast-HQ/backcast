"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState } from "react";
import {
  addEngagement,
  editEngagement,
} from "../app/(app)/w/[slug]/c/[clientId]/engagements/actions.ts";
import type { GoalFormState } from "../lib/goal-change.ts";

/**
 * An engagement's name and dates: a new one, or changes to one. A server action, so it works
 * without JavaScript; a refused send keeps what was typed.
 */
export function EngagementForm({
  slug,
  clientId,
  engagement,
}: {
  slug: string;
  clientId: string;
  /** Without one, the form makes a new engagement. */
  engagement?: { id: string; name: string; startsOn: string | null; endsOn: string | null };
}) {
  const [state, action, pending] = useActionState<GoalFormState, FormData>(
    engagement ? editEngagement : addEngagement,
    {},
  );
  const prefix = engagement ? `engagement-${engagement.id}` : "new-engagement";
  const id = (field: string) => `${prefix}-${field}`;
  const shown = {
    name: state.values?.name ?? engagement?.name ?? "",
    startsOn: state.values?.startsOn ?? engagement?.startsOn ?? "",
    endsOn: state.values?.endsOn ?? engagement?.endsOn ?? "",
  };
  const described = state.error ? id("error") : undefined;
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="clientId" value={clientId} />
      {engagement ? <input type="hidden" name="engagementId" value={engagement.id} /> : null}
      <Field id={id("name")} label="Name">
        <Input
          id={id("name")}
          name="name"
          required
          maxLength={200}
          defaultValue={shown.name}
          aria-invalid={state.error ? true : undefined}
          aria-describedby={described}
        />
      </Field>
      <div className="grid grid-cols-2 gap-2.5 sm:max-w-md">
        <Field id={id("starts")} label="Starts">
          <Input id={id("starts")} name="startsOn" type="date" defaultValue={shown.startsOn} />
        </Field>
        <Field id={id("ends")} label="Ends">
          <Input
            id={id("ends")}
            name="endsOn"
            type="date"
            defaultValue={shown.endsOn}
            aria-describedby={described}
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {engagement ? (pending ? "Saving…" : "Save") : pending ? "Adding…" : "Add engagement"}
        </Button>
        <p aria-live="polite" className="text-sm text-text-2">
          {state.done && !state.error ? state.done : null}
        </p>
      </div>
      {state.error ? (
        <Alert tone="danger" role="alert" id={id("error")}>
          {state.error}
        </Alert>
      ) : null}
    </form>
  );
}
