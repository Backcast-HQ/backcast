"use client";

import { Alert, Button } from "@backcast/ui";
import type { ActionResult } from "../lib/action-result.ts";
import { useFormAction } from "../lib/use-action.ts";

type Action = (prev: ActionResult, form: FormData) => Promise<ActionResult>;

export const PURCHASE_FORM_ID = "purchase-actions";
export const LEAD_FORM_ID = "lead-actions";

const WORDS = {
  purchase: {
    id: PURCHASE_FORM_ID,
    save: "Save purchase actions",
  },
  lead: {
    id: LEAD_FORM_ID,
    save: "Save lead actions",
  },
} as const;

/**
 * Saves the purchase (or Google lead) actions ticked in the tables above it. The checkboxes and
 * the list of actions shown join this form through their `form` attribute, so each stays in its
 * own row.
 */
export function PurchaseActionsForm({
  action,
  chosen,
  kind = "purchase",
}: {
  action: Action;
  chosen: boolean;
  kind?: keyof typeof WORDS;
}) {
  const { state, pending, form } = useFormAction(action);
  const words = WORDS[kind];
  return (
    <form {...form} id={words.id} className="flex flex-col gap-3">
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <Button type="submit" name="intent" value="save" pending={pending}>
          {pending ? "Saving…" : words.save}
        </Button>
        {chosen ? (
          <Button type="submit" name="intent" value="clear" variant="ghost" pending={pending}>
            Clear the choice
          </Button>
        ) : null}
      </div>
    </form>
  );
}
