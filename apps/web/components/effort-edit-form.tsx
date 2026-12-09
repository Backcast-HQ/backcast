"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState } from "react";
import { editEffort } from "../app/(app)/w/[slug]/c/[clientId]/efforts/actions.ts";
import type { GoalFormState } from "../lib/goal-change.ts";

/**
 * Rename an effort and set its dates. Once a person changes either, discovery stops following the
 * platform for it. The name is a platform's text, shown as a field's value and never as markup.
 */
export function EffortEditForm({
  slug,
  clientId,
  effort,
}: {
  slug: string;
  clientId: string;
  effort: { id: string; name: string; startsOn: string | null; endsOn: string | null };
}) {
  const [state, action, pending] = useActionState<GoalFormState, FormData>(editEffort, {});
  const id = (field: string) => `effort-${effort.id}-${field}`;
  // After a refused save, what was typed; otherwise what's stored. (React resets the form after
  // each send, to these values.)
  const shown = {
    name: state.values?.name ?? effort.name,
    startsOn: state.values?.startsOn ?? effort.startsOn ?? "",
    endsOn: state.values?.endsOn ?? effort.endsOn ?? "",
  };
  return (
    <form action={action} className="flex flex-col gap-3 pt-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="effortId" value={effort.id} />
      <input type="hidden" name="nameWas" value={effort.name} />
      <input type="hidden" name="startsWas" value={effort.startsOn ?? ""} />
      <input type="hidden" name="endsWas" value={effort.endsOn ?? ""} />
      <Field id={id("name")} label="Name">
        <Input
          id={id("name")}
          name="name"
          required
          maxLength={500}
          defaultValue={shown.name}
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? id("error") : undefined}
        />
      </Field>
      <div className="grid grid-cols-2 gap-2.5">
        <Field id={id("starts")} label="Starts">
          <Input id={id("starts")} name="startsOn" type="date" defaultValue={shown.startsOn} />
        </Field>
        <Field id={id("ends")} label="Ends">
          <Input
            id={id("ends")}
            name="endsOn"
            type="date"
            defaultValue={shown.endsOn}
            aria-describedby={state.error ? id("error") : undefined}
          />
        </Field>
      </div>
      <p className="text-xs text-muted">
        Once you change the name or dates, new syncs leave them as you set them.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <div aria-live="polite" className="text-sm text-text-2">
          {state.done && !state.error ? state.done : null}
        </div>
      </div>
      {state.error ? (
        <Alert tone="danger" role="alert" id={id("error")}>
          {state.error}
        </Alert>
      ) : null}
    </form>
  );
}
