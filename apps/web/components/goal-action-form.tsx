"use client";

import { Alert, Button } from "@backcast/ui";
import { useId, type ReactNode } from "react";
import type { GoalFormState } from "../lib/goal-change.ts";
import { useFormAction } from "../lib/use-action.ts";

/**
 * A small goals form: hidden fields, whatever controls are passed in and one button. A server
 * action, so it works without JavaScript; with it, success is a toast and an error shows in place.
 */
export function GoalActionForm({
  action: serverAction,
  fields,
  submit,
  variant = "secondary",
  children,
}: {
  action: (state: GoalFormState, form: FormData) => Promise<GoalFormState>;
  fields: Record<string, string>;
  submit: string;
  variant?: "primary" | "secondary" | "danger";
  children?: ReactNode;
}) {
  const { state, pending, form } = useFormAction(serverAction);
  const errorId = useId();
  return (
    <form
      {...form}
      className="flex flex-col gap-2"
      aria-describedby={state.error ? errorId : undefined}
    >
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant={variant} pending={pending} className="w-fit">
          {submit}
        </Button>
      </div>
      {state.error ? (
        <Alert tone="danger" role="alert" id={errorId}>
          {state.error}
        </Alert>
      ) : null}
    </form>
  );
}
