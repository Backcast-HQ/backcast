"use client";

import { Button, PendingButton, type ButtonProps } from "@backcast/ui";
import type { ReactNode } from "react";
import type { ActionResult } from "../lib/action-result.ts";
import { useFormAction } from "../lib/use-action.ts";

type Action = (prev: ActionResult, form: FormData) => Promise<ActionResult>;

function Hidden({ fields }: { fields: Record<string, string> }) {
  return Object.entries(fields).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

/** An error that's a toast, for a browser with no JavaScript to show one. */
function ErrorWithoutScript({ error }: { error: string | undefined }) {
  return error ? <noscript>{error}</noscript> : null;
}

/**
 * A form that's only a button, with whatever `children` it needs to say first: what became of it is
 * a toast, an error too. It works without JavaScript.
 */
export function ButtonForm({
  action,
  fields = {},
  repeatable,
  moved,
  className,
  children,
  label,
  waiting,
  button,
}: {
  action: Action;
  fields?: Record<string, string>;
  /** Doing it twice comes to the same as once, so **Try again** can be offered. */
  repeatable?: boolean;
  /** What to say when it was done and the action goes on to another page. */
  moved?: string;
  className?: string;
  children?: ReactNode;
  label: ReactNode;
  /** The button's words while its answer is on its way ("Revoking…"). */
  waiting?: string;
  button?: Pick<ButtonProps, "variant" | "size" | "className" | "aria-describedby">;
}) {
  const { state, pending, form } = useFormAction<ActionResult>(action, {
    errors: "toast",
    repeatable,
    moved,
  });
  return (
    <form {...form} className={className}>
      <Hidden fields={fields} />
      {children}
      <Button type="submit" pending={pending} {...button}>
        {pending && waiting ? waiting : label}
      </Button>
      <ErrorWithoutScript error={state.error} />
    </form>
  );
}

/**
 * A setting someone may change: a plain form button with `role="switch"`, so it works without
 * JavaScript. It sends `name` with the value it goes to, "on" or "off", and a toast says what
 * changed. It's named and described by the text beside it.
 */
export function SwitchForm({
  action,
  fields,
  name = "value",
  on,
  labelledBy,
  describedBy,
}: {
  action: Action;
  fields: Record<string, string>;
  name?: string;
  on: boolean;
  labelledBy: string;
  describedBy: string;
}) {
  const { state, pending, form } = useFormAction<ActionResult>(action, {
    errors: "toast",
    repeatable: true,
  });
  return (
    <form {...form} className="shrink-0">
      <Hidden fields={fields} />
      <PendingButton
        type="submit"
        role="switch"
        aria-checked={on}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        name={name}
        value={on ? "off" : "on"}
        pending={pending}
        className="group flex min-h-10 items-center gap-2 rounded-md px-1 text-sm text-text-2"
      >
        <span
          aria-hidden="true"
          className={
            on
              ? "flex h-6 w-10 items-center justify-end rounded-full bg-action p-0.5"
              : "flex h-6 w-10 items-center justify-start rounded-full border border-border-strong bg-sunken p-0.5"
          }
        >
          <span className="size-5 rounded-full bg-surface shadow-sm" />
        </span>
        <span aria-hidden="true" className="w-6 text-left">
          {on ? "On" : "Off"}
        </span>
      </PendingButton>
      <ErrorWithoutScript error={state.error} />
    </form>
  );
}
