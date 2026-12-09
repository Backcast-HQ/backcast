"use client";

import { Alert, Button } from "@backcast/ui";
import { useActionState } from "react";
import type { AcceptState } from "./actions.ts";

/** One button: join the workspace. */
export function AcceptForm({
  action,
  workspace,
}: {
  action: (prev: AcceptState) => Promise<AcceptState>;
  workspace: string;
}) {
  const [state, formAction, pending] = useActionState<AcceptState>(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Joining…" : `Join ${workspace}`}
      </Button>
    </form>
  );
}
