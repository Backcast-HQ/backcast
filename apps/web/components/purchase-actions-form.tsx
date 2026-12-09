"use client";

import { Alert, Button, Icon } from "@backcast/ui";
import { useActionState } from "react";
import type { PurchaseActionsState } from "../app/(app)/w/[slug]/b/[brandId]/conversions/actions.ts";

type Action = (prev: PurchaseActionsState, form: FormData) => Promise<PurchaseActionsState>;

export const PURCHASE_FORM_ID = "purchase-actions";

/**
 * Saves the purchase actions ticked in the tables above it. The checkboxes and the list of actions
 * shown join this form through their `form` attribute, so each stays in its own row.
 */
export function PurchaseActionsForm({ action, chosen }: { action: Action; chosen: boolean }) {
  const [state, formAction, pending] = useActionState<PurchaseActionsState, FormData>(action, {});
  return (
    <form id={PURCHASE_FORM_ID} action={formAction} className="flex flex-col gap-3">
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : state.saved ? (
        <p role="status" className="flex items-center gap-1.5 text-sm text-success">
          <Icon name="check" size={16} strokeWidth={2.5} />
          {state.saved === "cleared"
            ? "Cleared. Attributed orders and revenue have no source until you choose again."
            : "Saved. Attributed orders and revenue now count the ticked actions."}
        </p>
      ) : null}
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <Button type="submit" name="intent" value="save" disabled={pending}>
          {pending ? "Saving…" : "Save purchase actions"}
        </Button>
        {chosen ? (
          <Button type="submit" name="intent" value="clear" variant="ghost" disabled={pending}>
            Clear the choice
          </Button>
        ) : null}
      </div>
    </form>
  );
}
