"use client";

import { Alert, Button } from "@backcast/ui";
import { useActionState, useId, type ReactNode } from "react";
import type { GoalFormState } from "../lib/goal-change.ts";

/**
 * A small goals form: hidden fields, whatever controls are passed in, one button, and the result in
 * place. A server action, so it works without JavaScript.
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
  const [state, action, pending] = useActionState(serverAction, {});
  const errorId = useId();
  return (
    <form
      action={action}
      className="flex flex-col gap-2"
      aria-describedby={state.error ? errorId : undefined}
    >
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant={variant} disabled={pending} className="w-fit">
          {submit}
        </Button>
        <p aria-live="polite" className="text-sm text-text-2">
          {state.done && !state.error ? state.done : null}
        </p>
      </div>
      {state.error ? (
        <Alert tone="danger" role="alert" id={errorId}>
          {state.error}
        </Alert>
      ) : null}
    </form>
  );
}
