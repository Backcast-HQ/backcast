"use client";

import { Alert, Button } from "@backcast/ui";
import { useFormAction } from "../../../../lib/use-action.ts";
import type { AcceptState } from "./actions.ts";

/** One button: join the workspace. */
export function AcceptForm({
  action,
  workspace,
}: {
  action: (prev: AcceptState) => Promise<AcceptState>;
  workspace: string;
}) {
  const { state, pending, form } = useFormAction(action);
  return (
    <form {...form} className="flex flex-col gap-3">
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      <Button type="submit" pending={pending} className="w-full">
        {pending ? "Joining…" : `Join ${workspace}`}
      </Button>
    </form>
  );
}
