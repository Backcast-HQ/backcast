"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState } from "react";
import { changeTargetValue } from "../app/(app)/w/[slug]/c/[clientId]/targets/actions.ts";
import type { GoalFormState } from "../lib/goal-change.ts";

/** A target's new value from a day on. A refused send keeps what was typed. */
export function TargetValueForm({
  slug,
  clientId,
  targetId,
  today,
}: {
  slug: string;
  clientId: string;
  targetId: string;
  today: string;
}) {
  const [state, action, pending] = useActionState<GoalFormState, FormData>(changeTargetValue, {});
  const id = (name: string) => `target-${targetId}-${name}`;
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="targetId" value={targetId} />
      <div className="grid grid-cols-2 gap-2.5 sm:max-w-md">
        <Field id={id("value")} label="New value">
          <Input
            id={id("value")}
            name="value"
            inputMode="decimal"
            required
            defaultValue={state.values?.value ?? ""}
          />
        </Field>
        <Field id={id("from")} label="From">
          <Input
            id={id("from")}
            name="from"
            type="date"
            required
            defaultValue={state.values?.from ?? today}
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={pending} className="w-fit">
          Change value
        </Button>
        <p aria-live="polite" className="text-sm text-text-2">
          {state.done && !state.error ? state.done : null}
        </p>
      </div>
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
    </form>
  );
}
